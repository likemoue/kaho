import { DurableObject } from "cloudflare:workers";
import {
  calculateMultiSelectScore,
  calculateQuestionScore,
  DEFAULT_ROOM_SETTINGS,
  isTypeAnswerMatch,
  normalizeTextAnswer,
  type ClientMessage,
  type ErrorCode,
  type HostSyncPayload,
  type LeaderboardEntry,
  type PlayerPublicInfo,
  type PlayerSyncPayload,
  type PublicQuestion,
  type QuestionDTO,
  type QuestionResultSummary,
  type RoomPhase,
  type RoomSettings,
  type ServerMessage,
} from "@kaho/shared";

interface InitRoomInput {
  sessionId: string;
  pin: string;
  quizId: string;
  quizTitle: string;
  hostEmail: string;
  hostSecret: string;
  maxPlayers: number;
  settings?: RoomSettings;
  questions: QuestionDTO[];
}

interface WsAttachment {
  role: "host" | "player";
  playerId?: string;
  authenticated?: boolean;
}

type PlayerRow = Record<string, SqlStorageValue> & {
  id: string;
  token: string;
  nickname: string;
  nickname_lower: string;
  avatar: string;
  score: number;
  streak: number;
  correct_count: number;
  connected: number;
  joined_at: number;
};

type AnswerRow = Record<string, SqlStorageValue> & {
  question_index: number;
  player_id: string;
  choice_index: number;
  answer_payload: string;
  is_correct: number;
  points_earned: number;
  answered_at: number;
};

const AVATARS = ["🦊", "🐼", "🦁", "🐸", "🦄", "🐙", "🚀", "⚡", "🎯", "🌟", "🐝", "🐧"];

function randomAvatar(): string {
  const bytes = new Uint32Array(1);
  crypto.getRandomValues(bytes);
  return AVATARS[bytes[0] % AVATARS.length];
}

