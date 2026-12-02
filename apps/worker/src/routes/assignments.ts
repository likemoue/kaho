import { Hono } from "hono";
import {
  calculateMultiSelectScore,
  calculateQuestionScore,
  escapeCsvCell,
  isTypeAnswerMatch,
  type PublicQuestion,
  type QuestionDTO,
  type QuestionOption,
  type QuestionType,
} from "@kaho/shared";
import type { AuthVariables } from "../middleware/accessAuth.js";

function generateAssignCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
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

async function loadQuizQuestions(db: D1Database, quizId: string): Promise<QuestionDTO[]> {
  const { results } = await db
    .prepare(
      `SELECT id, quiz_id, order_index, type, prompt, image_url, options_json, time_limit_sec, points_multiplier
       FROM questions WHERE quiz_id = ? ORDER BY order_index ASC`,
    )
    .bind(quizId)
    .all<QuestionRow>();

  return (results ?? []).map((row) => ({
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
}

function toPublicQuestion(
  q: QuestionDTO,
  index: number,
  total: number,
  startedAt: number,
  endsAt: number,
): PublicQuestion {
  return {
    index,
    total,
    type: q.type,
    prompt: q.prompt,
    imageUrl: q.imageUrl,
    options: q.type === "type_answer" || q.type === "word_cloud" ? [] : q.options.map((o) => o.text),
    timeLimitSec: q.timeLimitSec,
    pointsMultiplier: q.pointsMultiplier,
    startedAt,
    endsAt,
  };
}

export const adminAssignmentRoutes = new Hono<{ Bindings: Env; Variables: AuthVariables }>();

adminAssignmentRoutes.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.code, a.quiz_id, a.quiz_title, a.created_by, a.opens_at, a.closes_at,
            a.require_identity, a.created_at, COUNT(at.id) AS attempt_count
     FROM assignments a
     LEFT JOIN assignment_attempts at ON at.assignment_id = a.id AND at.status = 'completed'
     GROUP BY a.id
     ORDER BY a.created_at DESC
     LIMIT 30`,
  ).all();

  return c.json({ assignments: results ?? [] });
});

adminAssignmentRoutes.post("/", async (c) => {
  const body = await c.req
    .json<{ quizId?: string; opensAt?: number; closesAt?: number; requireIdentity?: boolean }>()
    .catch(() => null);
  const quizId = body?.quizId?.trim();
  if (!quizId) {
    return c.json({ error: "BAD_REQUEST", message: "quizId is required" }, 400);
  }

  const quiz = await c.env.DB.prepare(`SELECT id, title FROM quizzes WHERE id = ?`)
    .bind(quizId)
    .first<{ id: string; title: string }>();
  if (!quiz) return c.json({ error: "NOT_FOUND" }, 404);

  const questions = await loadQuizQuestions(c.env.DB, quizId);
  if (questions.length === 0) {
    return c.json({ error: "BAD_REQUEST", message: "Quiz has no questions" }, 400);
  }

  const now = Date.now();
  const opensAt = Number(body?.opensAt ?? now);
  const closesAt = Number(body?.closesAt ?? now + 7 * 24 * 3600 * 1000);
  if (closesAt <= opensAt) {
    return c.json({ error: "BAD_REQUEST", message: "closesAt must be after opensAt" }, 400);
  }

  const id = crypto.randomUUID();
  const code = generateAssignCode();
  const requireIdentity = body?.requireIdentity ? 1 : 0;

  await c.env.DB.prepare(
    `INSERT INTO assignments (id, code, quiz_id, quiz_title, created_by, opens_at, closes_at, require_identity, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, code, quiz.id, quiz.title, c.get("userEmail"), opensAt, closesAt, requireIdentity, now)
    .run();

  return c.json(
    {
      assignment: {
        id,
        code,
        quiz_id: quiz.id,
        quiz_title: quiz.title,
        opens_at: opensAt,
        closes_at: closesAt,
        require_identity: requireIdentity,
      },
    },
    201,
  );
});

adminAssignmentRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await c.env.DB.prepare(`DELETE FROM assignments WHERE id = ?`).bind(id).run();
  return c.json({ ok: true });
});

