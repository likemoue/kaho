import { env, runDurableObjectAlarm, SELF } from "cloudflare:test";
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
    if (typeof evt.data === "string") {
      msgs.push(JSON.parse(evt.data) as ServerMessage);
    }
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
      if (msgs[i].type === type) {
        return msgs[i] as Extract<ServerMessage, { type: T }>;
      }
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for message type=${type}; received=${JSON.stringify(msgs)}`);
}

describe("Phase 3: QuizRoom Durable Object WebSocket & Alarm Lifecycle", () => {
  let privateKey: CryptoKey;

  beforeAll(async () => {
    await applySchema();

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = "room-key-1";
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

  async function createSignedToken(email = "host@ism.io.vn") {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "room-key-1" })
      .setIssuer(TEAM_DOMAIN)
      .setAudience(AUD_TAG)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
  }

  async function openWs(url: string, headers: Record<string, string> = {}): Promise<WebSocket> {
    const res = await SELF.fetch(url, {
      headers: { Upgrade: "websocket", ...headers },
    });
    expect(res.status).toBe(101);
    const ws = res.webSocket;
    if (!ws) throw new Error("Missing webSocket in 101 response");
    ws.accept();
    return ws;
  }

  it("TC-3.2 runs full game lifecycle, alarm timeout, reconnect, and D1 CSV export", async () => {
    const token = await createSignedToken();
    const authHeaders = {
      "cf-access-jwt-assertion": token,
      "Content-Type": "application/json",
    };

    // 1. Create a 2-question quiz
    const quizRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "Quiz Vòng Đời" }),
    });
    const { quiz } = (await quizRes.json()) as { quiz: { id: string } };

    await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/import`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        questions: [
          {
            type: "multiple_choice",
            prompt: "Câu 1: 1 + 1 = ?",
            timeLimitSec: 20,
            pointsMultiplier: 1,
            options: [
              { text: "1", isCorrect: false },
              { text: "2", isCorrect: true },
            ],
          },
          {
            type: "true_false",
            prompt: "Câu 2: Cloudflare hỗ trợ DO SQLite trên Free tier?",
            timeLimitSec: 15,
            pointsMultiplier: 2,
            options: [
              { text: "Đúng", isCorrect: true },
              { text: "Sai", isCorrect: false },
            ],
          },
        ],
      }),
    });

    // 2. Host creates room (disable default countdown/autoPlay/shuffle for deterministic lifecycle assertions)
    const roomRes = await SELF.fetch("http://localhost/api/host/rooms", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        quizId: quiz.id,
        settings: { countdown321: false, autoPlaySec: 0, shuffleOptions: false },
      }),
    });
    expect(roomRes.status).toBe(201);
    const { sessionId, pin } = (await roomRes.json()) as { sessionId: string; pin: string };
    expect(pin).toMatch(/^\d{6}$/);

    // Public room lookup
    const infoRes = await SELF.fetch(`http://localhost/api/rooms/${pin}`);
    expect(infoRes.status).toBe(200);
    const info = (await infoRes.json()) as { exists: boolean; phase: string };
    expect(info.exists).toBe(true);
    expect(info.phase).toBe("LOBBY");

    // 3. Connect Host + 2 Players
    const hostWs = await openWs(`http://localhost/api/host/rooms/${pin}/ws`, {
      "cf-access-jwt-assertion": token,
    });
    const hostMsgs = collectMessages(hostWs);
    const initHost = await waitForMessage(hostMsgs, "SYNC_HOST");
    expect(initHost.state.phase).toBe("LOBBY");

    const p1Ws = await openWs(`http://localhost/api/rooms/${pin}/ws`);
    const p1Msgs = collectMessages(p1Ws);
    p1Ws.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: "An" }));
    const p1Join = await waitForMessage(p1Msgs, "SYNC_PLAYER");
    const p1Token = p1Join.state.playerToken!;
    expect(p1Token).toBeTruthy();

    const p2Ws = await openWs(`http://localhost/api/rooms/${pin}/ws`);
    const p2Msgs = collectMessages(p2Ws);
    p2Ws.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: "Bình" }));
    await waitForMessage(p2Msgs, "SYNC_PLAYER");

    // 4. Start Question 1
    let hostCursor = hostMsgs.length;
    let p1Cursor = p1Msgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_START_GAME" }));
    const q1Host = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(q1Host.state.phase).toBe("QUESTION_ACTIVE");
    const q1Player = await waitForMessage(p1Msgs, "SYNC_PLAYER", p1Cursor);
    expect(q1Player.state.currentQuestion?.options).toEqual(["1", "2"]);

    // Player 1 answers correctly, then tries double-answer
    p1Ws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 0, choiceIndex: 1 }));
    await waitForMessage(p1Msgs, "ANSWER_ACK");
    const errCursor = p1Msgs.length;
    p1Ws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 0, choiceIndex: 0 }));
    const dupErr = await waitForMessage(p1Msgs, "ERROR", errCursor);
    expect(dupErr.code).toBe("ALREADY_ANSWERED");

    // Trigger DO Alarm to simulate question 1 timer expiring before Player 2 answers
    hostCursor = hostMsgs.length;
    const doStub = env.QUIZ_ROOM.getByName(pin);
    const alarmRan = await runDurableObjectAlarm(doStub);
    expect(alarmRan).toBe(true);

    const q1Result = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(q1Result.state.phase).toBe("QUESTION_RESULT");
    expect(q1Result.state.lastResult?.correctIndices).toEqual([1]);
    expect(q1Result.state.lastResult?.fastestPlayer?.nickname).toBe("An");
    expect(q1Result.state.nextStepAt).toBe(0);

    // Test Player 1 reconnect mid-game via new WebSocket + playerToken
    p1Ws.close();
    const p1ReWs = await openWs(`http://localhost/api/rooms/${pin}/ws`);
    const p1ReMsgs = collectMessages(p1ReWs);
    p1ReWs.send(JSON.stringify({ type: "PLAYER_RECONNECT", playerToken: p1Token }));
    const p1ReSync = await waitForMessage(p1ReMsgs, "SYNC_PLAYER");
    expect(p1ReSync.state.nickname).toBe("An");
    expect(p1ReSync.state.score).toBeGreaterThanOrEqual(500);

    // 5. Advance to Leaderboard -> Question 2 -> Podium Final
    hostCursor = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
    const lbSync = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(lbSync.state.phase).toBe("LEADERBOARD");

    hostCursor = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
    const q2Sync = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(q2Sync.state.phase).toBe("QUESTION_ACTIVE");
    expect(q2Sync.state.currentQuestion?.index).toBe(1);

    // Both players answer Question 2 -> auto-concludes immediately without waiting for alarm
    hostCursor = hostMsgs.length;
    p1ReWs.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 1, choiceIndex: 0 }));
    p2Ws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 1, choiceIndex: 1 }));

    const q2End = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(q2End.state.phase).toBe("QUESTION_RESULT");

    hostCursor = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
    const podium = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(podium.state.phase).toBe("PODIUM_FINAL");
    expect(podium.state.leaderboard[0].nickname).toBe("An");

    // 6. Verify D1 session results & CSV export
    const csvRes = await SELF.fetch(`http://localhost/api/admin/sessions/${sessionId}/export`, {
      headers: { "cf-access-jwt-assertion": token },
    });
    expect(csvRes.status).toBe(200);
    const csvBody = await csvRes.text();
    expect(csvBody).toContain("An");
    expect(csvBody).toContain("Bình");

    hostWs.close();
    p1ReWs.close();
    p2Ws.close();
  });
});
