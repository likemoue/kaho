import { env, SELF } from "cloudflare:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ServerMessage } from "../../packages/shared/src/index.js";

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
      ended_at INTEGER,
      settings_json TEXT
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
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS session_answers (
      session_id TEXT NOT NULL,
      player_id TEXT NOT NULL,
      question_index INTEGER NOT NULL,
      prompt TEXT NOT NULL,
      answer_text TEXT NOT NULL,
      is_correct INTEGER NOT NULL,
      points_earned INTEGER NOT NULL,
      PRIMARY KEY (session_id, player_id, question_index)
    )`),
  ]);
}

function collectMessages(ws: WebSocket): ServerMessage[] {
  const msgs: ServerMessage[] = [];
  ws.addEventListener("message", (evt) => {
    if (typeof evt.data === "string") msgs.push(JSON.parse(evt.data) as ServerMessage);
  });
  return msgs;
}

async function waitForMessage<T extends ServerMessage["type"]>(
  msgs: ServerMessage[],
  type: T,
  startIndex = 0,
): Promise<Extract<ServerMessage, { type: T }>> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    for (let i = startIndex; i < msgs.length; i++) {
      if (msgs[i].type === type) return msgs[i] as Extract<ServerMessage, { type: T }>;
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for ${type}`);
}

describe("Phase 8: Admin Duplicate/Reorder/Privacy & Identity/Device Anti-Cheat", () => {
  let privateKey: CryptoKey;

  beforeAll(async () => {
    await applySchema();

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = "phase8-key";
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

  async function createToken(email: string) {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "phase8-key" })
      .setIssuer(TEAM_DOMAIN)
      .setAudience(AUD_TAG)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  }

  it("TC-8.1 enforces private quiz visibility, duplicates quizzes, and reorders questions", async () => {
    const tokenA = await createToken("alice@ism.io.vn");
    const tokenB = await createToken("bob@ism.io.vn");

    const createRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      method: "POST",
      headers: { "cf-access-jwt-assertion": tokenA, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Private Secret Quiz", visibility: "private" }),
    });
    expect(createRes.status).toBe(201);
    const { quiz } = (await createRes.json()) as { quiz: { id: string } };

    // Bob cannot see Alice's private quiz
    const bobListRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      headers: { "cf-access-jwt-assertion": tokenB },
    });
    const bobList = (await bobListRes.json()) as { quizzes: Array<{ id: string }> };
    expect(bobList.quizzes.some((q) => q.id === quiz.id)).toBe(false);

    const bobGetRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}`, {
      headers: { "cf-access-jwt-assertion": tokenB },
    });
    expect(bobGetRes.status).toBe(403);

    // Add 2 questions and reorder them
    await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/import`, {
      method: "POST",
      headers: { "cf-access-jwt-assertion": tokenA, "Content-Type": "application/json" },
      body: JSON.stringify({
        questions: [
          {
            type: "true_false",
            prompt: "Q First",
            timeLimitSec: 15,
            pointsMultiplier: 1,
            options: [
              { text: "Đúng", isCorrect: true },
              { text: "Sai", isCorrect: false },
            ],
          },
          {
            type: "true_false",
            prompt: "Q Second",
            timeLimitSec: 15,
            pointsMultiplier: 1,
            options: [
              { text: "Đúng", isCorrect: true },
              { text: "Sai", isCorrect: false },
            ],
          },
        ],
      }),
    });

    const detail1 = (await (
      await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}`, {
        headers: { "cf-access-jwt-assertion": tokenA },
      })
    ).json()) as { quiz: { questions: Array<{ id: string; prompt: string }> } };

    const reversedIds = [detail1.quiz.questions[1].id, detail1.quiz.questions[0].id];
    const reorderRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/reorder`, {
      method: "PUT",
      headers: { "cf-access-jwt-assertion": tokenA, "Content-Type": "application/json" },
      body: JSON.stringify({ questionIds: reversedIds }),
    });
    expect(reorderRes.status).toBe(200);

    const dupRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/duplicate`, {
      method: "POST",
      headers: { "cf-access-jwt-assertion": tokenA },
    });
    expect(dupRes.status).toBe(201);
    const { id: dupId } = (await dupRes.json()) as { id: string };

    const dupDetail = (await (
      await SELF.fetch(`http://localhost/api/admin/quizzes/${dupId}`, {
        headers: { "cf-access-jwt-assertion": tokenA },
      })
    ).json()) as { quiz: { title: string; questions: Array<{ prompt: string }> } };
    expect(dupDetail.quiz.title).toContain("(Copy)");
    expect(dupDetail.quiz.questions[0].prompt).toBe("Q Second");
  });

  it("TC-8.2 enforces company identity requirement and single-device lock", async () => {
    const token = await createToken("host@ism.io.vn");
    const headers = { "cf-access-jwt-assertion": token, "Content-Type": "application/json" };

    const qRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Secure Exam" }),
    });
    const { quiz } = (await qRes.json()) as { quiz: { id: string } };
    await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/questions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        type: "true_false",
        prompt: "Test?",
        timeLimitSec: 15,
        pointsMultiplier: 1,
        options: [
          { text: "Đúng", isCorrect: true },
          { text: "Sai", isCorrect: false },
        ],
      }),
    });

    // Quiz-level settings persistence via PUT /quizzes/:id
    const saveSettingsRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        settings: {
          countdown321: false,
          autoPlaySec: 0,
          shuffleOptions: false,
          requireIdentity: true,
          singleDeviceLock: true,
        },
      }),
    });
    expect(saveSettingsRes.status).toBe(200);

    const quizDetailRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}`, {
      headers,
    });
    const quizDetail = (await quizDetailRes.json()) as {
      quiz: { settings?: { requireIdentity: boolean; autoPlaySec: number } };
    };
    expect(quizDetail.quiz.settings?.requireIdentity).toBe(true);
    expect(quizDetail.quiz.settings?.autoPlaySec).toBe(0);

    const roomRes = await SELF.fetch("http://localhost/api/host/rooms", {
      method: "POST",
      headers,
      body: JSON.stringify({ quizId: quiz.id }),
    });
    const { pin } = (await roomRes.json()) as { pin: string };

    const ws1 = (await SELF.fetch(`http://localhost/api/rooms/${pin}/ws`, {
      headers: { Upgrade: "websocket" },
    })).webSocket!;
    ws1.accept();
    const msgs1 = collectMessages(ws1);

    // Missing identity -> rejected
    ws1.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: "Hùng", deviceId: "dev-1" }));
    const errId = await waitForMessage(msgs1, "ERROR");
    expect(errId.code).toBe("IDENTITY_REQUIRED");

    // Valid company email + deviceId -> accepted
    ws1.send(
      JSON.stringify({
        type: "PLAYER_JOIN",
        nickname: "Hùng",
        identity: "hung@ismart.edu.vn",
        deviceId: "dev-1",
      }),
    );
    const sync1 = await waitForMessage(msgs1, "SYNC_PLAYER");
    expect(sync1.state.nickname).toContain("Hùng");

    // Second tab with same deviceId -> rejected
    const ws2 = (await SELF.fetch(`http://localhost/api/rooms/${pin}/ws`, {
      headers: { Upgrade: "websocket" },
    })).webSocket!;
    ws2.accept();
    const msgs2 = collectMessages(ws2);
    ws2.send(
      JSON.stringify({
        type: "PLAYER_JOIN",
        nickname: "Hùng 2",
        identity: "hung2@ismart.edu.vn",
        deviceId: "dev-1",
      }),
    );
    const errDev = await waitForMessage(msgs2, "ERROR");
    expect(errDev.code).toBe("DEVICE_ALREADY_JOINED");

    ws1.close();
    ws2.close();
  });
});
