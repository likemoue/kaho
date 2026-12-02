import { Hono } from "hono";
import {
  DEFAULT_ROOM_SETTINGS,
  formatSessionResultsCsv,
  parseQuizCsv,
  type QuestionDTO,
  type QuestionOption,
  type QuestionType,
  type QuizDTO,
  type RoomSettings,
} from "@kaho/shared";
import type { AuthVariables } from "../middleware/accessAuth.js";

interface QuizRow {
  id: string;
  title: string;
  description: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  visibility?: string;
  settings_json?: string | null;
  question_count?: number;
}

interface QuestionRow {
  id: string;
  quiz_id: string;
  order_index: number;
  type: QuestionType;
  prompt: string;
  image_url: string | null;
  options_json: string;
  time_limit_sec: number;
  points_multiplier: number;
}

interface SessionRow {
  id: string;
  quiz_id: string;
  quiz_title: string;
  pin: string;
  host_email: string;
  status: string;
  player_count: number;
  started_at: number;
  ended_at: number | null;
}

function mapQuestionRow(row: QuestionRow): QuestionDTO {
  return {
    id: row.id,
    quizId: row.quiz_id,
    orderIndex: row.order_index,
    type: row.type,
    prompt: row.prompt,
    imageUrl: row.image_url,
    options: JSON.parse(row.options_json) as QuestionOption[],
    timeLimitSec: row.time_limit_sec,
    pointsMultiplier: row.points_multiplier === 2 ? 2 : 1,
  };
}

const VALID_QUESTION_TYPES = new Set<QuestionType>([
  "multiple_choice",
  "true_false",
  "multi_select",
  "type_answer",
  "poll",
  "word_cloud",
]);

function validateQuestionPayload(body: unknown): {
  type: QuestionType;
  prompt: string;
  imageUrl: string | null;
  options: QuestionOption[];
  timeLimitSec: number;
  pointsMultiplier: 1 | 2;
} {
  if (!body || typeof body !== "object") {
    throw new Error("Invalid question payload");
  }
  const input = body as Record<string, unknown>;
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (!prompt || prompt.length > 500) {
    throw new Error("Question prompt must be between 1 and 500 characters");
  }

  const rawType = typeof input.type === "string" ? (input.type as QuestionType) : "multiple_choice";
  const type: QuestionType = VALID_QUESTION_TYPES.has(rawType) ? rawType : "multiple_choice";

  const rawOptions = Array.isArray(input.options) ? input.options : [];
  let options: QuestionOption[] = rawOptions
    .map((o) => {
      if (!o || typeof o !== "object") return null;
      const opt = o as Record<string, unknown>;
      const text = typeof opt.text === "string" ? opt.text.trim() : "";
      if (!text) return null;
      return { text, isCorrect: Boolean(opt.isCorrect) };
    })
    .filter((o): o is QuestionOption => o !== null);

  if (type === "word_cloud") {
    options = [];
  } else if (type === "type_answer") {
    if (options.length < 1 || options.length > 6) {
      throw new Error("Type answer question must have 1 to 6 accepted answers");
    }
    options = options.map((o) => ({ text: o.text, isCorrect: true }));
  } else if (type === "poll") {
    if (options.length < 2 || options.length > 4) {
      throw new Error("Poll question must have between 2 and 4 options");
    }
    options = options.map((o) => ({ text: o.text, isCorrect: false }));
  } else {
    if (options.length < 2 || options.length > 4) {
      throw new Error("Question must have between 2 and 4 non-empty options");
    }
    if (!options.some((o) => o.isCorrect)) {
      throw new Error("At least one option must be marked correct");
    }
  }

  const timeRaw = Number(input.timeLimitSec ?? 10);
  const timeLimitSec = Number.isFinite(timeRaw)
    ? Math.max(5, Math.min(120, Math.round(timeRaw)))
    : 10;
  const pointsMultiplier: 1 | 2 =
    type === "poll" || type === "word_cloud"
      ? 1
      : Number(input.pointsMultiplier) === 2
        ? 2
        : 1;
  const imageUrl =
    typeof input.imageUrl === "string" && input.imageUrl.trim().length > 0
      ? input.imageUrl.trim()
      : null;

  return { type, prompt, imageUrl, options, timeLimitSec, pointsMultiplier };
}

export const adminRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

adminRoutes.get("/me", (c) => {
  return c.json({ email: c.get("userEmail") });
});

