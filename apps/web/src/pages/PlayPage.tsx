import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Flame, Loader2, Trophy, WifiOff, XCircle } from "lucide-react";
import type { ErrorCode, PlayerSyncPayload, ServerMessage } from "@kaho/shared";
import { useI18n } from "../i18n/I18nContext";
import { useRoomSocket } from "../lib/wsClient";
import { OPTION_THEMES } from "../lib/answerShapes";
import { LanguageSwitcher } from "../components/LanguageSwitcher";

export function PlayPage() {
  const { pin = "" } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { t, tf } = useI18n();

  const stateNickname = (location.state as { nickname?: string } | null)?.nickname;
  const savedNickname = stateNickname || sessionStorage.getItem(`kaho_nickname_${pin}`) || "";
  const tokenKey = `kaho_player_token_${pin}`;
  const savedToken = sessionStorage.getItem(tokenKey) || "";

  const [playerState, setPlayerState] = useState<PlayerSyncPayload | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const canConnect = Boolean(savedToken || savedNickname);

  const { connected, reconnecting, send } = useRoomSocket({
    wsPath: `/api/rooms/${pin}/ws`,
    enabled: canConnect && !fatalError,
    onOpen: (emit) => {
      const existingToken = sessionStorage.getItem(tokenKey);
      if (existingToken) {
        emit({ type: "PLAYER_RECONNECT", playerToken: existingToken });
      } else if (savedNickname) {
        emit({ type: "PLAYER_JOIN", nickname: savedNickname });
      }
    },
    onMessage: (msg: ServerMessage) => {
      if (msg.type === "SYNC_PLAYER") {
        if (msg.state.playerToken) {
          sessionStorage.setItem(tokenKey, msg.state.playerToken);
        }
        setPlayerState(msg.state);
        if (msg.state.phase === "QUESTION_ACTIVE" && !msg.state.hasAnsweredCurrent) {
          setSelectedChoice(null);
        }
      } else if (msg.type === "ANSWER_ACK") {
        setSelectedChoice(msg.choiceIndex);
        setPlayerState((prev) => (prev ? { ...prev, hasAnsweredCurrent: true } : prev));
      } else if (msg.type === "KICKED") {
        sessionStorage.removeItem(tokenKey);
        setFatalError(t.play.kickedMessage);
      } else if (msg.type === "ERROR") {
        const localized = t.errors[msg.code as ErrorCode] || msg.message || t.errors.BAD_REQUEST;
        if (
          msg.code === "ROOM_NOT_FOUND" ||
          msg.code === "ROOM_FULL" ||
          msg.code === "GAME_ALREADY_STARTED" ||
          msg.code === "NICKNAME_TAKEN" ||
          msg.code === "NICKNAME_INVALID"
        ) {
          sessionStorage.removeItem(tokenKey);
          setFatalError(localized);
        }
      }
    },
  });

  useEffect(() => {
    if (!canConnect) {
      navigate(`/play?pin=${pin}`, { replace: true });
    }
  }, [canConnect, pin, navigate]);

  useEffect(() => {
    const q = playerState?.currentQuestion;
    if (!q || playerState?.phase !== "QUESTION_ACTIVE") return;

    const offset = Date.now() - (playerState.serverTime || Date.now());
    const tick = () => {
      const nowServer = Date.now() - offset;
      setSecondsLeft(Math.max(0, Math.ceil((q.endsAt - nowServer) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [playerState?.currentQuestion?.index, playerState?.phase]);

  if (fatalError) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-4 text-center text-white">
        <div className="max-w-sm rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6">
          <XCircle className="mx-auto h-12 w-12 text-rose-400" />
          <p className="mt-3 text-base font-semibold">{fatalError}</p>
          <button
            type="button"
            onClick={() => navigate(`/play?pin=${pin}`)}
            className="mt-5 rounded-xl bg-violet-600 px-5 py-2.5 text-sm font-bold text-white"
          >
            {t.common.back}
          </button>
        </div>
      </div>
    );
  }

  const phase = playerState?.phase;
  const q = playerState?.currentQuestion;
  const outcome = playerState?.lastQuestionOutcome;

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-b from-slate-950 via-indigo-950 to-slate-950 text-white">
      {/* Top status bar */}
      <header className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-bold">
          <span className="rounded-lg bg-violet-600 px-2 py-0.5 text-xs">#{pin}</span>
          <span className="truncate max-w-[140px]">{playerState?.nickname || savedNickname}</span>
        </div>
        <div className="flex items-center gap-3">
          {playerState && (
            <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-extrabold text-amber-300">
              {playerState.score} {t.common.points}
            </span>
          )}
          <LanguageSwitcher />
        </div>
      </header>

      {reconnecting && (
        <div className="flex items-center justify-center gap-2 bg-amber-500/20 px-4 py-2 text-xs font-semibold text-amber-200">
          <WifiOff className="h-3.5 w-3.5" />
          {t.play.connectionLost}
        </div>
      )}

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center p-4">
        {!playerState || !connected ? (
          <div className="flex flex-col items-center text-center">
            <Loader2 className="h-10 w-10 animate-spin text-violet-400" />
            <p className="mt-3 text-sm text-slate-300">{t.common.loading}</p>
          </div>
        ) : phase === "LOBBY" ? (
          <div className="rounded-3xl border border-white/15 bg-white/5 p-8 text-center backdrop-blur">
            <div className="mx-auto inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/20 text-emerald-300">
              <CheckCircle2 className="h-9 w-9" />
            </div>
            <h1 className="mt-4 text-2xl font-black">{t.join.lobbyWaitTitle}</h1>
            <p className="mt-2 text-sm text-slate-300">{t.join.lobbyWaitSubtitle}</p>
            <div className="mt-6 inline-block rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-xs font-semibold">
              {playerState.playerCount} {t.common.players}
            </div>
          </div>
        ) : phase === "QUESTION_ACTIVE" && q ? (
          playerState.hasAnsweredCurrent || selectedChoice !== null ? (
            <div className="rounded-3xl border border-white/15 bg-white/5 p-8 text-center">
              <Loader2 className="mx-auto h-12 w-12 animate-spin text-violet-400" />
              <h2 className="mt-4 text-2xl font-black">{t.play.answeredTitle}</h2>
              <p className="mt-2 text-sm text-slate-300">{t.play.answeredSubtitle}</p>
            </div>
          ) : (
            <div className="flex flex-1 flex-col justify-between gap-4">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-4 text-center">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-300">
                  <span>
                    {t.common.question} {q.index + 1} / {q.total}
                  </span>
                  <span className="rounded-full bg-violet-500/30 px-2.5 py-0.5 text-white">
                    {secondsLeft}s
                  </span>
                </div>
                <p className="mt-2 text-base font-bold leading-snug text-white sm:text-lg">
                  {q.prompt}
                </p>
              </div>

              <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                {q.options.map((optText, idx) => {
                  const theme = OPTION_THEMES[idx % OPTION_THEMES.length];
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setSelectedChoice(idx);
                        send({
                          type: "PLAYER_ANSWER",
                          questionIndex: q.index,
                          choiceIndex: idx,
                        });
                      }}
                      className={`flex min-h-[110px] items-center gap-4 rounded-2xl p-5 text-left text-white shadow-lg transition active:scale-[0.98] ${theme.bg} ${theme.hover}`}
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black/20 text-2xl font-black">
                        {theme.shape}
                      </span>
                      <span className="text-base font-bold leading-snug sm:text-lg">{optText}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )
        ) : phase === "QUESTION_RESULT" || phase === "LEADERBOARD" ? (
          <div
            className={`rounded-3xl border p-8 text-center ${
              outcome?.isCorrect
                ? "border-emerald-400/40 bg-emerald-500/15"
                : "border-rose-400/40 bg-rose-500/15"
            }`}
          >
            {outcome?.isCorrect ? (
              <CheckCircle2 className="mx-auto h-16 w-16 text-emerald-400" />
            ) : (
              <XCircle className="mx-auto h-16 w-16 text-rose-400" />
            )}

            <h2 className="mt-4 text-3xl font-black">
              {outcome?.isCorrect
                ? t.play.correctTitle
                : outcome?.chosenIndex === null
                  ? t.play.timeUpTitle
                  : t.play.wrongTitle}
            </h2>

            {outcome?.isCorrect && (
              <p className="mt-2 text-xl font-extrabold text-emerald-300">
                +{outcome.pointsEarned} {t.common.points}
              </p>
            )}

            {playerState.streak >= 2 && (
              <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-4 py-1.5 text-sm font-bold text-amber-300">
                <Flame className="h-4 w-4" />
                {tf(t.play.streakBanner, { count: playerState.streak })}
              </div>
            )}

            <div className="mt-6 grid grid-cols-2 gap-3 rounded-2xl bg-black/25 p-4">
              <div>
                <div className="text-xs text-slate-300">{t.play.totalScore}</div>
                <div className="text-2xl font-black text-white">{playerState.score}</div>
              </div>
              <div>
                <div className="text-xs text-slate-300">{t.play.currentRank}</div>
                <div className="text-2xl font-black text-amber-300">
                  #{playerState.rank ?? "-"}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-3xl border border-amber-400/35 bg-gradient-to-b from-amber-500/20 to-violet-500/15 p-8 text-center">
            <Trophy className="mx-auto h-16 w-16 text-amber-300" />
            <h2 className="mt-4 text-3xl font-black">{t.play.podiumTitle}</h2>
            <p className="mt-2 text-xl font-bold text-amber-200">
              {tf(t.play.finalRank, { rank: playerState.rank ?? "-" })}
            </p>
            <div className="mt-4 text-4xl font-black text-white">
              {playerState.score} <span className="text-lg font-normal">{t.common.points}</span>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
