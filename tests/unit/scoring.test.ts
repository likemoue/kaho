import { describe, expect, it } from "vitest";
import { calculateQuestionScore } from "../../packages/shared/src/index.js";

describe("calculateQuestionScore", () => {
  it("returns 0 and resets streak on wrong answer", () => {
    const res = calculateQuestionScore({
      isCorrect: false,
      elapsedMs: 1000,
      timeLimitSec: 20,
      pointsMultiplier: 2,
      previousStreak: 5,
    });
    expect(res).toEqual({
      pointsEarned: 0,
      basePoints: 0,
      streakBonus: 0,
      newStreak: 0,
    });
  });

  it("awards 1000 base points at 0ms elapsed and 500 at time limit", () => {
    const instant = calculateQuestionScore({
      isCorrect: true,
      elapsedMs: 0,
      timeLimitSec: 20,
      pointsMultiplier: 1,
      previousStreak: 0,
    });
    expect(instant.basePoints).toBe(1000);
    expect(instant.streakBonus).toBe(0);
    expect(instant.newStreak).toBe(1);

    const lastMoment = calculateQuestionScore({
      isCorrect: true,
      elapsedMs: 20_000,
      timeLimitSec: 20,
      pointsMultiplier: 1,
      previousStreak: 0,
    });
    expect(lastMoment.basePoints).toBe(500);
  });

  it("applies 2x multiplier and caps streak bonus at +500", () => {
    const res = calculateQuestionScore({
      isCorrect: true,
      elapsedMs: 0,
      timeLimitSec: 20,
      pointsMultiplier: 2,
      previousStreak: 7,
    });
    expect(res.basePoints).toBe(2000);
    expect(res.streakBonus).toBe(500);
    expect(res.pointsEarned).toBe(2500);
    expect(res.newStreak).toBe(8);
  });
});