adminRoutes.get("/quizzes", async (c) => {
  const email = c.get("userEmail");
  const filter = c.req.query("filter");
  const query =
    filter === "mine"
      ? `SELECT q.id, q.title, q.description, q.created_by, q.created_at, q.updated_at, q.visibility,
                COUNT(qs.id) AS question_count
         FROM quizzes q
         LEFT JOIN questions qs ON qs.quiz_id = q.id
         WHERE q.created_by = ?
         GROUP BY q.id
         ORDER BY q.updated_at DESC`
      : `SELECT q.id, q.title, q.description, q.created_by, q.created_at, q.updated_at, q.visibility,
                COUNT(qs.id) AS question_count
         FROM quizzes q
         LEFT JOIN questions qs ON qs.quiz_id = q.id
         WHERE q.visibility = 'shared' OR q.created_by = ?
         GROUP BY q.id
         ORDER BY q.updated_at DESC`;

  const { results } = await c.env.DB.prepare(query).bind(email).all<QuizRow>();

  const quizzes: QuizDTO[] = (results ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    visibility: r.visibility === "private" ? "private" : "shared",
    questionCount: Number(r.question_count ?? 0),
  }));

  return c.json({ quizzes });
});

adminRoutes.post("/quizzes", async (c) => {
  const body = await c.req
    .json<{ title?: string; description?: string; visibility?: "shared" | "private" }>()
    .catch(() => null);
  const title = body?.title?.trim() ?? "";
  if (!title || title.length > 150) {
    return c.json({ error: "BAD_REQUEST", message: "Quiz title is required (1-150 chars)" }, 400);
  }
  const description = body?.description?.trim() || null;
  const visibility = body?.visibility === "private" ? "private" : "shared";
  const id = crypto.randomUUID();
  const now = Date.now();
  const email = c.get("userEmail");

  await c.env.DB.prepare(
    `INSERT INTO quizzes (id, title, description, created_by, created_at, updated_at, visibility)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, title, description, email, now, now, visibility)
    .run();

  const quiz: QuizDTO = {
    id,
    title,
    description,
    createdBy: email,
    createdAt: now,
    updatedAt: now,
    visibility,
    questionCount: 0,
    questions: [],
  };
  return c.json({ quiz }, 201);
});

adminRoutes.get("/quizzes/:id", async (c) => {
  const quizId = c.req.param("id");
  const email = c.get("userEmail");
  const quizRow = await c.env.DB.prepare(
    `SELECT id, title, description, created_by, created_at, updated_at, visibility, settings_json FROM quizzes WHERE id = ?`,
  )
    .bind(quizId)
    .first<QuizRow>();

  if (!quizRow) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }
  if (quizRow.visibility === "private" && quizRow.created_by !== email) {
    return c.json({ error: "FORBIDDEN" }, 403);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier
     FROM questions
     WHERE quiz_id = ?
     ORDER BY order_index ASC`,
  )
    .bind(quizId)
    .all<QuestionRow>();

  const parsedSettings: RoomSettings = quizRow.settings_json
    ? { ...DEFAULT_ROOM_SETTINGS, ...(JSON.parse(quizRow.settings_json) as Partial<RoomSettings>) }
    : { ...DEFAULT_ROOM_SETTINGS };

  const quiz: QuizDTO = {
    id: quizRow.id,
    title: quizRow.title,
    description: quizRow.description,
    createdBy: quizRow.created_by,
    createdAt: quizRow.created_at,
    updatedAt: quizRow.updated_at,
    visibility: quizRow.visibility === "private" ? "private" : "shared",
    settings: parsedSettings,
    questions: (results ?? []).map(mapQuestionRow),
  };

  return c.json({ quiz });
});

