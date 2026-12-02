import { Hono } from "hono";
import type { AuthVariables } from "../middleware/accessAuth.js";

const ALLOWED_MIME_TYPES = new Set([
  "image/webp",
  "image/jpeg",
  "image/png",
  "image/gif",
]);
const MAX_IMAGE_BYTES = 500 * 1024; // 500 KB per image (fits well under D1 2MB row limit)
const MAX_TOTAL_MEDIA_BYTES = 300 * 1024 * 1024; // 300 MB soft cap inside D1 500MB free limit

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const adminMediaRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

adminMediaRoutes.post("/", async (c) => {
  const contentType = c.req.header("content-type") || "";
  let mimeType = "";
  let dataBase64 = "";
  let sizeBytes = 0;

  if (contentType.includes("multipart/form-data")) {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) {
      return c.json({ error: "BAD_REQUEST", message: "Missing file field" }, 400);
    }
    mimeType = file.type;
    sizeBytes = file.size;
    if (sizeBytes > MAX_IMAGE_BYTES) {
      return c.json({ error: "BAD_REQUEST", message: "Image exceeds 500KB limit" }, 400);
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    dataBase64 = uint8ToBase64(buf);
  } else {
    const body = await c.req
      .json<{ mimeType?: string; dataBase64?: string }>()
      .catch(() => null);
    if (!body?.mimeType || !body?.dataBase64) {
      return c.json({ error: "BAD_REQUEST", message: "mimeType and dataBase64 required" }, 400);
    }
    mimeType = body.mimeType.trim();
    dataBase64 = body.dataBase64.replace(/^data:[^;]+;base64,/, "").trim();
    sizeBytes = Math.floor((dataBase64.length * 3) / 4);
  }

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return c.json({ error: "BAD_REQUEST", message: "Unsupported image format" }, 400);
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_IMAGE_BYTES) {
    return c.json({ error: "BAD_REQUEST", message: "Image must be between 1B and 500KB" }, 400);
  }

  const totalRow = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes FROM media_assets`,
  ).first<{ total_bytes: number }>();

  if (Number(totalRow?.total_bytes ?? 0) + sizeBytes > MAX_TOTAL_MEDIA_BYTES) {
    return c.json({ error: "BAD_REQUEST", message: "Media storage quota reached (300MB)" }, 400);
  }

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO media_assets (id, mime_type, size_bytes, data_base64, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, mimeType, sizeBytes, dataBase64, c.get("userEmail"), Date.now())
    .run();

  return c.json({ id, url: `/api/media/${id}`, sizeBytes }, 201);
});

export const publicMediaRoutes = new Hono<{ Bindings: Env }>();

publicMediaRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const cacheKey = new Request(c.req.url, { method: "GET" });

  try {
    const cache = (caches as unknown as { default?: Cache }).default;
    if (cache) {
      const cached = await cache.match(cacheKey);
      if (cached) return cached;
    }
  } catch {
    // Edge Cache API unavailable in some local test environments
  }

  const row = await c.env.DB.prepare(
    `SELECT mime_type, data_base64 FROM media_assets WHERE id = ?`,
  )
    .bind(id)
    .first<{ mime_type: string; data_base64: string }>();

  if (!row) {
    return c.text("Not Found", 404);
  }

  const bytes = base64ToUint8(row.data_base64);
  const response = new Response(bytes.slice().buffer, {
    status: 200,
    headers: {
      "Content-Type": row.mime_type,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });

  try {
    const cache = (caches as unknown as { default?: Cache }).default;
    if (cache) {
      c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
    }
  } catch {
    // Ignore cache put errors in local tests
  }

  return response;
});
