import { Hono } from "hono";
import { QuizRoom } from "./do/QuizRoom.js";
import { requireCloudflareAccess, type AuthVariables } from "./middleware/accessAuth.js";
import { adminRoutes } from "./routes/admin.js";
import { adminAssignmentRoutes, publicAssignmentRoutes } from "./routes/assignments.js";
import { adminMediaRoutes, publicMediaRoutes } from "./routes/media.js";
import { hostRoomRoutes, publicRoomRoutes } from "./routes/rooms.js";

export { QuizRoom };

const app = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

app.use("*", async (c, next) => {
  const start = Date.now();
  await next();
  console.log(
    JSON.stringify({
      message: "http_request",
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
    }),
  );
});

app.get("/api/health", async (c) => {
  try {
    const row = await c.env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return c.json({
      ok: row?.ok === 1,
      service: "kaho",
      timestamp: Date.now(),
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        message: "health_check_failed",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return c.json({ ok: false, error: "Database unavailable" }, 500);
  }
});

// Protect Admin & Host API routes and SPA HTML paths with Cloudflare Access JWT verification
app.use("/api/admin/*", requireCloudflareAccess);
app.use("/api/host/*", requireCloudflareAccess);
app.use("/admin", requireCloudflareAccess);
app.use("/admin/*", requireCloudflareAccess);
app.use("/host", requireCloudflareAccess);
app.use("/host/*", requireCloudflareAccess);

app.route("/api/admin/media", adminMediaRoutes);
app.route("/api/admin/assignments", adminAssignmentRoutes);
app.route("/api/admin", adminRoutes);
app.route("/api/host", hostRoomRoutes);
app.route("/api/rooms", publicRoomRoutes);
app.route("/api/media", publicMediaRoutes);
app.route("/api/assign", publicAssignmentRoutes);

app.all("*", async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text("Not Found", 404);
});

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