adminRoutes.put("/quizzes/:id", async (c) => {
  const quizId = c.req.param("id");
  const email = c.get("userEmail");
  const existing = await c.env.DB.prepare(
    `SELECT title, description, created_by, visibility, settings_json FROM quizzes WHERE id = ?`,
  )
    .bind(quizId)
    .first<{
      title: string;
      description: string | null;
      created_by: string;
      visibility: string;
      settings_json: string | null;
    }>();
  if (!existing) return c.json({ error: "NOT_FOUND" }, 404);
  if (existing.visibility === "private" && existing.created_by !== email) {
    return c.json({ error: "FORBIDDEN" }, 403);
  }

  const body = await c.req
    .json<{
      title?: string;
      description?: string | null;
      visibility?: "shared" | "private";
      settings?: Partial<RoomSettings>;
    }>()
    .catch(() => null);
  const title = body?.title !== undefined ? body.title.trim() : existing.title;
  if (!title || title.length > 150) {
    return c.json({ error: "BAD_REQUEST", message: "Quiz title is required" }, 400);
  }
  const description =
    body?.description !== undefined ? body.description?.trim() || null : existing.description;
  const visibility =
    body?.visibility === "private" || body?.visibility === "shared"
      ? body.visibility
      : existing.visibility;
  const currentSettings: RoomSettings = existing.settings_json
    ? { ...DEFAULT_ROOM_SETTINGS, ...(JSON.parse(existing.settings_json) as Partial<RoomSettings>) }
    : { ...DEFAULT_ROOM_SETTINGS };
  const mergedSettings: RoomSettings = body?.settings
    ? { ...currentSettings, ...body.settings }
    : currentSettings;
  const now = Date.now();

  await c.env.DB.prepare(
    `UPDATE quizzes SET title = ?, description = ?, visibility = ?, settings_json = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(title, description, visibility, JSON.stringify(mergedSettings), now, quizId)
    .run();

  return c.json({ ok: true, updatedAt: now, settings: mergedSettings });
});

adminRoutes.delete("/quizzes/:id", async (c) => {
  const quizId = c.req.param("id");
  const email = c.get("userEmail");
  const existing = await c.env.DB.prepare(
    `SELECT created_by, visibility FROM quizzes WHERE id = ?`,
  )
    .bind(quizId)
    .first<{ created_by: string; visibility: string }>();
  if (!existing) return c.json({ error: "NOT_FOUND" }, 404);
  if (existing.visibility === "private" && existing.created_by !== email) {
    return c.json({ error: "FORBIDDEN" }, 403);
  }

  await c.env.DB.prepare(`DELETE FROM questions WHERE quiz_id = ?`).bind(quizId).run();
  await c.env.DB.prepare(`DELETE FROM quizzes WHERE id = ?`).bind(quizId).run();
  return c.json({ ok: true });
});

adminRoutes.post("/quizzes/:id/duplicate", async (c) => {
  const quizId = c.req.param("id");
  const email = c.get("userEmail");
  const src = await c.env.DB.prepare(
    `SELECT id, title, description, created_by, visibility FROM quizzes WHERE id = ?`,
  )
    .bind(quizId)
    .first<QuizRow>();
  if (!src) return c.json({ error: "NOT_FOUND" }, 404);
  if (src.visibility === "private" && src.created_by !== email) {
    return c.json({ error: "FORBIDDEN" }, 403);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier
     FROM questions WHERE quiz_id = ? ORDER BY order_index ASC`,
  )
    .bind(quizId)
    .all<QuestionRow>();

  const newQuizId = crypto.randomUUID();
  const now = Date.now();
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO quizzes (id, title, description, created_by, created_at, updated_at, visibility)
       VALUES (?, ?, ?, ?, ?, ?, 'shared')`,
    ).bind(newQuizId, `${src.title} (Copy)`, src.description, email, now, now),
    ...(results ?? []).map((q) =>
      c.env.DB.prepare(
        `INSERT INTO questions (id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        newQuizId,
        q.order_index,
        q.type,
        q.prompt,
        q.image_url,
        q.options_json,
        q.time_limit_sec,
        q.points_multiplier,
      ),
    ),
  ];
  await c.env.DB.batch(statements);
  return c.json({ id: newQuizId }, 201);
});

adminRoutes.put("/quizzes/:id/reorder", async (c) => {
  const quizId = c.req.param("id");
  const body = await c.req.json<{ questionIds?: string[] }>().catch(() => null);
  const questionIds = Array.isArray(body?.questionIds) ? body.questionIds : [];
  if (questionIds.length === 0) {
    return c.json({ error: "BAD_REQUEST" }, 400);
  }

  const statements = questionIds.map((qId, idx) =>
    c.env.DB.prepare(`UPDATE questions SET order_index = ? WHERE id = ? AND quiz_id = ?`).bind(
      idx,
      qId,
      quizId,
    ),
  );
  statements.push(
    c.env.DB.prepare(`UPDATE quizzes SET updated_at = ? WHERE id = ?`).bind(Date.now(), quizId),
  );
  await c.env.DB.batch(statements);
  return c.json({ ok: true });
});

