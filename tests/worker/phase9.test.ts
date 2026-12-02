import { env, SELF } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";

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
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS assignments (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      quiz_id TEXT NOT NULL,
      quiz_title TEXT NOT NULL,
      created_by TEXT NOT NULL,
      opens_at INTEGER NOT NULL,
      closes_at INTEGER NOT NULL,
      require_identity INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS assignment_attempts (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL,
      nickname TEXT NOT NULL,
      identity TEXT,
      current_index INTEGER NOT NULL DEFAULT 0,
      question_started_at INTEGER NOT NULL,
      question_expires_at INTEGER NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      streak INTEGER NOT NULL DEFAULT 0,
      correct_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'in_progress',
      started_at INTEGER NOT NULL,
      completed_at INTEGER
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS assignment_answers (
      attempt_id TEXT NOT NULL,
      question_index INTEGER NOT NULL,
      answer_text TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      points_earned INTEGER NOT NULL,
      PRIMARY KEY (attempt_id, question_index)
    )`),
  ]);
}

describe("Phase 9: Self-Paced Assignment Mode", () => {
  let privateKey: CryptoKey;

  beforeAll(async () => {
    await applySchema();

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = "phase9-key";
    jwk.use = "sig";
    jwk.alg = "RS256";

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

  async function createToken() {
    return new SignJWT({ email: "trainer@ism.io.vn" })
      .setProtectedHeader({ alg: "RS256", kid: "phase9-key" })
      .setIssuer(TEAM_DOMAIN)
      .setAudience(AUD_TAG)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  }

  it("TC-9.1 enforces open/closed window, server-side timer on F5, and CSV export", async () => {
    const token = await createToken();
    const authHeaders = {
      "cf-access-jwt-assertion": token,
      "Content-Type": "application/json",
    };

    const qRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "An toàn thông tin 2026" }),
    });
    const { quiz } = (await qRes.json()) as { quiz: { id: string } };

    await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/import`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        questions: [
          {
            type: "true_false",
            prompt: "Không chia sẻ mật khẩu qua chat?",
            timeLimitSec: 20,
            pointsMultiplier: 1,
            options: [
              { text: "Đúng", isCorrect: true },
              { text: "Sai", isCorrect: false },
            ],
          },
          {
            type: "type_answer",
            prompt: "Viết tắt xác thực 2 bước?",
            timeLimitSec: 20,
            pointsMultiplier: 1,
            options: [{ text: "2FA", isCorrect: true }],
          },
        ],
      }),
    });

    // 1. Expired assignment should block starting
    const now = Date.now();
    const closedRes = await SELF.fetch("http://localhost/api/admin/assignments", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        quizId: quiz.id,
        opensAt: now - 10_000,
        closesAt: now - 1_000,
      }),
    });
    const { assignment: closedAssign } = (await closedRes.json()) as {
      assignment: { code: string };
    };
    const closedInfo = (await (
      await SELF.fetch(`http://localhost/api/assign/${closedAssign.code}`)
    ).json()) as { status: string };
    expect(closedInfo.status).toBe("closed");

    const blockedStart = await SELF.fetch(`http://localhost/api/assign/${closedAssign.code}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: "Tuấn" }),
    });
    expect(blockedStart.status).toBe(403);

    // 2. Open assignment flow
    const openRes = await SELF.fetch("http://localhost/api/admin/assignments", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        quizId: quiz.id,
        opensAt: now - 1_000,
        closesAt: now + 3600_000,
        requireIdentity: true,
      }),
    });
    expect(openRes.status).toBe(201);
    const { assignment } = (await openRes.json()) as {
      assignment: { id: string; code: string };
    };

    const startRes = await SELF.fetch(`http://localhost/api/assign/${assignment.code}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: "Trang", identity: "NV205" }),
    });
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as {
      attemptId: string;
      question: { endsAt: number };
    };

    // Simulate F5 refresh -> endsAt remains unchanged
    const resumeRes = await SELF.fetch(
      `http://localhost/api/assign/${assignment.code}/attempt/${started.attemptId}`,
    );
    const resumed = (await resumeRes.json()) as { question: { endsAt: number } };
    expect(resumed.question.endsAt).toBe(started.question.endsAt);

    // Answer Q1 & Q2
    const a1Res = await SELF.fetch(
      `http://localhost/api/assign/${assignment.code}/attempt/${started.attemptId}/answer`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionIndex: 0, choiceIndex: 0 }),
      },
    );
    const a1 = (await a1Res.json()) as { isCorrect: boolean; completed: boolean };
    expect(a1.isCorrect).toBe(true);
    expect(a1.completed).toBe(false);

    const a2Res = await SELF.fetch(
      `http://localhost/api/assign/${assignment.code}/attempt/${started.attemptId}/answer`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionIndex: 1, textAnswer: " 2fa " }),
      },
    );
    const a2 = (await a2Res.json()) as {
      isCorrect: boolean;
      completed: boolean;
      totalScore: number;
    };
    expect(a2.isCorrect).toBe(true);
    expect(a2.completed).toBe(true);
    expect(a2.totalScore).toBeGreaterThan(1000);

    // Export CSV
    const csvRes = await SELF.fetch(
      `http://localhost/api/admin/assignments/${assignment.id}/export`,
      { headers: { "cf-access-jwt-assertion": token } },
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("Trang");
    expect(csvText).toContain("NV205");
  });
});
