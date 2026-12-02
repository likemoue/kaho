import { env, SELF } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { SAMPLE_QUIZ_CSV } from "../../packages/shared/src/index.js";

const TEAM_DOMAIN = "https://local-test.cloudflareaccess.com";
const AUD_TAG = "local-test-aud";

async function applySchema() {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      settings_json TEXT,
      visibility TEXT NOT NULL DEFAULT 'shared'
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL,
      order_index INTEGER NOT NULL,
      type TEXT NOT NULL,
      prompt TEXT NOT NULL,
      image_url TEXT,
      options_json TEXT NOT NULL,
      time_limit_sec INTEGER NOT NULL DEFAULT 20,
      points_multiplier INTEGER NOT NULL DEFAULT 1
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS game_sessions (
      id TEXT PRIMARY KEY,
      quiz_id TEXT NOT NULL,
      quiz_title TEXT NOT NULL,
      pin TEXT NOT NULL,
      host_email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      player_count INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      ended_at INTEGER
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS session_results (
      session_id TEXT NOT NULL,
      player_id TEXT NOT NULL,
      nickname TEXT NOT NULL,
      score INTEGER NOT NULL,
      rank INTEGER NOT NULL,
      correct_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session_id, player_id)
    )`),
  ]);
}

describe("Phase 2: Cloudflare Access JWT & Admin CRUD API", () => {
  let privateKey: CryptoKey;
  let wrongKey: CryptoKey;

  beforeAll(async () => {
    await applySchema();

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = "test-key-1";
    jwk.use = "sig";
    jwk.alg = "RS256";

    const wrongPair = await generateKeyPair("RS256");
    wrongKey = wrongPair.privateKey;

    const originalFetch = globalThis.fetch;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === `${TEAM_DOMAIN}/cdn-cgi/access/certs`) {
        return new Response(JSON.stringify({ keys: [jwk] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input, init);
    });
  });

  async function signAccessToken(email: string, aud = AUD_TAG, key = privateKey) {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "test-key-1" })
      .setIssuer(TEAM_DOMAIN)
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(key);
  }

  it("TC-2.1 rejects missing or invalid Cloudflare Access JWT and accepts valid JWT", async () => {
    const missingRes = await SELF.fetch("http://localhost/api/admin/me");
    expect(missingRes.status).toBe(401);

    const wrongAudToken = await signAccessToken("hacker@evil.com", "wrong-aud");
    const wrongAudRes = await SELF.fetch("http://localhost/api/admin/me", {
      headers: { "cf-access-jwt-assertion": wrongAudToken },
    });
    expect(wrongAudRes.status).toBe(403);

    const forgedToken = await signAccessToken("admin@ism.io.vn", AUD_TAG, wrongKey);
    const forgedRes = await SELF.fetch("http://localhost/api/admin/me", {
      headers: { "cf-access-jwt-assertion": forgedToken },
    });
    expect(forgedRes.status).toBe(403);

    const validToken = await signAccessToken("admin@ism.io.vn");
    const okRes = await SELF.fetch("http://localhost/api/admin/me", {
      headers: { "cf-access-jwt-assertion": validToken },
    });
    expect(okRes.status).toBe(200);
    const data = (await okRes.json()) as { email: string };
    expect(data.email).toBe("admin@ism.io.vn");
  });

  it("TC-2.2 & TC-2.3 supports full quiz CRUD, question edits, and Vietnamese CSV import", async () => {
    const token = await signAccessToken("hr@ism.io.vn");
    const authHeaders = {
      "cf-access-jwt-assertion": token,
      "Content-Type": "application/json",
    };

    // Create quiz
    const createRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "Đào tạo An toàn thông tin", description: "Q4 2026" }),
    });
    expect(createRes.status).toBe(201);
    const { quiz } = (await createRes.json()) as { quiz: { id: string } };

    // Add a question manually
    const addQRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/questions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        type: "multiple_choice",
        prompt: "Mật khẩu tối thiểu bao nhiêu ký tự?",
        timeLimitSec: 15,
        pointsMultiplier: 2,
        options: [
          { text: "6 ký tự", isCorrect: false },
          { text: "12 ký tự", isCorrect: true },
          { text: "4 ký tự", isCorrect: false },
        ],
      }),
    });
    expect(addQRes.status).toBe(201);
    const { question } = (await addQRes.json()) as { question: { id: string } };

    // Import 3 questions from CSV
    const importRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/import`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ csv: SAMPLE_QUIZ_CSV }),
    });
    expect(importRes.status).toBe(201);
    const importBody = (await importRes.json()) as { importedCount: number };
    expect(importBody.importedCount).toBe(3);

    // Fetch quiz detail -> expect 4 questions
    const detailRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}`, {
      headers: { "cf-access-jwt-assertion": token },
    });
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as { quiz: { questions: Array<{ id: string }> } };
    expect(detail.quiz.questions).toHaveLength(4);

    // Delete 1 question -> expect 3 left
    const delQRes = await SELF.fetch(
      `http://localhost/api/admin/quizzes/${quiz.id}/questions/${question.id}`,
      { method: "DELETE", headers: { "cf-access-jwt-assertion": token } },
    );
    expect(delQRes.status).toBe(200);

    const listRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      headers: { "cf-access-jwt-assertion": token },
    });
    const listBody = (await listRes.json()) as { quizzes: Array<{ questionCount: number }> };
    expect(listBody.quizzes[0].questionCount).toBe(3);
  });
});