adminRoutes.post("/quizzes/:id/questions", async (c) => {
  const quizId = c.req.param("id");
  const exists = await c.env.DB.prepare(`SELECT id FROM quizzes WHERE id = ?`)
    .bind(quizId)
    .first<{ id: string }>();
  if (!exists) return c.json({ error: "NOT_FOUND" }, 404);

  const rawBody = await c.req.json().catch(() => null);
  let parsed;
  try {
    parsed = validateQuestionPayload(rawBody);
  } catch (err) {
    return c.json(
      { error: "BAD_REQUEST", message: err instanceof Error ? err.message : "Invalid payload" },
      400,
    );
  }

  const maxOrder = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(order_index), -1) AS max_order FROM questions WHERE quiz_id = ?`,
  )
    .bind(quizId)
    .first<{ max_order: number }>();

  const nextOrder = Number(maxOrder?.max_order ?? -1) + 1;
  const qId = crypto.randomUUID();
  const now = Date.now();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO questions (id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      qId,
      quizId,
      nextOrder,
      parsed.type,
      parsed.prompt,
      parsed.imageUrl,
      JSON.stringify(parsed.options),
      parsed.timeLimitSec,
      parsed.pointsMultiplier,
    ),
    c.env.DB.prepare(`UPDATE quizzes SET updated_at = ? WHERE id = ?`).bind(now, quizId),
  ]);

  const question: QuestionDTO = {
    id: qId,
    quizId,
    orderIndex: nextOrder,
    type: parsed.type,
    prompt: parsed.prompt,
    imageUrl: parsed.imageUrl,
    options: parsed.options,
    timeLimitSec: parsed.timeLimitSec,
    pointsMultiplier: parsed.pointsMultiplier,
  };
  return c.json({ question }, 201);
});

adminRoutes.put("/quizzes/:id/questions/:qid", async (c) => {
  const quizId = c.req.param("id");
  const qId = c.req.param("qid");
  const rawBody = await c.req.json().catch(() => null);

  let parsed;
  try {
    parsed = validateQuestionPayload(rawBody);
  } catch (err) {
    return c.json(
      { error: "BAD_REQUEST", message: err instanceof Error ? err.message : "Invalid payload" },
      400,
    );
  }

  const res = await c.env.DB.prepare(
    `UPDATE questions
     SET type = ?, prompt = ?, image_url = ?, options_json = ?, time_limit_sec = ?, points_multiplier = ?
     WHERE id = ? AND quiz_id = ?`,
  )
    .bind(
      parsed.type,
      parsed.prompt,
      parsed.imageUrl,
      JSON.stringify(parsed.options),
      parsed.timeLimitSec,
      parsed.pointsMultiplier,
      qId,
      quizId,
    )
    .run();

  if ((res.meta?.changes ?? 0) === 0) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }
  await c.env.DB.prepare(`UPDATE quizzes SET updated_at = ? WHERE id = ?`)
    .bind(Date.now(), quizId)
    .run();

  return c.json({ ok: true });
});

adminRoutes.delete("/quizzes/:id/questions/:qid", async (c) => {
  const quizId = c.req.param("id");
  const qId = c.req.param("qid");
  const res = await c.env.DB.prepare(`DELETE FROM questions WHERE id = ? AND quiz_id = ?`)
    .bind(qId, quizId)
    .run();
  if ((res.meta?.changes ?? 0) === 0) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }
  await c.env.DB.prepare(`UPDATE quizzes SET updated_at = ? WHERE id = ?`)
    .bind(Date.now(), quizId)
    .run();
  return c.json({ ok: true });
});

adminRoutes.post("/quizzes/:id/import", async (c) => {
  const quizId = c.req.param("id");
  const exists = await c.env.DB.prepare(`SELECT id FROM quizzes WHERE id = ?`)
    .bind(quizId)
    .first<{ id: string }>();
  if (!exists) return c.json({ error: "NOT_FOUND" }, 404);

  const body = await c.req
    .json<{ csv?: string; questions?: unknown[] }>()
    .catch(() => null);
  if (!body) {
    return c.json({ error: "BAD_REQUEST", message: "Invalid JSON body" }, 400);
  }

  let parsedQuestions;
  try {
    if (typeof body.csv === "string") {
      parsedQuestions = parseQuizCsv(body.csv);
    } else if (Array.isArray(body.questions)) {
      parsedQuestions = body.questions.map((item) => validateQuestionPayload(item));
    } else {
      return c.json({ error: "BAD_REQUEST", message: "Provide csv or questions array" }, 400);
    }
  } catch (err) {
    return c.json(
      { error: "BAD_REQUEST", message: err instanceof Error ? err.message : "Import failed" },
      400,
    );
  }

  if (parsedQuestions.length === 0) {
    return c.json({ error: "BAD_REQUEST", message: "No questions found in import" }, 400);
  }

  const maxOrder = await c.env.DB.prepare(
    `SELECT COALESCE(MAX(order_index), -1) AS max_order FROM questions WHERE quiz_id = ?`,
  )
    .bind(quizId)
    .first<{ max_order: number }>();

  let nextOrder = Number(maxOrder?.max_order ?? -1) + 1;
  const statements = parsedQuestions.map((q) =>
    c.env.DB.prepare(
      `INSERT INTO questions (id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(),
      quizId,
      nextOrder++,
      q.type,
      q.prompt,
      q.imageUrl,
      JSON.stringify(q.options),
      q.timeLimitSec,
      q.pointsMultiplier,
    ),
  );
  statements.push(
    c.env.DB.prepare(`UPDATE quizzes SET updated_at = ? WHERE id = ?`).bind(Date.now(), quizId),
  );

  await c.env.DB.batch(statements);
  return c.json({ importedCount: parsedQuestions.length }, 201);
});