adminAssignmentRoutes.get("/:id/export", async (c) => {
  const id = c.req.param("id");
  const assign = await c.env.DB.prepare(`SELECT code FROM assignments WHERE id = ?`)
    .bind(id)
    .first<{ code: string }>();
  if (!assign) return c.json({ error: "NOT_FOUND" }, 404);

  const { results } = await c.env.DB.prepare(
    `SELECT nickname, identity, score, correct_count, completed_at
     FROM assignment_attempts
     WHERE assignment_id = ? AND status = 'completed'
     ORDER BY score DESC, completed_at ASC`,
  )
    .bind(id)
    .all<{
      nickname: string;
      identity: string | null;
      score: number;
      correct_count: number;
      completed_at: number | null;
    }>();

  const header = ["Rank", "Nickname", "Identity", "Score", "CorrectAnswers", "CompletedAt"].join(",");
  const rows = (results ?? []).map((r, idx) =>
    [
      idx + 1,
      escapeCsvCell(r.nickname),
      escapeCsvCell(r.identity ?? ""),
      r.score,
      r.correct_count,
      escapeCsvCell(r.completed_at ? new Date(r.completed_at).toISOString() : ""),
    ].join(","),
  );
  const csv = `\uFEFF${[header, ...rows].join("\r\n")}\r\n`;

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="kaho-assign-${assign.code}.csv"`,
    },
  });
});

export const publicAssignmentRoutes = new Hono<{ Bindings: Env }>();

publicAssignmentRoutes.get("/:code", async (c) => {
  const code = c.req.param("code").trim().toUpperCase();
  const assign = await c.env.DB.prepare(
    `SELECT id, code, quiz_id, quiz_title, opens_at, closes_at, require_identity
     FROM assignments WHERE code = ?`,
  )
    .bind(code)
    .first<{
      id: string;
      code: string;
      quiz_id: string;
      quiz_title: string;
      opens_at: number;
      closes_at: number;
      require_identity: number;
    }>();

  if (!assign) return c.json({ error: "NOT_FOUND" }, 404);

  const countRow = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM questions WHERE quiz_id = ?`,
  )
    .bind(assign.quiz_id)
    .first<{ cnt: number }>();

  const now = Date.now();
  const status = now < assign.opens_at ? "upcoming" : now > assign.closes_at ? "closed" : "open";

  return c.json({
    code: assign.code,
    quizTitle: assign.quiz_title,
    opensAt: assign.opens_at,
    closesAt: assign.closes_at,
    status,
    requireIdentity: assign.require_identity === 1,
    questionCount: Number(countRow?.cnt ?? 0),
    serverTime: now,
  });
});

publicAssignmentRoutes.post("/:code/start", async (c) => {
  const code = c.req.param("code").trim().toUpperCase();
  const assign = await c.env.DB.prepare(
    `SELECT id, quiz_id, opens_at, closes_at, require_identity FROM assignments WHERE code = ?`,
  )
    .bind(code)
    .first<{
      id: string;
      quiz_id: string;
      opens_at: number;
      closes_at: number;
      require_identity: number;
    }>();

  if (!assign) return c.json({ error: "NOT_FOUND" }, 404);

  const now = Date.now();
  if (now < assign.opens_at || now > assign.closes_at) {
    return c.json({ error: "ASSIGNMENT_CLOSED", message: "Assignment is not open" }, 403);
  }

  const body = await c.req
    .json<{ nickname?: string; identity?: string }>()
    .catch(() => null);
  const nickname = body?.nickname?.trim() ?? "";
  if (nickname.length < 2 || nickname.length > 24) {
    return c.json({ error: "NICKNAME_INVALID" }, 400);
  }
  const identity = body?.identity?.trim() ?? "";
  if (assign.require_identity === 1 && identity.length < 2) {
    return c.json({ error: "IDENTITY_REQUIRED" }, 400);
  }

  const questions = await loadQuizQuestions(c.env.DB, assign.quiz_id);
  const firstQ = questions[0];
  if (!firstQ) return c.json({ error: "BAD_REQUEST" }, 400);

  const attemptId = crypto.randomUUID();
  const expiresAt = now + firstQ.timeLimitSec * 1000;

  await c.env.DB.prepare(
    `INSERT INTO assignment_attempts
       (id, assignment_id, nickname, identity, current_index, question_started_at, question_expires_at, score, streak, correct_count, status, started_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, 0, 0, 0, 'in_progress', ?)`,
  )
    .bind(attemptId, assign.id, nickname, identity || null, now, expiresAt, now)
    .run();

  return c.json(
    {
      attemptId,
      nickname,
      score: 0,
      streak: 0,
      correctCount: 0,
      status: "in_progress",
      question: toPublicQuestion(firstQ, 0, questions.length, now, expiresAt),
      serverTime: now,
    },
    201,
  );
});

