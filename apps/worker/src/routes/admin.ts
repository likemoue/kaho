import { Hono } from "hono";
import {
  formatSessionResultsCsv,
  parseQuizCsv,
  type QuestionDTO,
  type QuestionOption,
  type QuestionType,
  type QuizDTO,
} from "@kaho/shared";
import type { AuthVariables } from "../middleware/accessAuth.js";

interface QuizRow {
  id: string;
  title: string;
  description: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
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

  const type: QuestionType = input.type === "true_false" ? "true_false" : "multiple_choice";
  const rawOptions = Array.isArray(input.options) ? input.options : [];
  const options: QuestionOption[] = rawOptions
    .map((o) => {
      if (!o || typeof o !== "object") return null;
      const opt = o as Record<string, unknown>;
      const text = typeof opt.text === "string" ? opt.text.trim() : "";
      if (!text) return null;
      return { text, isCorrect: Boolean(opt.isCorrect) };
    })
    .filter((o): o is QuestionOption => o !== null);

  if (options.length < 2 || options.length > 4) {
    throw new Error("Question must have between 2 and 4 non-empty options");
  }
  if (!options.some((o) => o.isCorrect)) {
    throw new Error("At least one option must be marked correct");
  }

  const timeRaw = Number(input.timeLimitSec ?? 20);
  const timeLimitSec = Number.isFinite(timeRaw)
    ? Math.max(5, Math.min(120, Math.round(timeRaw)))
    : 20;
  const pointsMultiplier: 1 | 2 = Number(input.pointsMultiplier) === 2 ? 2 : 1;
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
  const { results } = await c.env.DB.prepare(
    `SELECT q.id, q.title, q.description, q.created_by, q.created_at, q.updated_at,
            COUNT(qs.id) AS question_count
     FROM quizzes q
     LEFT JOIN questions qs ON qs.quiz_id = q.id
     GROUP BY q.id
     ORDER BY q.updated_at DESC`,
  ).all<QuizRow>();

  const quizzes: QuizDTO[] = (results ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    questionCount: Number(r.question_count ?? 0),
  }));

  return c.json({ quizzes });
});

adminRoutes.post("/quizzes", async (c) => {
  const body = await c.req.json<{ title?: string; description?: string }>().catch(() => null);
  const title = body?.title?.trim() ?? "";
  if (!title || title.length > 150) {
    return c.json({ error: "BAD_REQUEST", message: "Quiz title is required (1-150 chars)" }, 400);
  }
  const description = body?.description?.trim() || null;
  const id = crypto.randomUUID();
  const now = Date.now();
  const email = c.get("userEmail");

  await c.env.DB.prepare(
    `INSERT INTO quizzes (id, title, description, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, title, description, email, now, now)
    .run();

  const quiz: QuizDTO = {
    id,
    title,
    description,
    createdBy: email,
    createdAt: now,
    updatedAt: now,
    questionCount: 0,
    questions: [],
  };
  return c.json({ quiz }, 201);
});

adminRoutes.get("/quizzes/:id", async (c) => {
  const quizId = c.req.param("id");
  const quizRow = await c.env.DB.prepare(
    `SELECT id, title, description, created_by, created_at, updated_at FROM quizzes WHERE id = ?`,
  )
    .bind(quizId)
    .first<QuizRow>();

  if (!quizRow) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier
     FROM questions
     WHERE quiz_id = ?
     ORDER BY order_index ASC`,
  )
    .bind(quizId)
    .all<QuestionRow>();

  const quiz: QuizDTO = {
    id: quizRow.id,
    title: quizRow.title,
    description: quizRow.description,
    createdBy: quizRow.created_by,
    createdAt: quizRow.created_at,
    updatedAt: quizRow.updated_at,
    questions: (results ?? []).map(mapQuestionRow),
  };

  return c.json({ quiz });
});

adminRoutes.put("/quizzes/:id", async (c) => {
  const quizId = c.req.param("id");
  const body = await c.req.json<{ title?: string; description?: string | null }>().catch(() => null);
  const title = body?.title?.trim() ?? "";
  if (!title || title.length > 150) {
    return c.json({ error: "BAD_REQUEST", message: "Quiz title is required" }, 400);
  }
  const description = body?.description?.trim() || null;
  const now = Date.now();

  const res = await c.env.DB.prepare(
    `UPDATE quizzes SET title = ?, description = ?, updated_at = ? WHERE id = ?`,
  )
    .bind(title, description, now, quizId)
    .run();

  if ((res.meta?.changes ?? 0) === 0) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }
  return c.json({ ok: true, updatedAt: now });
});

adminRoutes.delete("/quizzes/:id", async (c) => {
  const quizId = c.req.param("id");
  await c.env.DB.prepare(`DELETE FROM questions WHERE quiz_id = ?`).bind(quizId).run();
  const res = await c.env.DB.prepare(`DELETE FROM quizzes WHERE id = ?`).bind(quizId).run();
  if ((res.meta?.changes ?? 0) === 0) {
    return c.json({ error: "NOT_FOUND" }, 404);
  }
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
