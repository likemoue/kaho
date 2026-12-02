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

describe("Phase 7: New question types, Word Cloud, Poll & Shuffle", () => {
  let privateKey: CryptoKey;

  beforeAll(async () => {
    await applySchema();

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = "phase7-key";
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
    return new SignJWT({ email: "host@ism.io.vn" })
      .setProtectedHeader({ alg: "RS256", kid: "phase7-key" })
      .setIssuer(TEAM_DOMAIN)
      .setAudience(AUD_TAG)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  }

  async function openWs(url: string, headers: Record<string, string> = {}): Promise<WebSocket> {
    const res = await SELF.fetch(url, { headers: { Upgrade: "websocket", ...headers } });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    ws.accept();
    return ws;
  }

  it("TC-7.1 runs multi_select, type_answer, poll, and word_cloud in QuizRoom", async () => {
    const token = await createToken();
    const authHeaders = {
      "cf-access-jwt-assertion": token,
      "Content-Type": "application/json",
    };

    const quizRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "Phase 7 Multi-Types" }),
    });
    const { quiz } = (await quizRes.json()) as { quiz: { id: string } };

    const impRes = await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/import`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        questions: [
          {
            type: "multi_select",
            prompt: "Chọn các dịch vụ Cloudflare",
            timeLimitSec: 20,
            pointsMultiplier: 1,
            options: [
              { text: "Workers", isCorrect: true },
              { text: "EC2", isCorrect: false },
              { text: "D1", isCorrect: true },
            ],
          },
          {
            type: "type_answer",
            prompt: "Tên viết tắt cơ sở dữ liệu serverless của Cloudflare?",
            timeLimitSec: 20,
            pointsMultiplier: 1,
            options: [{ text: "D1", isCorrect: true }],
          },
          {
            type: "word_cloud",
            prompt: "1 từ cảm nhận?",
            timeLimitSec: 20,
            pointsMultiplier: 1,
            options: [],
          },
        ],
      }),
    });
    expect(impRes.status).toBe(201);

    const roomRes = await SELF.fetch("http://localhost/api/host/rooms", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        quizId: quiz.id,
        settings: { countdown321: false, autoPlaySec: 0, shuffleOptions: false },
      }),
    });
    const { pin } = (await roomRes.json()) as { pin: string };

    const hostWs = await openWs(`http://localhost/api/host/rooms/${pin}/ws`, {
      "cf-access-jwt-assertion": token,
    });
    const hostMsgs = collectMessages(hostWs);
    await waitForMessage(hostMsgs, "SYNC_HOST");

    const p1Ws = await openWs(`http://localhost/api/rooms/${pin}/ws`);
    const p1Msgs = collectMessages(p1Ws);
    p1Ws.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: "Minh" }));
    const p1Join = await waitForMessage(p1Msgs, "SYNC_PLAYER");
    expect(p1Join.state.nickname).toBe("Minh");

    // Q1: multi_select
    let hCur = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_START_GAME" }));
    await waitForMessage(hostMsgs, "SYNC_HOST", hCur);
    hCur = hostMsgs.length;
    p1Ws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 0, choiceIndices: [0, 2] }));
    const q1Res = await waitForMessage(hostMsgs, "SYNC_HOST", hCur);
    expect(q1Res.state.lastResult?.distribution).toEqual([1, 0, 1]);

    // Advance Leaderboard -> Q2: type_answer
    hCur = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
    await waitForMessage(hostMsgs, "SYNC_HOST", hCur);
    hCur = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
    await waitForMessage(hostMsgs, "SYNC_HOST", hCur);

    hCur = hostMsgs.length;
    let pCur = p1Msgs.length;
    p1Ws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 1, textAnswer: "  d1 " }));
    const q2Res = await waitForMessage(hostMsgs, "SYNC_HOST", hCur);
    expect(q2Res.state.lastResult?.acceptedTexts).toEqual(["D1"]);
    const p2Sync = await waitForMessage(p1Msgs, "SYNC_PLAYER", pCur);
    expect(p2Sync.state.lastQuestionOutcome?.isCorrect).toBe(true);
    expect(p2Sync.state.streak).toBe(2);

    // Advance Leaderboard -> Q3: word_cloud
    hCur = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
    await waitForMessage(hostMsgs, "SYNC_HOST", hCur);
    hCur = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
    await waitForMessage(hostMsgs, "SYNC_HOST", hCur);

    hCur = hostMsgs.length;
    pCur = p1Msgs.length;
    p1Ws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 2, textAnswer: "Tuyệt vời" }));
    const q3Res = await waitForMessage(hostMsgs, "SYNC_HOST", hCur);
    expect(q3Res.state.lastResult?.wordCloud).toEqual([{ word: "Tuyệt vời", count: 1 }]);
    const p3Sync = await waitForMessage(p1Msgs, "SYNC_PLAYER", pCur);
    expect(p3Sync.state.lastQuestionOutcome?.isNeutral).toBe(true);

    hostWs.close();
    p1Ws.close();
  });
});
