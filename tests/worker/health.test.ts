import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";

describe("Worker Health & D1 connection", () => {
  it("returns 200 OK on /api/health", async () => {
    const res = await SELF.fetch("http://localhost/api/health");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; service: string };
    expect(body.ok).toBe(true);
    expect(body.service).toBe("kaho");
  });
});
