export type Locale = "vi" | "en";

export type QuestionType =
  | "multiple_choice"
  | "true_false"
  | "multi_select"
  | "type_answer"
  | "poll"
  | "word_cloud";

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

export interface RoomSettings {
  countdown321: boolean;
  autoPlaySec: number; // 0 = manual, > 0 = auto-advance seconds
  showQuestionOnPlayer: boolean;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  requireIdentity: boolean;
  singleDeviceLock: boolean;
}

export const DEFAULT_ROOM_SETTINGS: RoomSettings = {
  countdown321: true,
  autoPlaySec: 5,
  showQuestionOnPlayer: true,
  shuffleQuestions: false,
  shuffleOptions: true,
  requireIdentity: false,
  singleDeviceLock: false,
};

export interface QuizDTO {
  id: string;
  title: string;
  description?: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  visibility?: "shared" | "private";
  settings?: RoomSettings;
  questionCount?: number;
  questions?: QuestionDTO[];
}

export type RoomPhase =
  | "LOBBY"
  | "COUNTDOWN"
  | "QUESTION_ACTIVE"
  | "QUESTION_RESULT"
  | "LEADERBOARD"
  | "PODIUM_FINAL";

export interface PlayerPublicInfo {
  id: string;
  nickname: string;
  avatar?: string;
  score: number;
  streak: number;
  connected: boolean;
}

export interface LeaderboardEntry {
  playerId: string;
  nickname: string;
  avatar?: string;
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
  questionType?: QuestionType;
  correctIndices: number[];
  acceptedTexts?: string[];
  distribution: number[];
  wordCloud?: Array<{ word: string; count: number }>;
  fastestPlayer?: {
    nickname: string;
    avatar?: string;
    pointsEarned: number;
    elapsedMs: number;
  } | null;
  totalAnswers: number;
  top5: LeaderboardEntry[];
}