adminRoutes.get("/sessions", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, quiz_id, quiz_title, pin, host_email, status, player_count, started_at, ended_at
     FROM game_sessions
     ORDER BY started_at DESC
     LIMIT 50`,
  ).all<SessionRow>();

  return c.json({ sessions: results ?? [] });
});

adminRoutes.get("/sessions/:sessionId/export", async (c) => {
  const sessionId = c.req.param("sessionId");
  const session = await c.env.DB.prepare(
    `SELECT id, quiz_title, pin FROM game_sessions WHERE id = ?`,
  )
    .bind(sessionId)
    .first<{ id: string; quiz_title: string; pin: string }>();

  if (!session) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT rank, nickname, score, correct_count
     FROM session_results
     WHERE session_id = ?
     ORDER BY rank ASC`,
  )
    .bind(sessionId)
    .all<{ rank: number; nickname: string; score: number; correct_count: number }>();

  const csv = formatSessionResultsCsv(
    (results ?? []).map((r) => ({
      rank: r.rank,
      nickname: r.nickname,
      score: r.score,
      correctCount: r.correct_count,
    })),
  );

  const safePin = session.pin.replace(/[^0-9a-zA-Z_-]/g, "");
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="kaho-results-${safePin}.csv"`,
    },
  });
});

adminRoutes.get("/sessions/:sessionId/report", async (c) => {
  const sessionId = c.req.param("sessionId");
  const session = await c.env.DB.prepare(
    `SELECT id, quiz_id, quiz_title, pin, host_email, status, player_count, started_at, ended_at
     FROM game_sessions WHERE id = ?`,
  )
    .bind(sessionId)
    .first<SessionRow>();

  if (!session) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }

  const [resultsRes, answersRes] = await Promise.all([
    c.env.DB.prepare(
      `SELECT player_id, rank, nickname, score, correct_count
       FROM session_results
       WHERE session_id = ?
       ORDER BY rank ASC`,
    )
      .bind(sessionId)
      .all<{
        player_id: string;
        rank: number;
        nickname: string;
        score: number;
        correct_count: number;
      }>(),
    c.env.DB.prepare(
      `SELECT player_id, question_index, prompt, answer_text, is_correct, points_earned
       FROM session_answers
       WHERE session_id = ?
       ORDER BY question_index ASC`,
    )
      .bind(sessionId)
      .all<{
        player_id: string;
        question_index: number;
        prompt: string;
        answer_text: string;
        is_correct: number;
        points_earned: number;
      }>(),
  ]);

  return c.json({
    session,
    results: resultsRes.results ?? [],
    answers: answersRes.results ?? [],
  });
});

adminRoutes.delete("/sessions/:sessionId", async (c) => {
  const sessionId = c.req.param("sessionId");
  const exists = await c.env.DB.prepare(`SELECT id FROM game_sessions WHERE id = ?`)
    .bind(sessionId)
    .first<{ id: string }>();
  if (!exists) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }
  await c.env.DB.batch([
    c.env.DB.prepare(`DELETE FROM session_answers WHERE session_id = ?`).bind(sessionId),
    c.env.DB.prepare(`DELETE FROM session_results WHERE session_id = ?`).bind(sessionId),
    c.env.DB.prepare(`DELETE FROM game_sessions WHERE id = ?`).bind(sessionId),
  ]);
  return c.json({ ok: true });
});
