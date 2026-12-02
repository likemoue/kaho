import type { QuestionOption, QuestionType } from "./types.js";

export interface ParsedImportQuestion {
  type: QuestionType;
  prompt: string;
  imageUrl: string | null;
  options: QuestionOption[];
  timeLimitSec: number;
  pointsMultiplier: 1 | 2;
}

/**
 * Parse RFC-4180 style CSV text (supports UTF-8 BOM, quoted fields, escaped quotes).
 */
export function parseCsvRows(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

const CORRECT_MAP: Record<string, number> = {
  A: 0,
  "1": 0,
  B: 1,
  "2": 1,
  C: 2,
  "3": 2,
  D: 3,
  "4": 3,
};

const VALID_TYPES = new Set<QuestionType>([
  "multiple_choice",
  "true_false",
  "multi_select",
  "type_answer",
  "poll",
  "word_cloud",
]);

/**
 * Parse quiz questions CSV with columns:
 * prompt,type,option_a,option_b,option_c,option_d,correct,time_limit_sec,points_multiplier,image_url
 */
export function parseQuizCsv(csvText: string): ParsedImportQuestion[] {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) return [];

  const firstLower = rows[0].map((c) => c.toLowerCase());
  const startIdx = firstLower[0] === "prompt" || firstLower[0] === "question" ? 1 : 0;

  const questions: ParsedImportQuestion[] = [];
  for (let i = startIdx; i < rows.length; i++) {
    const cols = rows[i];
    const prompt = cols[0] ?? "";
    if (!prompt) {
      throw new Error(`Row ${i + 1}: missing question prompt`);
    }

    const rawType = (cols[1] || "multiple_choice").toLowerCase() as QuestionType;
    const type: QuestionType = VALID_TYPES.has(rawType) ? rawType : "multiple_choice";

    const parsedTime = Number(cols[7] || 20);
    const timeLimitSec = Number.isFinite(parsedTime)
      ? Math.max(5, Math.min(120, Math.round(parsedTime)))
      : 20;
    const pointsMultiplier: 1 | 2 = Number(cols[8]) === 2 ? 2 : 1;
    const imageUrl = cols[9] ? cols[9] : null;

    if (type === "word_cloud") {
      questions.push({
        type,
        prompt,
        imageUrl,
        options: [],
        timeLimitSec,
        pointsMultiplier: 1,
      });
      continue;
    }

    const rawOptions =
      type === "true_false"
        ? [cols[2] || "Đúng / True", cols[3] || "Sai / False"]
        : [cols[2] ?? "", cols[3] ?? "", cols[4] ?? "", cols[5] ?? ""].filter(
            (opt) => opt.length > 0,
          );

    if (type === "type_answer") {
      if (rawOptions.length < 1) {
        throw new Error(`Row ${i + 1}: at least 1 accepted answer is required for type_answer`);
      }
      questions.push({
        type,
        prompt,
        imageUrl,
        options: rawOptions.map((text) => ({ text, isCorrect: true })),
        timeLimitSec,
        pointsMultiplier,
      });
      continue;
    }

    if (rawOptions.length < 2) {
      throw new Error(`Row ${i + 1}: at least 2 answer options are required`);
    }

    if (type === "poll") {
      questions.push({
        type,
        prompt,
        imageUrl,
        options: rawOptions.map((text) => ({ text, isCorrect: false })),
        timeLimitSec,
        pointsMultiplier: 1,
      });
      continue;
    }

    const correctTokens = (cols[6] || "A")
      .toUpperCase()
      .split(/[;|/\s]+/)
      .map((tok) => CORRECT_MAP[tok])
      .filter((idx) => idx !== undefined && idx >= 0 && idx < rawOptions.length);

    if (correctTokens.length === 0) {
      throw new Error(`Row ${i + 1}: invalid correct answer marker "${cols[6] ?? ""}"`);
    }

    const correctSet = new Set(correctTokens);

    questions.push({
      type,
      prompt,
      imageUrl,
      options: rawOptions.map((text, idx) => ({
        text,
        isCorrect: correctSet.has(idx),
      })),
      timeLimitSec,
      pointsMultiplier,
    });
  }

  return questions;
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatSessionResultsCsv(
  rows: Array<{ rank: number; nickname: string; score: number; correctCount: number }>,
): string {
  const header = ["Rank", "Nickname", "Score", "CorrectAnswers"].join(",");
  const body = rows.map((r) =>
    [
      escapeCsvCell(r.rank),
      escapeCsvCell(r.nickname),
      escapeCsvCell(r.score),
      escapeCsvCell(r.correctCount),
    ].join(","),
  );
  return `\uFEFF${[header, ...body].join("\r\n")}\r\n`;
}

export const SAMPLE_QUIZ_CSV = `\uFEFFprompt,type,option_a,option_b,option_c,option_d,correct,time_limit_sec,points_multiplier,image_url
"Cloudflare Durable Objects lưu trữ dữ liệu cục bộ bằng công nghệ nào?",multiple_choice,"SQLite nhúng","MongoDB","MySQL","Oracle DB",A,20,1,
"Người chơi tham gia Kaho cần tạo tài khoản trước khi nhập mã PIN.",true_false,"Đúng","Sai",,,B,15,1,
"Công cụ nào bảo vệ trang /admin bằng email công ty?",multiple_choice,"Cloudflare Tunnel","Cloudflare Access","Cloudflare R2","Cloudflare Stream",B,20,2,
`;
