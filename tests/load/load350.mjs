/**
 * Load test simulating 1 Host + 350 concurrent WebSocket Players against local wrangler dev.
 * Usage:
 *   1. Start `npx wrangler dev --port 8787`
 *   2. Run `node tests/load/load350.mjs`
 */
const BASE_HTTP = process.env.KAHO_BASE_URL || "http://127.0.0.1:8787";
const BASE_WS = BASE_HTTP.replace(/^http/, "ws");
const PLAYER_COUNT = Number(process.env.KAHO_LOAD_PLAYERS || 350);

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const msgs = [];
    const waiters = [];

    ws.addEventListener("open", () => resolve({ ws, msgs, waitFor }));
    ws.addEventListener("error", (err) => reject(err));
    ws.addEventListener("message", (evt) => {
      const data = JSON.parse(String(evt.data));
      msgs.push(data);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        if (w.predicate(data)) {
          waiters.splice(i, 1);
          clearTimeout(w.timer);
          w.resolve(data);
        }
      }
    });

    function waitFor(predicate, timeoutMs = 15000) {
      const existing = msgs.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error(`Timeout waiting for WS message (${timeoutMs}ms)`));
        }, timeoutMs);
        waiters.push({ predicate, resolve: res, timer });
      });
    }
  });
}

async function main() {
  console.log(`[load350] Target: ${BASE_HTTP}, Players: ${PLAYER_COUNT}`);

  // 1. Create demo quiz via local dev auth bypass
  const quizRes = await fetch(`${BASE_HTTP}/api/admin/quizzes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: `LoadTest ${PLAYER_COUNT} Players` }),
  });
  assert(quizRes.ok, `Create quiz failed: ${quizRes.status}`);
  const { quiz } = await quizRes.json();

  const importRes = await fetch(`${BASE_HTTP}/api/admin/quizzes/${quiz.id}/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      questions: [
        {
          type: "multiple_choice",
          prompt: "Load test question 1",
          timeLimitSec: 30,
          pointsMultiplier: 1,
          options: [
            { text: "Option A", isCorrect: true },
            { text: "Option B", isCorrect: false },
            { text: "Option C", isCorrect: false },
            { text: "Option D", isCorrect: false },
          ],
        },
      ],
    }),
  });
  assert(importRes.ok, `Import questions failed: ${importRes.status}`);

  // 2. Host creates room
  const roomRes = await fetch(`${BASE_HTTP}/api/host/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      quizId: quiz.id,
      settings: { countdown321: false, autoPlaySec: 0, shuffleOptions: false },
    }),
  });
  assert(roomRes.ok, `Create room failed: ${roomRes.status}`);
  const { sessionId, pin } = await roomRes.json();
  console.log(`[load350] Created room PIN=${pin}, sessionId=${sessionId}`);

  // 3. Connect Host WebSocket
  const host = await connectWs(`${BASE_WS}/api/host/rooms/${pin}/ws`);
  await host.waitFor((m) => m.type === "SYNC_HOST" && m.state.phase === "LOBBY");

  // 4. Connect & join 350 Players in batches of 50 to avoid OS socket burst limits
  const tJoinStart = Date.now();
  const players = [];
  for (let offset = 0; offset < PLAYER_COUNT; offset += 50) {
    const batch = [];
    const end = Math.min(PLAYER_COUNT, offset + 50);
    for (let i = offset; i < end; i++) {
      batch.push(
        (async () => {
          const p = await connectWs(`${BASE_WS}/api/rooms/${pin}/ws`);
          p.ws.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: `NV-${i + 1}` }));
          await p.waitFor((m) => m.type === "SYNC_PLAYER" && m.state.playerId);
          return p;
        })(),
      );
    }
    const joined = await Promise.all(batch);
    players.push(...joined);
  }
  console.log(`[load350] All ${players.length} players joined in ${Date.now() - tJoinStart}ms`);

  // 5. Verify 351st player gets ROOM_FULL
  const overflow = await connectWs(`${BASE_WS}/api/rooms/${pin}/ws`);
  overflow.ws.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: "OverflowUser" }));
  const fullErr = await overflow.waitFor((m) => m.type === "ERROR");
  assert(fullErr.code === "ROOM_FULL", `Expected ROOM_FULL, got ${fullErr.code}`);
  overflow.ws.close();
  console.log("[load350] Verified 351st player rejected with ROOM_FULL");

  // 6. Start question & submit 350 answers simultaneously
  const tAnswerStart = Date.now();
  host.ws.send(JSON.stringify({ type: "HOST_START_GAME" }));
  await Promise.all(
    players.map((p) =>
      p.waitFor((m) => m.type === "SYNC_PLAYER" && m.state.phase === "QUESTION_ACTIVE"),
    ),
  );

  for (let i = 0; i < players.length; i++) {
    players[i].ws.send(
      JSON.stringify({
        type: "PLAYER_ANSWER",
        questionIndex: 0,
        choiceIndex: i % 4,
      }),
    );
  }

  // Wait for auto-conclusion when all 350 answers arrive
  const resultSync = await host.waitFor(
    (m) => m.type === "SYNC_HOST" && m.state.phase === "QUESTION_RESULT",
    20000,
  );
  const answerElapsed = Date.now() - tAnswerStart;
  assert(
    resultSync.state.lastResult.totalAnswers === PLAYER_COUNT,
    `Expected ${PLAYER_COUNT} answers, got ${resultSync.state.lastResult.totalAnswers}`,
  );
  console.log(
    `[load350] All ${PLAYER_COUNT} answers processed & concluded in ${answerElapsed}ms!`,
  );

  // 7. Advance to Podium & verify CSV export has 350 rows
  host.ws.send(JSON.stringify({ type: "HOST_NEXT_STEP" }));
  await host.waitFor((m) => m.type === "SYNC_HOST" && m.state.phase === "PODIUM_FINAL");

  const csvRes = await fetch(`${BASE_HTTP}/api/admin/sessions/${sessionId}/export`);
  assert(csvRes.ok, `CSV export failed: ${csvRes.status}`);
  const csvText = await csvRes.text();
  const lines = csvText.trim().split(/\r?\n/);
  assert(lines.length === PLAYER_COUNT + 1, `Expected ${PLAYER_COUNT + 1} CSV lines, got ${lines.length}`);
  console.log(`[load350] SUCCESS: CSV export verified with ${lines.length - 1} player rows!`);

  // Clean up
  host.ws.close();
  for (const p of players) p.ws.close();
}

main().catch((err) => {
  console.error("[load350] FAILED:", err);
  process.exit(1);
});