function cryptoShuffle<T>(items: T[]): T[] {
  const copy = [...items];
  const bytes = new Uint32Array(copy.length);
  crypto.getRandomValues(bytes);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export class QuizRoom extends DurableObject<Env> {
  private lastAnswerCountBroadcast = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS players (
          id TEXT PRIMARY KEY,
          token TEXT NOT NULL UNIQUE,
          nickname TEXT NOT NULL,
          nickname_lower TEXT NOT NULL UNIQUE,
          avatar TEXT NOT NULL DEFAULT '🦊',
          score INTEGER NOT NULL DEFAULT 0,
          streak INTEGER NOT NULL DEFAULT 0,
          correct_count INTEGER NOT NULL DEFAULT 0,
          connected INTEGER NOT NULL DEFAULT 1,
          joined_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS answers (
          question_index INTEGER NOT NULL,
          player_id TEXT NOT NULL,
          choice_index INTEGER NOT NULL,
          answer_payload TEXT NOT NULL DEFAULT '',
          is_correct INTEGER NOT NULL,
          points_earned INTEGER NOT NULL,
          answered_at INTEGER NOT NULL,
          PRIMARY KEY (question_index, player_id)
        );
      `);
      // Safe upgrades for pre-existing DO SQLite instances
      try {
        this.ctx.storage.sql.exec("ALTER TABLE players ADD COLUMN avatar TEXT NOT NULL DEFAULT '🦊'");
      } catch {
        // Column already exists
      }
      try {
        this.ctx.storage.sql.exec("ALTER TABLE players ADD COLUMN device_id TEXT");
      } catch {
        // Column already exists
      }
      try {
        this.ctx.storage.sql.exec("ALTER TABLE players ADD COLUMN identity TEXT");
      } catch {
        // Column already exists
      }
      try {
        this.ctx.storage.sql.exec("ALTER TABLE answers ADD COLUMN answer_payload TEXT NOT NULL DEFAULT ''");
      } catch {
        // Column already exists
      }
    });

    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('{"type":"PING"}', '{"type":"PONG"}'),
    );
  }

  private getMeta(key: string): string | null {
    const rows = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM room_meta WHERE key = ?", key)
      .toArray();
    return rows.length > 0 ? rows[0].value : null;
  }

  private setMeta(key: string, value: string): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO room_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  private getQuestions(): QuestionDTO[] {
    const raw = this.getMeta("questions_json");
    return raw ? (JSON.parse(raw) as QuestionDTO[]) : [];
  }

  private getSettings(): RoomSettings {
    const raw = this.getMeta("settings_json");
    if (!raw) return { ...DEFAULT_ROOM_SETTINGS };
    return { ...DEFAULT_ROOM_SETTINGS, ...(JSON.parse(raw) as Partial<RoomSettings>) };
  }

  private getPhase(): RoomPhase {
    return (this.getMeta("phase") as RoomPhase | null) ?? "LOBBY";
  }

  private getQuestionIndex(): number {
    return Number(this.getMeta("question_index") ?? -1);
  }

  private getMaxPlayers(): number {
    return Number(this.getMeta("max_players") ?? 350);
  }

  private isInitialized(): boolean {
    return this.getMeta("pin") !== null;
  }

  async initRoom(input: InitRoomInput): Promise<{ ok: boolean; reason?: string }> {
    const existingPin = this.getMeta("pin");
    const existingPhase = this.getPhase();
    if (existingPin && existingPhase !== "PODIUM_FINAL") {
      return { ok: false, reason: "PIN_IN_USE" };
    }

    this.ctx.storage.sql.exec("DELETE FROM answers");
    this.ctx.storage.sql.exec("DELETE FROM players");
    this.ctx.storage.sql.exec("DELETE FROM room_meta");
    await this.ctx.storage.deleteAlarm();

    this.setMeta("session_id", input.sessionId);
    this.setMeta("pin", input.pin);
    this.setMeta("quiz_id", input.quizId);
    this.setMeta("quiz_title", input.quizTitle);
    this.setMeta("host_email", input.hostEmail);
    this.setMeta("host_secret", input.hostSecret);
    this.setMeta("max_players", String(input.maxPlayers));
    this.setMeta("settings_json", JSON.stringify(input.settings ?? DEFAULT_ROOM_SETTINGS));
    this.setMeta("questions_json", JSON.stringify(input.questions));
    this.setMeta("phase", "LOBBY");
    this.setMeta("question_index", "-1");
    this.setMeta("countdown_until", "0");
    this.setMeta("next_step_at", "0");
    this.setMeta("question_started_at", "0");
    this.setMeta("question_ends_at", "0");
    this.setMeta("last_result_json", "");

    return { ok: true };
  }

  async getRoomInfo(): Promise<{
    exists: boolean;
    pin: string | null;
    quizTitle: string | null;
    phase: RoomPhase | null;
    playerCount: number;
    maxPlayers: number;
    requireIdentity: boolean;
    singleDeviceLock: boolean;
  }> {
    if (!this.isInitialized()) {
      return {
        exists: false,
        pin: null,
        quizTitle: null,
        phase: null,
        playerCount: 0,
        maxPlayers: 350,
        requireIdentity: false,
        singleDeviceLock: false,
      };
    }

    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM players")
      .one();
    const settings = this.getSettings();

    return {
      exists: true,
      pin: this.getMeta("pin"),
      quizTitle: this.getMeta("quiz_title"),
      phase: this.getPhase(),
      playerCount: Number(countRow.cnt),
      maxPlayers: this.getMaxPlayers(),
      requireIdentity: settings.requireIdentity,
      singleDeviceLock: settings.singleDeviceLock,
    };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    if (!this.isInitialized()) {
      return new Response("Room not found", { status: 404 });
    }

    const url = new URL(request.url);
    const role = url.searchParams.get("role") === "host" ? "host" : "player";
    const hostVerifiedByWorker =
      role === "host" && request.headers.get("x-kaho-host-verified") === "1";

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const attachment: WsAttachment = {
      role,
      authenticated: hostVerifiedByWorker,
    };
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment(attachment);

    if (hostVerifiedByWorker) {
      this.sendMessage(server, { type: "SYNC_HOST", state: this.buildHostSync() });
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;

    let msg: ClientMessage;
    try {
      msg = JSON.parse(message) as ClientMessage;
    } catch {
      this.sendError(ws, "BAD_REQUEST", "Invalid JSON message");
      return;
    }

    if (msg.type === "PING") {
      this.sendMessage(ws, { type: "PONG", serverTime: Date.now() });
      return;
    }

    const attachment = (ws.deserializeAttachment() as WsAttachment | null) ?? {
      role: "player",
    };

    if (attachment.role === "host") {
      await this.handleHostMessage(ws, attachment, msg);
    } else {
      await this.handlePlayerMessage(ws, attachment, msg);
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const attachment = ws.deserializeAttachment() as WsAttachment | null;
    if (attachment?.role === "player" && attachment.playerId) {
      this.ctx.storage.sql.exec(
        "UPDATE players SET connected = 0 WHERE id = ?",
        attachment.playerId,
      );
      const count = this.getPlayerCount();
      this.broadcastToHosts({
        type: "PLAYER_LEFT",
        playerId: attachment.playerId,
        playerCount: count,
      });
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }

  async alarm(): Promise<void> {
    const phase = this.getPhase();
    const qIndex = this.getQuestionIndex();
    const questions = this.getQuestions();
    const settings = this.getSettings();

    if (phase === "COUNTDOWN") {
      await this.activateQuestion(qIndex);
    } else if (phase === "QUESTION_ACTIVE") {
      await this.concludeCurrentQuestion();
    } else if (phase === "QUESTION_RESULT" && settings.autoPlaySec > 0) {
      if (qIndex + 1 >= questions.length) {
        await this.enterFinalPodium();
      } else {
        const nextAt = Date.now() + settings.autoPlaySec * 1000;
        this.setMeta("phase", "LEADERBOARD");
        this.setMeta("next_step_at", String(nextAt));
        await this.ctx.storage.setAlarm(nextAt);
        this.broadcastAllSync();
      }
    } else if (phase === "LEADERBOARD" && settings.autoPlaySec > 0) {
      this.setMeta("next_step_at", "0");
      if (qIndex + 1 >= questions.length) {
        await this.enterFinalPodium();
      } else {
        await this.startQuestion(qIndex + 1);
      }
    }
  }

  private async handleHostMessage(
    ws: WebSocket,
    attachment: WsAttachment,
    msg: ClientMessage,
  ): Promise<void> {
    if (msg.type === "HOST_AUTH") {
      const secret = this.getMeta("host_secret");
      if (secret && msg.hostSecret === secret) {
        attachment.authenticated = true;
        ws.serializeAttachment(attachment);
        this.sendMessage(ws, { type: "SYNC_HOST", state: this.buildHostSync() });
      } else {
        this.sendError(ws, "UNAUTHORIZED", "Invalid host secret");
      }
      return;
    }

    if (!attachment.authenticated) {
      this.sendError(ws, "UNAUTHORIZED", "Host authentication required");
      return;
    }

    switch (msg.type) {
      case "HOST_UPDATE_SETTINGS": {
        if (this.getPhase() !== "LOBBY") {
          this.sendError(ws, "INVALID_STATE");
          return;
        }
        const merged: RoomSettings = { ...this.getSettings(), ...msg.settings };
        merged.autoPlaySec = Math.max(0, Math.min(30, Number(merged.autoPlaySec || 0)));
        this.setMeta("settings_json", JSON.stringify(merged));
        this.broadcastAllSync();
        break;
      }
      case "HOST_START_GAME": {
        if (this.getPhase() !== "LOBBY") {
          this.sendError(ws, "INVALID_STATE");
          return;
        }
        const settings = this.getSettings();
        let questions = this.getQuestions();
        if (settings.shuffleQuestions && questions.length > 1) {
          questions = cryptoShuffle(questions);
        }
        if (settings.shuffleOptions) {
          questions = questions.map((q) =>
            q.type === "multiple_choice" || q.type === "multi_select" || q.type === "poll"
              ? { ...q, options: cryptoShuffle(q.options) }
              : q,
          );
        }
        this.setMeta("questions_json", JSON.stringify(questions));
        await this.startQuestion(0);
        break;
      }
      case "HOST_END_QUESTION": {
        if (this.getPhase() !== "QUESTION_ACTIVE") {
          this.sendError(ws, "INVALID_STATE");
          return;
        }
        await this.ctx.storage.deleteAlarm();
        await this.concludeCurrentQuestion();
        break;
      }
      case "HOST_NEXT_STEP": {
        const phase = this.getPhase();
        const qIndex = this.getQuestionIndex();
        const questions = this.getQuestions();
        const settings = this.getSettings();

        if (phase === "QUESTION_RESULT") {
          await this.ctx.storage.deleteAlarm();
          if (qIndex + 1 >= questions.length) {
            await this.enterFinalPodium();
          } else {
            this.setMeta("phase", "LEADERBOARD");
            if (settings.autoPlaySec > 0) {
              const nextAt = Date.now() + settings.autoPlaySec * 1000;
              this.setMeta("next_step_at", String(nextAt));
              await this.ctx.storage.setAlarm(nextAt);
            } else {
              this.setMeta("next_step_at", "0");
            }
            this.broadcastAllSync();
          }
        } else if (phase === "LEADERBOARD") {
          await this.ctx.storage.deleteAlarm();
          this.setMeta("next_step_at", "0");
          if (qIndex + 1 >= questions.length) {
            await this.enterFinalPodium();
          } else {
            await this.startQuestion(qIndex + 1);
          }
        } else {
          this.sendError(ws, "INVALID_STATE");
        }
        break;
      }
      case "HOST_KICK_PLAYER": {
        const targetId = msg.playerId;
        this.ctx.storage.sql.exec("DELETE FROM answers WHERE player_id = ?", targetId);
        this.ctx.storage.sql.exec("DELETE FROM players WHERE id = ?", targetId);

        for (const pWs of this.ctx.getWebSockets("player")) {
          const pAtt = pWs.deserializeAttachment() as WsAttachment | null;
          if (pAtt?.playerId === targetId) {
            this.sendMessage(pWs, { type: "KICKED", reason: "Removed by host" });
            pWs.close(1008, "Kicked by host");
          }
        }
        this.broadcastHostSync();
        break;
      }
      default:
        this.sendError(ws, "BAD_REQUEST");
    }
  }

  private async handlePlayerMessage(
    ws: WebSocket,
    attachment: WsAttachment,
    msg: ClientMessage,
  ): Promise<void> {
    if (msg.type === "PLAYER_RECONNECT") {
      const existing = this.findPlayerByToken(msg.playerToken);
      if (!existing) {
        this.sendError(ws, "ROOM_NOT_FOUND", "Player session expired");
        return;
      }
      this.ctx.storage.sql.exec("UPDATE players SET connected = 1 WHERE id = ?", existing.id);
      attachment.playerId = existing.id;
      ws.serializeAttachment(attachment);
      this.sendMessage(ws, {
        type: "SYNC_PLAYER",
        state: this.buildPlayerSync(existing.id, true),
      });
      return;
    }

    if (msg.type === "PLAYER_JOIN") {
      if (msg.playerToken) {
        const existing = this.findPlayerByToken(msg.playerToken);
        if (existing) {
          this.ctx.storage.sql.exec("UPDATE players SET connected = 1 WHERE id = ?", existing.id);
          attachment.playerId = existing.id;
          ws.serializeAttachment(attachment);
          this.sendMessage(ws, {
            type: "SYNC_PLAYER",
            state: this.buildPlayerSync(existing.id, true),
          });
          return;
        }
      }

      if (this.getPhase() !== "LOBBY") {
        this.sendError(ws, "GAME_ALREADY_STARTED");
        return;
      }

      const nickname = msg.nickname.trim();
      if (nickname.length < 2 || nickname.length > 24) {
        this.sendError(ws, "NICKNAME_INVALID");
        return;
      }

      const maxPlayers = this.getMaxPlayers();
      if (this.getPlayerCount() >= maxPlayers) {
        this.sendError(ws, "ROOM_FULL");
        return;
      }

      const nicknameLower = nickname.toLowerCase();
      const dup = this.ctx.storage.sql
        .exec<{ id: string }>("SELECT id FROM players WHERE nickname_lower = ?", nicknameLower)
        .toArray();
      if (dup.length > 0) {
        this.sendError(ws, "NICKNAME_TAKEN");
        return;
      }

      const settings = this.getSettings();
      const identity = (msg.identity ?? "").trim();
      if (settings.requireIdentity) {
        const validEmail =
          identity.includes("@") &&
          /@(ismart\.edu\.vn|ism\.io\.vn|gmail\.com)$/i.test(identity);
        const validStaffCode = !identity.includes("@") && identity.length >= 2;
        if (!validEmail && !validStaffCode) {
          this.sendError(ws, "IDENTITY_REQUIRED");
          return;
        }
      }

      const deviceId = (msg.deviceId ?? "").trim() || null;
      if (settings.singleDeviceLock && deviceId) {
        const dupDevice = this.ctx.storage.sql
          .exec<{ id: string }>("SELECT id FROM players WHERE device_id = ?", deviceId)
          .toArray();
        if (dupDevice.length > 0) {
          this.sendError(ws, "DEVICE_ALREADY_JOINED");
          return;
        }
      }

      const playerId = crypto.randomUUID();
      const playerToken = crypto.randomUUID();
      const avatar = randomAvatar();
      const now = Date.now();
      const displayLabel = identity ? `${nickname} (${identity})` : nickname;

      this.ctx.storage.sql.exec(
        `INSERT INTO players (id, token, nickname, nickname_lower, avatar, device_id, identity, score, streak, correct_count, connected, joined_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?)`,
        playerId,
        playerToken,
        displayLabel,
        nicknameLower,
        avatar,
        deviceId,
        identity || null,
        now,
      );

      attachment.playerId = playerId;
      ws.serializeAttachment(attachment);

      this.sendMessage(ws, {
        type: "SYNC_PLAYER",
        state: this.buildPlayerSync(playerId, true),
      });

      const playerCount = this.getPlayerCount();
      this.broadcastToHosts({
        type: "PLAYER_JOINED",
        player: { id: playerId, nickname: displayLabel, avatar, score: 0, streak: 0, connected: true },
        playerCount,
      });
      return;
    }

    if (msg.type === "PLAYER_ANSWER") {
      const playerId = attachment.playerId;
      if (!playerId) {
        this.sendError(ws, "UNAUTHORIZED");
        return;
      }

      if (this.getPhase() !== "QUESTION_ACTIVE") {
        this.sendError(ws, "INVALID_STATE");
        return;
      }

      const currentIdx = this.getQuestionIndex();
      if (msg.questionIndex !== currentIdx) {
        this.sendError(ws, "INVALID_STATE");
        return;
      }

      const now = Date.now();
      const startedAt = Number(this.getMeta("question_started_at") ?? 0);
      const endsAt = Number(this.getMeta("question_ends_at") ?? 0);
      if (now > endsAt) {
        this.sendError(ws, "TIME_UP");
        return;
      }

      const questions = this.getQuestions();
      const q = questions[currentIdx];
      if (!q) {
        this.sendError(ws, "BAD_REQUEST");
        return;
      }

      const existingAns = this.ctx.storage.sql
        .exec<{ player_id: string }>(
          "SELECT player_id FROM answers WHERE question_index = ? AND player_id = ?",
          currentIdx,
          playerId,
        )
        .toArray();
      if (existingAns.length > 0) {
        this.sendError(ws, "ALREADY_ANSWERED");
        return;
      }

      const playerRow = this.findPlayerById(playerId);
      if (!playerRow) {
        this.sendError(ws, "UNAUTHORIZED");
        return;
      }

      let storedChoiceIdx = -1;
      let answerPayload = "";
      let isCorrect = false;
      let pointsEarned = 0;
      let newStreak = playerRow.streak;
      let isNeutral = false;

      if (q.type === "word_cloud") {
        const text = (msg.textAnswer ?? "").trim().slice(0, 30);
        if (!text) {
          this.sendError(ws, "BAD_REQUEST");
          return;
        }
        isNeutral = true;
        answerPayload = JSON.stringify({ textAnswer: text });
      } else if (q.type === "type_answer") {
        const text = (msg.textAnswer ?? "").trim().slice(0, 100);
        if (!text) {
          this.sendError(ws, "BAD_REQUEST");
          return;
        }
        isCorrect = isTypeAnswerMatch(
          text,
          q.options.map((o) => o.text),
        );
        const res = calculateQuestionScore({
          isCorrect,
          elapsedMs: now - startedAt,
          timeLimitSec: q.timeLimitSec,
          pointsMultiplier: q.pointsMultiplier,
          previousStreak: playerRow.streak,
        });
        pointsEarned = res.pointsEarned;
        newStreak = res.newStreak;
        answerPayload = JSON.stringify({ textAnswer: text });
      } else if (q.type === "multi_select") {
        const selected = Array.from(new Set(msg.choiceIndices ?? [])).filter(
          (idx) => idx >= 0 && idx < q.options.length,
        );
        if (selected.length === 0) {
          this.sendError(ws, "BAD_REQUEST");
          return;
        }
        const correctIndices = q.options
          .map((o, idx) => (o.isCorrect ? idx : -1))
          .filter((idx) => idx >= 0);
        const res = calculateMultiSelectScore({
          selectedIndices: selected,
          correctIndices,
          elapsedMs: now - startedAt,
          timeLimitSec: q.timeLimitSec,
          pointsMultiplier: q.pointsMultiplier,
          previousStreak: playerRow.streak,
        });
        pointsEarned = res.pointsEarned;
        newStreak = res.newStreak;
        isCorrect = pointsEarned > 0;
        storedChoiceIdx = selected[0];
        answerPayload = JSON.stringify({ choiceIndices: selected });
      } else if (q.type === "poll") {
        const idx = msg.choiceIndex ?? -1;
        if (idx < 0 || idx >= q.options.length) {
          this.sendError(ws, "BAD_REQUEST");
          return;
        }
        isNeutral = true;
        storedChoiceIdx = idx;
        answerPayload = JSON.stringify({ choiceIndex: idx });
      } else {
        const idx = msg.choiceIndex ?? -1;
        if (idx < 0 || idx >= q.options.length) {
          this.sendError(ws, "BAD_REQUEST");
          return;
        }
        storedChoiceIdx = idx;
        isCorrect = Boolean(q.options[idx]?.isCorrect);
        const res = calculateQuestionScore({
          isCorrect,
          elapsedMs: now - startedAt,
          timeLimitSec: q.timeLimitSec,
          pointsMultiplier: q.pointsMultiplier,
          previousStreak: playerRow.streak,
        });
        pointsEarned = res.pointsEarned;
        newStreak = res.newStreak;
        answerPayload = JSON.stringify({ choiceIndex: idx });
      }

      this.ctx.storage.sql.exec(
        `INSERT INTO answers (question_index, player_id, choice_index, answer_payload, is_correct, points_earned, answered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        currentIdx,
        playerId,
        storedChoiceIdx,
        answerPayload,
        isCorrect ? 1 : 0,
        pointsEarned,
        now,
      );

      if (!isNeutral) {
        this.ctx.storage.sql.exec(
          `UPDATE players
           SET score = score + ?, streak = ?, correct_count = correct_count + ?
           WHERE id = ?`,
          pointsEarned,
          newStreak,
          isCorrect ? 1 : 0,
          playerId,
        );
      }

      this.sendMessage(ws, {
        type: "ANSWER_ACK",
        questionIndex: currentIdx,
        choiceIndex: storedChoiceIdx,
      });

      const answerCount = this.getAnswerCount(currentIdx);
      const playerCount = this.getPlayerCount();
      const connectedCount = this.getConnectedPlayerCount();

      if (connectedCount > 0 && answerCount >= connectedCount) {
        await this.ctx.storage.deleteAlarm();
        await this.concludeCurrentQuestion();
        return;
      }

      if (now - this.lastAnswerCountBroadcast >= 250) {
        this.lastAnswerCountBroadcast = now;
        this.broadcastToHosts({
          type: "ANSWER_COUNT",
          questionIndex: currentIdx,
          answerCount,
          playerCount,
        });
      }
      return;
    }

    this.sendError(ws, "BAD_REQUEST");
  }

  private async startQuestion(index: number): Promise<void> {
    const questions = this.getQuestions();
    if (!questions[index]) {
      await this.enterFinalPodium();
      return;
    }

    const settings = this.getSettings();
    if (settings.countdown321) {
      const countdownUntil = Date.now() + 3000;
      this.setMeta("phase", "COUNTDOWN");
      this.setMeta("question_index", String(index));
      this.setMeta("countdown_until", String(countdownUntil));
      this.setMeta("last_result_json", "");
      await this.ctx.storage.setAlarm(countdownUntil);
      this.broadcastAllSync();
      return;
    }

    await this.activateQuestion(index);
  }

  private async activateQuestion(index: number): Promise<void> {
    const questions = this.getQuestions();
    const q = questions[index];
    if (!q) {
      await this.enterFinalPodium();
      return;
    }

    const now = Date.now();
    const endsAt = now + q.timeLimitSec * 1000;

    this.setMeta("phase", "QUESTION_ACTIVE");
    this.setMeta("question_index", String(index));
    this.setMeta("countdown_until", "0");
    this.setMeta("next_step_at", "0");
    this.setMeta("question_started_at", String(now));
    this.setMeta("question_ends_at", String(endsAt));
    this.setMeta("last_result_json", "");
    this.lastAnswerCountBroadcast = 0;

    await this.ctx.storage.setAlarm(endsAt);
    this.broadcastAllSync();
  }

  private async concludeCurrentQuestion(): Promise<void> {
    const index = this.getQuestionIndex();
    const questions = this.getQuestions();
    const q = questions[index];
    if (!q) return;

    const isNeutralType = q.type === "poll" || q.type === "word_cloud";
    if (!isNeutralType) {
      this.ctx.storage.sql.exec(
        `UPDATE players SET streak = 0
         WHERE id NOT IN (SELECT player_id FROM answers WHERE question_index = ?)`,
        index,
      );
    }

    const ansRows = this.ctx.storage.sql
      .exec<AnswerRow>("SELECT * FROM answers WHERE question_index = ?", index)
      .toArray();

    const distribution = new Array<number>(q.options.length).fill(0);
    const wordCounts = new Map<string, { display: string; count: number }>();

    for (const row of ansRows) {
      const payload = row.answer_payload
        ? (JSON.parse(row.answer_payload) as {
            choiceIndex?: number;
            choiceIndices?: number[];
            textAnswer?: string;
          })
        : { choiceIndex: row.choice_index };

      if (q.type === "word_cloud" && payload.textAnswer) {
        const norm = normalizeTextAnswer(payload.textAnswer);
        const existing = wordCounts.get(norm);
        if (existing) {
          existing.count += 1;
        } else {
          wordCounts.set(norm, { display: payload.textAnswer.trim(), count: 1 });
        }
      } else if (q.type === "multi_select" && Array.isArray(payload.choiceIndices)) {
        for (const cIdx of payload.choiceIndices) {
          if (cIdx >= 0 && cIdx < distribution.length) distribution[cIdx] += 1;
        }
      } else if (typeof payload.choiceIndex === "number" && payload.choiceIndex >= 0 && payload.choiceIndex < distribution.length) {
        distribution[payload.choiceIndex] += 1;
      }
    }

    const correctIndices =
      q.type === "poll" || q.type === "word_cloud" || q.type === "type_answer"
        ? []
        : q.options.map((opt, idx) => (opt.isCorrect ? idx : -1)).filter((idx) => idx >= 0);

    const acceptedTexts =
      q.type === "type_answer" ? q.options.map((o) => o.text) : undefined;

    const wordCloud =
      q.type === "word_cloud"
        ? [...wordCounts.values()]
            .sort((a, b) => b.count - a.count)
            .slice(0, 40)
            .map((w) => ({ word: w.display, count: w.count }))
        : undefined;

    const questionStartedAt = Number(this.getMeta("question_started_at") ?? 0);
    const fastestRows = isNeutralType
      ? []
      : this.ctx.storage.sql
          .exec<{
            nickname: string;
            avatar: string;
            points_earned: number;
            answered_at: number;
          }>(
            `SELECT p.nickname, p.avatar, a.points_earned, a.answered_at
             FROM answers a
             JOIN players p ON p.id = a.player_id
             WHERE a.question_index = ? AND a.is_correct = 1
             ORDER BY a.points_earned DESC, a.answered_at ASC
             LIMIT 1`,
            index,
          )
          .toArray();
    const fastestRow = fastestRows[0];
    const fastestPlayer = fastestRow
      ? {
          nickname: fastestRow.nickname,
          avatar: fastestRow.avatar || "🦊",
          pointsEarned: fastestRow.points_earned,
          elapsedMs:
            questionStartedAt > 0
              ? Math.max(0, fastestRow.answered_at - questionStartedAt)
              : 0,
        }
      : null;

    const top5 = this.getLeaderboard(5);
    const summary: QuestionResultSummary = {
      questionIndex: index,
      questionType: q.type,
      correctIndices,
      acceptedTexts,
      distribution,
      wordCloud,
      totalAnswers: ansRows.length,
      fastestPlayer,
      top5,
    };

    this.setMeta("phase", "QUESTION_RESULT");
    this.setMeta("last_result_json", JSON.stringify(summary));

    const settings = this.getSettings();
    if (settings.autoPlaySec > 0) {
      const nextAt = Date.now() + settings.autoPlaySec * 1000;
      this.setMeta("next_step_at", String(nextAt));
      await this.ctx.storage.setAlarm(nextAt);
    } else {
      this.setMeta("next_step_at", "0");
    }

    this.broadcastAllSync();
  }

  private async enterFinalPodium(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    this.setMeta("next_step_at", "0");
    this.setMeta("phase", "PODIUM_FINAL");
    await this.persistResultsToD1();
    this.broadcastAllSync();
  }

  private formatAnswerTextForReport(q: QuestionDTO | undefined, row: AnswerRow): string {
    if (!q) return String(row.choice_index);
    const payload = row.answer_payload
      ? (JSON.parse(row.answer_payload) as {
          choiceIndex?: number;
          choiceIndices?: number[];
          textAnswer?: string;
        })
      : { choiceIndex: row.choice_index };

    if (payload.textAnswer) return payload.textAnswer;
    if (Array.isArray(payload.choiceIndices)) {
      return payload.choiceIndices.map((idx) => q.options[idx]?.text ?? String(idx)).join("; ");
    }
    const idx = payload.choiceIndex ?? row.choice_index;
    return q.options[idx]?.text ?? String(idx);
  }

  private async persistResultsToD1(): Promise<void> {
    const sessionId = this.getMeta("session_id");
    if (!sessionId || !this.env.DB) return;

    const allPlayers = this.ctx.storage.sql
      .exec<PlayerRow>("SELECT * FROM players ORDER BY score DESC, joined_at ASC")
      .toArray();
    const allAnswers = this.ctx.storage.sql
      .exec<AnswerRow>("SELECT * FROM answers ORDER BY question_index ASC")
      .toArray();
    const questions = this.getQuestions();

    const now = Date.now();
    try {
      const statements: D1PreparedStatement[] = [
        this.env.DB.prepare(
          `UPDATE game_sessions SET status = 'finished', player_count = ?, ended_at = ? WHERE id = ?`,
        ).bind(allPlayers.length, now, sessionId),
        ...allPlayers.map((p, idx) =>
          this.env.DB.prepare(
            `INSERT INTO session_results (session_id, player_id, nickname, score, rank, correct_count)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(session_id, player_id) DO UPDATE SET
               score = excluded.score,
               rank = excluded.rank,
               correct_count = excluded.correct_count`,
          ).bind(sessionId, p.id, p.nickname, p.score, idx + 1, p.correct_count),
        ),
        ...allAnswers.map((a) => {
          const q = questions[a.question_index];
          const answerText = this.formatAnswerTextForReport(q, a);
          return this.env.DB.prepare(
            `INSERT INTO session_answers (session_id, player_id, question_index, prompt, answer_text, is_correct, points_earned)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(session_id, player_id, question_index) DO UPDATE SET
               answer_text = excluded.answer_text,
               is_correct = excluded.is_correct,
               points_earned = excluded.points_earned`,
          ).bind(
            sessionId,
            a.player_id,
            a.question_index,
            q?.prompt ?? `Question ${a.question_index + 1}`,
            answerText,
            a.is_correct,
            a.points_earned,
          );
        }),
      ];

      const CHUNK_SIZE = 100;
      for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
        await this.env.DB.batch(statements.slice(i, i + CHUNK_SIZE));
      }
    } catch (err) {
      console.error(
        JSON.stringify({
          message: "persist_results_d1_failed",
          sessionId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  private getPlayerCount(): number {
    return Number(
      this.ctx.storage.sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM players").one().cnt,
    );
  }

  private getConnectedPlayerCount(): number {
    return Number(
      this.ctx.storage.sql
        .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM players WHERE connected = 1")
        .one().cnt,
    );
  }

  private getAnswerCount(questionIndex: number): number {
    return Number(
      this.ctx.storage.sql
        .exec<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM answers WHERE question_index = ?",
          questionIndex,
        )
        .one().cnt,
    );
  }

  private findPlayerById(id: string): PlayerRow | null {
    const rows = this.ctx.storage.sql
      .exec<PlayerRow>("SELECT * FROM players WHERE id = ?", id)
      .toArray();
    return rows[0] ?? null;
  }

  private findPlayerByToken(token: string): PlayerRow | null {
    const rows = this.ctx.storage.sql
      .exec<PlayerRow>("SELECT * FROM players WHERE token = ?", token)
      .toArray();
    return rows[0] ?? null;
  }

  private getLeaderboard(limit: number): LeaderboardEntry[] {
    const rows = this.ctx.storage.sql
      .exec<PlayerRow>(
        "SELECT id, nickname, avatar, score, streak FROM players ORDER BY score DESC, joined_at ASC LIMIT ?",
        limit,
      )
      .toArray();

    return rows.map((r, idx) => ({
      playerId: r.id,
      nickname: r.nickname,
      avatar: r.avatar,
      score: r.score,
      streak: r.streak,
      rank: idx + 1,
    }));
  }

  private getPlayerRank(playerId: string): number | null {
    const rows = this.ctx.storage.sql
      .exec<{ id: string }>("SELECT id FROM players ORDER BY score DESC, joined_at ASC")
      .toArray();
    const idx = rows.findIndex((r) => r.id === playerId);
    return idx >= 0 ? idx + 1 : null;
  }

  private buildPublicQuestion(): PublicQuestion | null {
    const idx = this.getQuestionIndex();
    const questions = this.getQuestions();
    const q = questions[idx];
    if (!q) return null;

    return {
      index: idx,
      total: questions.length,
      type: q.type,
      prompt: q.prompt,
      imageUrl: q.imageUrl,
      options: q.type === "type_answer" || q.type === "word_cloud" ? [] : q.options.map((o) => o.text),
      timeLimitSec: q.timeLimitSec,
      pointsMultiplier: q.pointsMultiplier,
      startedAt: Number(this.getMeta("question_started_at") ?? 0),
      endsAt: Number(this.getMeta("question_ends_at") ?? 0),
    };
  }

  private buildHostSync(): HostSyncPayload {
    const phase = this.getPhase();
    const idx = this.getQuestionIndex();
    const players = this.ctx.storage.sql
      .exec<PlayerRow>("SELECT * FROM players ORDER BY joined_at DESC LIMIT 350")
      .toArray()
      .map<PlayerPublicInfo>((p) => ({
        id: p.id,
        nickname: p.nickname,
        avatar: p.avatar,
        score: p.score,
        streak: p.streak,
        connected: p.connected === 1,
      }));

    const lastResultRaw = this.getMeta("last_result_json");
    const lastResult = lastResultRaw
      ? (JSON.parse(lastResultRaw) as QuestionResultSummary)
      : null;

    return {
      role: "host",
      sessionId: this.getMeta("session_id") ?? "",
      pin: this.getMeta("pin") ?? "",
      quizTitle: this.getMeta("quiz_title") ?? "",
      phase,
      settings: this.getSettings(),
      countdownUntil: Number(this.getMeta("countdown_until") ?? 0),
      nextStepAt: Number(this.getMeta("next_step_at") ?? 0),
      maxPlayers: this.getMaxPlayers(),
      playerCount: players.length,
      players,
      currentQuestion: idx >= 0 ? this.buildPublicQuestion() : null,
      answerCount: idx >= 0 ? this.getAnswerCount(idx) : 0,
      lastResult,
      leaderboard: this.getLeaderboard(phase === "PODIUM_FINAL" ? 10 : 5),
      serverTime: Date.now(),
    };
  }

  private buildPlayerSync(playerId: string, includeToken = false): PlayerSyncPayload {
    const phase = this.getPhase();
    const idx = this.getQuestionIndex();
    const settings = this.getSettings();
    const player = this.findPlayerById(playerId);

    const ansRows =
      idx >= 0
        ? this.ctx.storage.sql
            .exec<AnswerRow>(
              "SELECT * FROM answers WHERE question_index = ? AND player_id = ?",
              idx,
              playerId,
            )
            .toArray()
        : [];
    const ans = ansRows[0] ?? null;

    const lastResultRaw = this.getMeta("last_result_json");
    const lastResult = lastResultRaw
      ? (JSON.parse(lastResultRaw) as QuestionResultSummary)
      : null;

    let chosenIndices: number[] | undefined;
    let submittedText: string | null = null;
    if (ans?.answer_payload) {
      const parsed = JSON.parse(ans.answer_payload) as {
        choiceIndices?: number[];
        textAnswer?: string;
      };
      chosenIndices = parsed.choiceIndices;
      submittedText = parsed.textAnswer ?? null;
    }

    const isNeutral =
      lastResult?.questionType === "poll" || lastResult?.questionType === "word_cloud";

    const lastQuestionOutcome =
      (phase === "QUESTION_RESULT" || phase === "LEADERBOARD") && lastResult
        ? {
            questionIndex: lastResult.questionIndex,
            isCorrect: ans?.is_correct === 1,
            isNeutral,
            pointsEarned: ans?.points_earned ?? 0,
            correctIndices: lastResult.correctIndices,
            acceptedTexts: lastResult.acceptedTexts,
            chosenIndex: ans ? ans.choice_index : null,
            chosenIndices,
            submittedText,
          }
        : null;

    const activeQ = phase === "QUESTION_ACTIVE" ? this.buildPublicQuestion() : null;
    const sanitizedQuestion =
      activeQ && !settings.showQuestionOnPlayer
        ? { ...activeQ, prompt: "", imageUrl: null }
        : activeQ;

    return {
      role: "player",
      pin: this.getMeta("pin") ?? "",
      quizTitle: this.getMeta("quiz_title") ?? "",
      phase,
      settings,
      countdownUntil: Number(this.getMeta("countdown_until") ?? 0),
      nextStepAt: Number(this.getMeta("next_step_at") ?? 0),
      playerId: player?.id ?? null,
      playerToken: includeToken ? player?.token : undefined,
      nickname: player?.nickname ?? null,
      score: player?.score ?? 0,
      streak: player?.streak ?? 0,
      rank: player ? this.getPlayerRank(player.id) : null,
      playerCount: this.getPlayerCount(),
      currentQuestion: sanitizedQuestion,
      hasAnsweredCurrent: Boolean(ans),
      lastQuestionOutcome,
      top5:
        phase === "LEADERBOARD" || phase === "PODIUM_FINAL" ? this.getLeaderboard(5) : [],
      serverTime: Date.now(),
    };
  }

  private broadcastHostSync(): void {
    this.broadcastToHosts({ type: "SYNC_HOST", state: this.buildHostSync() });
  }

  private broadcastToHosts(msg: ServerMessage): void {
    const encoded = JSON.stringify(msg);
    for (const hostWs of this.ctx.getWebSockets("host")) {
      const att = hostWs.deserializeAttachment() as WsAttachment | null;
      if (att?.authenticated) {
        try {
          hostWs.send(encoded);
        } catch {
          // Ignore broken sockets
        }
      }
    }
  }

  private broadcastAllSync(): void {
    this.broadcastHostSync();
    for (const pWs of this.ctx.getWebSockets("player")) {
      const att = pWs.deserializeAttachment() as WsAttachment | null;
      if (att?.playerId) {
        this.sendMessage(pWs, {
          type: "SYNC_PLAYER",
          state: this.buildPlayerSync(att.playerId, false),
        });
      }
    }
  }

  private sendMessage(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Ignore closed socket
    }
  }

  private sendError(ws: WebSocket, code: ErrorCode, message?: string): void {
    this.sendMessage(ws, { type: "ERROR", code, message });
  }
}
