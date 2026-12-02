export type Locale = "vi" | "en";

export type QuestionType = "multiple_choice" | "true_false";

export interface QuestionOption {
  text: string;
  isCorrect: boolean;
}

export interface QuestionDTO {
  id: string;
  quizId: string;
  orderIndex: number;
  type: QuestionType;
  prompt: string;
  imageUrl?: string | null;
  options: QuestionOption[];
  timeLimitSec: number;
  pointsMultiplier: 1 | 2;
}

export interface QuizDTO {
  id: string;
  title: string;
  description?: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  questionCount?: number;
  questions?: QuestionDTO[];
}

export type RoomPhase =
  | "LOBBY"
  | "QUESTION_ACTIVE"
  | "QUESTION_RESULT"
  | "LEADERBOARD"
  | "PODIUM_FINAL";

export interface PlayerPublicInfo {
  id: string;
  nickname: string;
  score: number;
  streak: number;
  connected: boolean;
}

export interface LeaderboardEntry {
  playerId: string;
  nickname: string;
  score: number;
  streak: number;
  rank: number;
}

export interface PublicQuestion {
  index: number;
  total: number;
  type: QuestionType;
  prompt: string;
  imageUrl?: string | null;
  options: string[];
  timeLimitSec: number;
  pointsMultiplier: 1 | 2;
  startedAt: number;
  endsAt: number;
}

export interface QuestionResultSummary {
  questionIndex: number;
  correctIndices: number[];
  distribution: number[];
  totalAnswers: number;
  top5: LeaderboardEntry[];
}