publicAssignmentRoutes.get("/:code/attempt/:attemptId", async (c) => {
  const code = c.req.param("code").trim().toUpperCase();
  const attemptId = c.req.param("attemptId");

  const row = await c.env.DB.prepare(
    `SELECT at.*, a.quiz_id, a.quiz_title
     FROM assignment_attempts at
     JOIN assignments a ON a.id = at.assignment_id
     WHERE at.id = ? AND a.code = ?`,
  )
    .bind(attemptId, code)
    .first<{
      id: string;
      quiz_id: string;
      quiz_title: string;
      nickname: string;
      current_index: number;
      question_started_at: number;
      question_expires_at: number;
      score: number;
      streak: number;
      correct_count: number;
      status: string;
    }>();

  if (!row) return c.json({ error: "NOT_FOUND" }, 404);
  const questions = await loadQuizQuestions(c.env.DB, row.quiz_id);
  const q = row.status === "in_progress" ? questions[row.current_index] : undefined;

  return c.json({
    attemptId: row.id,
    quizTitle: row.quiz_title,
    nickname: row.nickname,
    score: row.score,
    streak: row.streak,
    correctCount: row.correct_count,
    totalQuestions: questions.length,
    status: row.status,
    question: q
      ? toPublicQuestion(
          q,
          row.current_index,
          questions.length,
          row.question_started_at,
          row.question_expires_at,
        )
      : null,
    serverTime: Date.now(),
  });
});

