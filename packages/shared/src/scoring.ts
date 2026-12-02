export interface ScoreCalculationInput {
  isCorrect: boolean;
  elapsedMs: number;
  timeLimitSec: number;
  pointsMultiplier: 1 | 2;
  previousStreak: number;
}

export interface ScoreCalculationResult {
  pointsEarned: number;
  basePoints: number;
  streakBonus: number;
  newStreak: number;
}

/**
 * Compute Kahoot-style speed score + streak bonus on the server.
 * Correct immediately => 1000 * multiplier; correct at final millisecond => 500 * multiplier.
 * Consecutive correct answers add +100 per streak step (capped at +500).
 */
export function calculateQuestionScore(input: ScoreCalculationInput): ScoreCalculationResult {
  if (!input.isCorrect) {
    return {
      pointsEarned: 0,
      basePoints: 0,
      streakBonus: 0,
      newStreak: 0,
    };
  }

  const totalMs = Math.max(1000, input.timeLimitSec * 1000);
  const clampedElapsed = Math.max(0, Math.min(input.elapsedMs, totalMs));
  const speedRatio = 1 - clampedElapsed / (2 * totalMs);
  const basePoints = Math.round(1000 * input.pointsMultiplier * speedRatio);

  const newStreak = input.previousStreak + 1;
  const streakBonus = newStreak >= 2 ? Math.min((newStreak - 1) * 100, 500) : 0;

  return {
    pointsEarned: basePoints + streakBonus,
    basePoints,
    streakBonus,
    newStreak,
  };
}

export function normalizeTextAnswer(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isTypeAnswerMatch(rawInput: string, acceptedAnswers: string[]): boolean {
  const normalized = normalizeTextAnswer(rawInput);
  if (!normalized) return false;
  return acceptedAnswers.some((ans) => normalizeTextAnswer(ans) === normalized);
}

export function calculateMultiSelectScore(input: {
  selectedIndices: number[];
  correctIndices: number[];
  elapsedMs: number;
  timeLimitSec: number;
  pointsMultiplier: 1 | 2;
  previousStreak: number;
}): ScoreCalculationResult {
  const uniqueSelected = Array.from(new Set(input.selectedIndices));
  const correctSet = new Set(input.correctIndices);
  if (uniqueSelected.length === 0 || correctSet.size === 0) {
    return { pointsEarned: 0, basePoints: 0, streakBonus: 0, newStreak: 0 };
  }

  const hasAnyWrong = uniqueSelected.some((idx) => !correctSet.has(idx));
  if (hasAnyWrong) {
    return { pointsEarned: 0, basePoints: 0, streakBonus: 0, newStreak: 0 };
  }

  const ratio = uniqueSelected.length / correctSet.size;
  const full = calculateQuestionScore({
    isCorrect: true,
    elapsedMs: input.elapsedMs,
    timeLimitSec: input.timeLimitSec,
    pointsMultiplier: input.pointsMultiplier,
    previousStreak: input.previousStreak,
  });

  const basePoints = Math.round(full.basePoints * ratio);
  const fullMatch = uniqueSelected.length === correctSet.size;
  const streakBonus = fullMatch ? full.streakBonus : 0;
  return {
    pointsEarned: basePoints + streakBonus,
    basePoints,
    streakBonus,
    newStreak: fullMatch ? full.newStreak : input.previousStreak,
  };
}
