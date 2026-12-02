import { describe, expect, it } from "vitest";
import {
  SAMPLE_QUIZ_CSV,
  formatSessionResultsCsv,
  parseQuizCsv,
} from "../../packages/shared/src/index.js";

describe("CSV import & export helpers", () => {
  it("parses Vietnamese UTF-8 quiz CSV including true/false and multipliers", () => {
    const questions = parseQuizCsv(SAMPLE_QUIZ_CSV);
    expect(questions).toHaveLength(3);

    expect(questions[0].prompt).toContain("Cloudflare Durable Objects");
    expect(questions[0].type).toBe("multiple_choice");
    expect(questions[0].options).toHaveLength(4);
    expect(questions[0].options[0]).toEqual({ text: "SQLite nhúng", isCorrect: true });

    expect(questions[1].type).toBe("true_false");
    expect(questions[1].options).toEqual([
      { text: "Đúng", isCorrect: false },
      { text: "Sai", isCorrect: true },
    ]);

    expect(questions[2].pointsMultiplier).toBe(2);
    expect(questions[2].options[1].isCorrect).toBe(true);
  });

  it("formats session results CSV with UTF-8 BOM and proper escaping", () => {
    const csv = formatSessionResultsCsv([
      { rank: 1, nickname: 'Minh "IT", HCM', score: 2950, correctCount: 3 },
      { rank: 2, nickname: "Lan Anh", score: 2400, correctCount: 2 },
    ]);
    expect(csv.startsWith("\uFEFFRank,Nickname,Score,CorrectAnswers")).toBe(true);
    expect(csv).toContain('1,"Minh ""IT"", HCM",2950,3');
  });
});