publicAssignmentRoutes.post("/:code/attempt/:attemptId/answer", async (c) => {
  const code = c.req.param("code").trim().toUpperCase();
  const attemptId = c.req.param("attemptId");

  const attempt = await c.env.DB.prepare(
    `SELECT at.*, a.quiz_id
     FROM assignment_attempts at
     JOIN assignments a ON a.id = at.assignment_id
     WHERE at.id = ? AND a.code = ?`,
  )
    .bind(attemptId, code)
    .first<{
      id: string;
      quiz_id: string;
      current_index: number;
      question_started_at: number;
      question_expires_at: number;
      score: number;
      streak: number;
      correct_count: number;
      status: string;
    }>();

  if (!attempt) return c.json({ error: "NOT_FOUND" }, 404);
  if (attempt.status !== "in_progress") {
    return c.json({ error: "INVALID_STATE", message: "Attempt already completed" }, 400);
  }

  const body = await c.req
    .json<{
      questionIndex?: number;
      choiceIndex?: number;
      choiceIndices?: number[];
      textAnswer?: string;
    }>()
    .catch(() => null);

  if (!body || body.questionIndex !== attempt.current_index) {
    return c.json({ error: "INVALID_STATE" }, 400);
  }

  const questions = await loadQuizQuestions(c.env.DB, attempt.quiz_id);
  const q = questions[attempt.current_index];
  if (!q) return c.json({ error: "NOT_FOUND" }, 404);

  const now = Date.now();
  const timedOut = now > attempt.question_expires_at;
  const elapsedMs = now - attempt.question_started_at;

  let isCorrect = false;
  let isNeutral = false;
  let pointsEarned = 0;
  let newStreak = attempt.streak;
  let answerText = timedOut ? "(Hết giờ)" : "";

  if (!timedOut) {
    if (q.type === "word_cloud" || q.type === "poll") {
      isNeutral = true;
      answerText =
        q.type === "word_cloud"
          ? (body.textAnswer ?? "").trim().slice(0, 30)
          : q.options[body.choiceIndex ?? -1]?.text ?? "";
    } else if (q.type === "type_answer") {
      const txt = (body.textAnswer ?? "").trim().slice(0, 100);
      answerText = txt;
      isCorrect = isTypeAnswerMatch(
        txt,
        q.options.map((o) => o.text),
      );
      const res = calculateQuestionScore({
        isCorrect,
        elapsedMs,
        timeLimitSec: q.timeLimitSec,
        pointsMultiplier: q.pointsMultiplier,
        previousStreak: attempt.streak,
      });
      pointsEarned = res.pointsEarned;
      newStreak = res.newStreak;
    } else if (q.type === "multi_select") {
      const selected = Array.from(new Set(body.choiceIndices ?? [])).filter(
        (idx) => idx >= 0 && idx < q.options.length,
      );
      answerText = selected.map((idx) => q.options[idx]?.text ?? String(idx)).join("; ");
      const correctIndices = q.options
        .map((o, idx) => (o.isCorrect ? idx : -1))
        .filter((idx) => idx >= 0);
      const res = calculateMultiSelectScore({
        selectedIndices: selected,
        correctIndices,
        elapsedMs,
        timeLimitSec: q.timeLimitSec,
        pointsMultiplier: q.pointsMultiplier,
        previousStreak: attempt.streak,
      });
      pointsEarned = res.pointsEarned;
      newStreak = res.newStreak;
      isCorrect = pointsEarned > 0;
    } else {
      const idx = body.choiceIndex ?? -1;
      answerText = q.options[idx]?.text ?? "";
      isCorrect = Boolean(q.options[idx]?.isCorrect);
      const res = calculateQuestionScore({
        isCorrect,
        elapsedMs,
        timeLimitSec: q.timeLimitSec,
        pointsMultiplier: q.pointsMultiplier,
        previousStreak: attempt.streak,
      });
      pointsEarned = res.pointsEarned;
      newStreak = res.newStreak;
    }
  } else if (q.type !== "poll" && q.type !== "word_cloud") {
    newStreak = 0;
  }

  const nextIdx = attempt.current_index + 1;
  const nextQ = questions[nextIdx];
  const completed = !nextQ;
  const newScore = attempt.score + pointsEarned;
  const newCorrectCount = attempt.correct_count + (isCorrect ? 1 : 0);
  const nextExpiresAt = nextQ ? now + nextQ.timeLimitSec * 1000 : 0;

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO assignment_answers (attempt_id, question_index, answer_text, is_correct, points_earned)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(attempt_id, question_index) DO NOTHING`,
    ).bind(attempt.id, attempt.current_index, answerText, isCorrect ? 1 : 0, pointsEarned),
    c.env.DB.prepare(
      `UPDATE assignment_attempts
       SET current_index = ?,
           question_started_at = ?,
           question_expires_at = ?,
           score = ?,
           streak = ?,
           correct_count = ?,
           status = ?,
           completed_at = ?
       WHERE id = ?`,
    ).bind(
      nextIdx,
      now,
      nextExpiresAt,
      newScore,
      newStreak,
      newCorrectCount,
      completed ? "completed" : "in_progress",
      completed ? now : null,
      attempt.id,
    ),
  ]);

  return c.json({
    timedOut,
    isCorrect,
    isNeutral,
    pointsEarned,
    totalScore: newScore,
    streak: newStreak,
    correctCount: newCorrectCount,
    completed,
    nextQuestion: nextQ
      ? toPublicQuestion(nextQ, nextIdx, questions.length, now, nextExpiresAt)
      : null,
    serverTime: now,
  });
});
