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
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      data_base64 TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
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
  throw new Error(`Timed out waiting for ${type}`);
}

describe("Phase 6: Host Recovery, D1 Media, Report API, 3-2-1 Countdown & Auto-Play", () => {
  let privateKey: CryptoKey;

  beforeAll(async () => {
    await applySchema();

    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = await exportJWK(pair.publicKey);
    jwk.kid = "phase6-key";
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

  async function createToken(email = "admin@ism.io.vn") {
    return new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "phase6-key" })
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
    const ws = res.webSocket!;
    ws.accept();
    return ws;
  }

  it("TC-6.2 uploads compressed image to D1 and serves publicly with immutable cache headers", async () => {
    const token = await createToken();
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    const uploadRes = await SELF.fetch("http://localhost/api/admin/media", {
      method: "POST",
      headers: {
        "cf-access-jwt-assertion": token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mimeType: "image/png",
        dataBase64: tinyPngBase64,
      }),
    });
    expect(uploadRes.status).toBe(201);
    const { url } = (await uploadRes.json()) as { url: string };
    expect(url).toMatch(/^\/api\/media\//);

    // Public player GET without Access token
    const getRes = await SELF.fetch(`http://localhost${url}`);
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("Content-Type")).toBe("image/png");
    expect(getRes.headers.get("Cache-Control")).toContain("immutable");
    const bodyBuf = await getRes.arrayBuffer();
    expect(bodyBuf.byteLength).toBeGreaterThan(0);
  });

  it("TC-6.1, TC-6.3, TC-6.4 handles active room recovery, 3-2-1 countdown, auto-play, and session report", async () => {
    const token = await createToken();
    const authHeaders = {
      "cf-access-jwt-assertion": token,
      "Content-Type": "application/json",
    };

    const quizRes = await SELF.fetch("http://localhost/api/admin/quizzes", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ title: "Phase 6 AutoPlay Quiz" }),
    });
    const { quiz } = (await quizRes.json()) as { quiz: { id: string } };

    await SELF.fetch(`http://localhost/api/admin/quizzes/${quiz.id}/questions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        type: "true_false",
        prompt: "Cloudflare D1 miễn phí không cần thẻ?",
        imageUrl: "/api/media/sample",
        timeLimitSec: 20,
        pointsMultiplier: 1,
        options: [
          { text: "Đúng", isCorrect: true },
          { text: "Sai", isCorrect: false },
        ],
      }),
    });

    const roomRes = await SELF.fetch("http://localhost/api/host/rooms", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        quizId: quiz.id,
        settings: {
          countdown321: true,
          autoPlaySec: 4,
          showQuestionOnPlayer: false,
        },
      }),
    });
    expect(roomRes.status).toBe(201);
    const { sessionId, pin } = (await roomRes.json()) as { sessionId: string; pin: string };

    // TC-6.1: Active room shows up in recovery endpoint
    const activeRes = await SELF.fetch("http://localhost/api/host/rooms/active", {
      headers: { "cf-access-jwt-assertion": token },
    });
    expect(activeRes.status).toBe(200);
    const activeBody = (await activeRes.json()) as { activeRooms: Array<{ pin: string }> };
    expect(activeBody.activeRooms.some((r) => r.pin === pin)).toBe(true);

    const hostWs = await openWs(`http://localhost/api/host/rooms/${pin}/ws`, {
      "cf-access-jwt-assertion": token,
    });
    const hostMsgs = collectMessages(hostWs);
    await waitForMessage(hostMsgs, "SYNC_HOST");

    const pWs = await openWs(`http://localhost/api/rooms/${pin}/ws`);
    const pMsgs = collectMessages(pWs);
    pWs.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: "Linh" }));
    await waitForMessage(pMsgs, "SYNC_PLAYER");

    // Start game -> enters COUNTDOWN
    let hostCursor = hostMsgs.length;
    hostWs.send(JSON.stringify({ type: "HOST_START_GAME" }));
    const cdSync = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(cdSync.state.phase).toBe("COUNTDOWN");

    // Alarm 1: COUNTDOWN -> QUESTION_ACTIVE
    hostCursor = hostMsgs.length;
    let pCursor = pMsgs.length;
    const doStub = env.QUIZ_ROOM.getByName(pin);
    expect(await runDurableObjectAlarm(doStub)).toBe(true);

    const qSync = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(qSync.state.phase).toBe("QUESTION_ACTIVE");
    const pQSync = await waitForMessage(pMsgs, "SYNC_PLAYER", pCursor);
    // showQuestionOnPlayer = false hides prompt & image from player
    expect(pQSync.state.currentQuestion?.prompt).toBe("");
    expect(pQSync.state.currentQuestion?.imageUrl).toBeNull();

    // Player answers -> QUESTION_RESULT (and schedules auto-play alarm)
    hostCursor = hostMsgs.length;
    pWs.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: 0, choiceIndex: 0 }));
    const resSync = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(resSync.state.phase).toBe("QUESTION_RESULT");
    expect(resSync.state.nextStepAt).toBeGreaterThan(Date.now());
    expect(resSync.state.lastResult?.fastestPlayer?.nickname).toBe("Linh");

    // Alarm 2 (autoPlaySec): QUESTION_RESULT -> PODIUM_FINAL (last question)
    hostCursor = hostMsgs.length;
    expect(await runDurableObjectAlarm(doStub)).toBe(true);
    const podSync = await waitForMessage(hostMsgs, "SYNC_HOST", hostCursor);
    expect(podSync.state.phase).toBe("PODIUM_FINAL");
    expect(podSync.state.nextStepAt).toBe(0);

    // TC-6.3: Report JSON contains results + detailed answers matrix
    const reportRes = await SELF.fetch(`http://localhost/api/admin/sessions/${sessionId}/report`, {
      headers: { "cf-access-jwt-assertion": token },
    });
    expect(reportRes.status).toBe(200);
    const report = (await reportRes.json()) as {
      results: Array<{ nickname: string }>;
      answers: Array<{ answer_text: string; is_correct: number }>;
    };
    expect(report.results[0].nickname).toBe("Linh");
    expect(report.answers[0]).toMatchObject({ answer_text: "Đúng", is_correct: 1 });

    // Delete session history entry
    const delSessionRes = await SELF.fetch(`http://localhost/api/admin/sessions/${sessionId}`, {
      method: "DELETE",
      headers: { "cf-access-jwt-assertion": token },
    });
    expect(delSessionRes.status).toBe(200);

    const sessionsAfterRes = await SELF.fetch("http://localhost/api/admin/sessions", {
      headers: { "cf-access-jwt-assertion": token },
    });
    const sessionsAfter = (await sessionsAfterRes.json()) as { sessions: Array<{ id: string }> };
    expect(sessionsAfter.sessions.some((s) => s.id === sessionId)).toBe(false);

    hostWs.close();
    pWs.close();
  });
});
