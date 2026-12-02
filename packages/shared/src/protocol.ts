import type {
  LeaderboardEntry,
  PlayerPublicInfo,
  PublicQuestion,
  QuestionResultSummary,
  RoomPhase,
  RoomSettings,
} from "./types.js";

export type ClientMessage =
  | { type: "PING" }
  | { type: "HOST_AUTH"; hostSecret: string }
  | { type: "HOST_UPDATE_SETTINGS"; settings: Partial<RoomSettings> }
  | { type: "HOST_START_GAME" }
  | { type: "HOST_NEXT_STEP" }
  | { type: "HOST_END_QUESTION" }
  | { type: "HOST_KICK_PLAYER"; playerId: string }
  | { type: "PLAYER_JOIN"; nickname: string; playerToken?: string; deviceId?: string; identity?: string }
  | { type: "PLAYER_RECONNECT"; playerToken: string }
  | {
      type: "PLAYER_ANSWER";
      questionIndex: number;
      choiceIndex?: number;
      choiceIndices?: number[];
      textAnswer?: string;
    };

export interface HostSyncPayload {
  role: "host";
  sessionId: string;
  pin: string;
  quizTitle: string;
  phase: RoomPhase;
  settings: RoomSettings;
  countdownUntil: number;
  nextStepAt: number;
  maxPlayers: number;
  playerCount: number;
  players: PlayerPublicInfo[];
  currentQuestion: PublicQuestion | null;
  answerCount: number;
  lastResult: QuestionResultSummary | null;
  leaderboard: LeaderboardEntry[];
  serverTime: number;
}

export interface PlayerSyncPayload {
  role: "player";
  pin: string;
  quizTitle: string;
  phase: RoomPhase;
  settings: RoomSettings;
  countdownUntil: number;
  nextStepAt: number;
  playerId: string | null;
  playerToken?: string;
  nickname: string | null;
  score: number;
  streak: number;
  rank: number | null;
  playerCount: number;
  currentQuestion: PublicQuestion | null;
  hasAnsweredCurrent: boolean;
  lastQuestionOutcome: {
    questionIndex: number;
    isCorrect: boolean;
    isNeutral?: boolean;
    pointsEarned: number;
    correctIndices: number[];
    acceptedTexts?: string[];
    chosenIndex: number | null;
    chosenIndices?: number[];
    submittedText?: string | null;
  } | null;
  top5: LeaderboardEntry[];
  serverTime: number;
}

export type ServerMessage =
  | { type: "PONG"; serverTime: number }
  | { type: "SYNC_HOST"; state: HostSyncPayload }
  | { type: "SYNC_PLAYER"; state: PlayerSyncPayload }
  | { type: "PLAYER_JOINED"; player: PlayerPublicInfo; playerCount: number }
  | { type: "PLAYER_LEFT"; playerId: string; playerCount: number }
  | { type: "ANSWER_COUNT"; questionIndex: number; answerCount: number; playerCount: number }
  | { type: "ANSWER_ACK"; questionIndex: number; choiceIndex: number }
  | { type: "KICKED"; reason: string }
  | { type: "ERROR"; code: ErrorCode; message?: string };

export type ErrorCode =
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "GAME_ALREADY_STARTED"
  | "NICKNAME_INVALID"
  | "NICKNAME_TAKEN"
  | "IDENTITY_REQUIRED"
  | "DEVICE_ALREADY_JOINED"
  | "UNAUTHORIZED"
  | "INVALID_STATE"
  | "ALREADY_ANSWERED"
  | "TIME_UP"
  | "BAD_REQUEST";
