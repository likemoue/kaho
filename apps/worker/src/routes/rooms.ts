import { Hono } from "hono";
import {
  DEFAULT_ROOM_SETTINGS,
  type QuestionDTO,
  type QuestionOption,
  type QuestionType,
  type RoomSettings,
} from "@kaho/shared";
import type { AuthVariables } from "../middleware/accessAuth.js";

function generatePin(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return String(100000 + (bytes[0] % 900000));
}

export const hostRoomRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

hostRoomRoutes.get("/rooms/active", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, quiz_id, quiz_title, pin, host_email, started_at
     FROM game_sessions
     WHERE status = 'active'
     ORDER BY started_at DESC
     LIMIT 15`,
  ).all<{
    id: string;
    quiz_id: string;
    quiz_title: string;
    pin: string;
    host_email: string;
    started_at: number;
  }>();

  const activeRooms: Array<{
    sessionId: string;
    pin: string;
    quizTitle: string;
    hostEmail: string;
    phase: string;
    playerCount: number;
    startedAt: number;
  }> = [];

  for (const row of results ?? []) {
    const stub = c.env.QUIZ_ROOM.getByName(row.pin);
    const info = await stub.getRoomInfo();
    if (info.exists && info.phase && info.phase !== "PODIUM_FINAL") {
      activeRooms.push({
        sessionId: row.id,
        pin: row.pin,
        quizTitle: row.quiz_title,
        hostEmail: row.host_email,
        phase: info.phase,
        playerCount: info.playerCount,
        startedAt: row.started_at,
      });
    }
  }

  return c.json({ activeRooms });
});

hostRoomRoutes.post("/rooms", async (c) => {
  const body = await c.req
    .json<{ quizId?: string; settings?: Partial<RoomSettings> }>()
    .catch(() => null);
  const quizId = body?.quizId?.trim();
  if (!quizId) {
    return c.json({ error: "BAD_REQUEST", message: "quizId is required" }, 400);
  }

  const quiz = await c.env.DB.prepare(
    `SELECT id, title, settings_json FROM quizzes WHERE id = ?`,
  )
    .bind(quizId)
    .first<{ id: string; title: string; settings_json: string | null }>();

  if (!quiz) {
    return c.json({ error: "NOT_FOUND", message: "Quiz not found" }, 404);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier
     FROM questions
     WHERE quiz_id = ?
     ORDER BY order_index ASC`,
  )
    .bind(quizId)
    .all<{
      id: string;
      quiz_id: string;
      order_index: number;
      type: QuestionType;
      prompt: string;
      image_url: string | null;
      options_json: string;
      time_limit_sec: number;
      points_multiplier: number;
    }>();

  const questions: QuestionDTO[] = (results ?? []).map((row) => ({
    id: row.id,
    quizId: row.quiz_id,
    orderIndex: row.order_index,
    type: row.type,
    prompt: row.prompt,
    imageUrl: row.image_url,
    options: JSON.parse(row.options_json) as QuestionOption[],
    timeLimitSec: row.time_limit_sec,
    pointsMultiplier: row.points_multiplier === 2 ? 2 : 1,
  }));

  if (questions.length === 0) {
    return c.json({ error: "BAD_REQUEST", message: "Quiz has no questions" }, 400);
  }

  const savedQuizSettings = quiz.settings_json
    ? (JSON.parse(quiz.settings_json) as Partial<RoomSettings>)
    : {};

  const settings: RoomSettings = {
    ...DEFAULT_ROOM_SETTINGS,
    ...savedQuizSettings,
    ...(body?.settings ?? {}),
  };

  const maxPlayers = Math.max(2, Number(c.env.MAX_PLAYERS_PER_ROOM || 350));
  const sessionId = crypto.randomUUID();
  const hostSecret = crypto.randomUUID();
  const hostEmail = c.get("userEmail");

  let chosenPin: string | null = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generatePin();
    const stub = c.env.QUIZ_ROOM.getByName(candidate);
    const res = await stub.initRoom({
      sessionId,
      pin: candidate,
      quizId: quiz.id,
      quizTitle: quiz.title,
      hostEmail,
      hostSecret,
      maxPlayers,
      settings,
      questions,
    });
    if (res.ok) {
      chosenPin = candidate;
      break;
    }
  }

  if (!chosenPin) {
    return c.json({ error: "CONFLICT", message: "Could not allocate room PIN" }, 409);
  }

  await c.env.DB.prepare(
    `INSERT INTO game_sessions (id, quiz_id, quiz_title, pin, host_email, status, player_count, started_at, settings_json)
     VALUES (?, ?, ?, ?, ?, 'active', 0, ?, ?)`,
  )
    .bind(sessionId, quiz.id, quiz.title, chosenPin, hostEmail, Date.now(), JSON.stringify(settings))
    .run();

  return c.json({ sessionId, pin: chosenPin, hostSecret, maxPlayers, settings }, 201);
});

hostRoomRoutes.get("/rooms/:pin/ws", async (c) => {
  const pin = c.req.param("pin");
  const stub = c.env.QUIZ_ROOM.getByName(pin);
  const url = new URL(c.req.url);
  url.searchParams.set("role", "host");

  const headers = new Headers(c.req.raw.headers);
  headers.set("x-kaho-host-verified", "1");
  return stub.fetch(new Request(url.toString(), { headers, method: "GET" }));
});

export const publicRoomRoutes = new Hono<{ Bindings: Env }>();

publicRoomRoutes.get("/:pin", async (c) => {
  const pin = c.req.param("pin").trim();
  if (!/^\d{6}$/.test(pin)) {
    return c.json({ exists: false, error: "ROOM_NOT_FOUND" }, 404);
  }
  const stub = c.env.QUIZ_ROOM.getByName(pin);
  const info = await stub.getRoomInfo();
  if (!info.exists) {
    return c.json({ exists: false, error: "ROOM_NOT_FOUND" }, 404);
  }
  return c.json(info);
});

publicRoomRoutes.get("/:pin/ws", async (c) => {
  const pin = c.req.param("pin").trim();
  if (!/^\d{6}$/.test(pin)) {
    return c.json({ error: "ROOM_NOT_FOUND" }, 404);
  }
  const stub = c.env.QUIZ_ROOM.getByName(pin);
  const url = new URL(c.req.url);
  url.searchParams.set("role", "player");

  const headers = new Headers(c.req.raw.headers);
  headers.delete("x-kaho-host-verified");
  return stub.fetch(new Request(url.toString(), { headers, method: "GET" }));
});
