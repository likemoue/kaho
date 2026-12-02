import { describe, expect, it } from "vitest";
import {
  calculateMultiSelectScore,
  isTypeAnswerMatch,
  parseQuizCsv,
} from "../../packages/shared/src/index.js";

describe("Phase 7 scoring & CSV types", () => {
  it("calculates multi-select score proportionally and resets on any wrong option", () => {
    const full = calculateMultiSelectScore({
      selectedIndices: [0, 2],
      correctIndices: [0, 2],
      elapsedMs: 0,
      timeLimitSec: 20,
      pointsMultiplier: 1,
      previousStreak: 1,
    });
    expect(full.pointsEarned).toBe(1100);
    expect(full.newStreak).toBe(2);

    const partial = calculateMultiSelectScore({
      selectedIndices: [0],
      correctIndices: [0, 2],
      elapsedMs: 0,
      timeLimitSec: 20,
      pointsMultiplier: 1,
      previousStreak: 1,
    });
    expect(partial.pointsEarned).toBe(500);

    const wrong = calculateMultiSelectScore({
      selectedIndices: [0, 1],
      correctIndices: [0, 2],
      elapsedMs: 0,
      timeLimitSec: 20,
      pointsMultiplier: 1,
      previousStreak: 3,
    });
    expect(wrong.pointsEarned).toBe(0);
    expect(wrong.newStreak).toBe(0);
  });

  it("matches type_answer case-insensitively with normalized whitespace", () => {
    expect(isTypeAnswerMatch("  cloudflare   workers ", ["Cloudflare Workers", "CF"])).toBe(true);
    expect(isTypeAnswerMatch("AWS Lambda", ["Cloudflare Workers"])).toBe(false);
  });

  it("parses multi_select, type_answer, poll, and word_cloud from CSV", () => {
    const csv = `prompt,type,option_a,option_b,option_c,option_d,correct,time_limit_sec,points_multiplier,image_url
"Chon 2 dung",multi_select,"A","B","C","D","A;C",20,1,
"Thu do Viet Nam?",type_answer,"Ha Noi","Hà Nội",,,A,15,2,
"Chon ngay team building",poll,"Thu 6","Thu 7","Chu nhat",,A,20,1,
"1 tu ve cty?",word_cloud,,,,,,25,1,`;

    const parsed = parseQuizCsv(csv);
    expect(parsed).toHaveLength(4);
    expect(parsed[0].type).toBe("multi_select");
    expect(parsed[0].options.filter((o) => o.isCorrect)).toHaveLength(2);
    expect(parsed[1].type).toBe("type_answer");
    expect(parsed[1].options).toHaveLength(2);
    expect(parsed[2].type).toBe("poll");
    expect(parsed[2].options).toHaveLength(3);
    expect(parsed[3].type).toBe("word_cloud");
    expect(parsed[3].options).toHaveLength(0);
  });
});
