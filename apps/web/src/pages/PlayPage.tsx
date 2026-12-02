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

  const stateData = location.state as { nickname?: string; identity?: string } | null;
  const savedNickname = stateData?.nickname || sessionStorage.getItem(`kaho_nickname_${pin}`) || "";
  const savedIdentity = stateData?.identity || sessionStorage.getItem(`kaho_identity_${pin}`) || "";
  const tokenKey = `kaho_player_token_${pin}`;
  const savedToken = sessionStorage.getItem(tokenKey) || "";

  let deviceId = localStorage.getItem("kaho_device_id");
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem("kaho_device_id", deviceId);
  }

  const [playerState, setPlayerState] = useState<PlayerSyncPayload | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);
  const [selectedMulti, setSelectedMulti] = useState<number[]>([]);
  const [textAnswer, setTextAnswer] = useState("");
  const [fatalError, setFatalError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [nextStepLeft, setNextStepLeft] = useState<number>(0);

  const canConnect = Boolean(savedToken || savedNickname);

  const { connected, reconnecting, send } = useRoomSocket({
    wsPath: `/api/rooms/${pin}/ws`,
    enabled: canConnect && !fatalError,
    onOpen: (emit) => {
      const existingToken = sessionStorage.getItem(tokenKey);
      if (existingToken) {
        emit({ type: "PLAYER_RECONNECT", playerToken: existingToken });
      } else if (savedNickname) {
        emit({
          type: "PLAYER_JOIN",
          nickname: savedNickname,
          deviceId: deviceId || undefined,
          identity: savedIdentity || undefined,
        });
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
          setSelectedMulti([]);
          setTextAnswer("");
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
          msg.code === "NICKNAME_INVALID" ||
          msg.code === "IDENTITY_REQUIRED" ||
          msg.code === "DEVICE_ALREADY_JOINED"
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
    if (!playerState) return;

    const offset = Date.now() - (playerState.serverTime || Date.now());
    if (playerState.phase === "COUNTDOWN") {
      const tick = () => {
        const nowServer = Date.now() - offset;
        setSecondsLeft(Math.max(1, Math.ceil((playerState.countdownUntil - nowServer) / 1000)));
      };
      tick();
      const timer = window.setInterval(tick, 100);
      return () => window.clearInterval(timer);
    }

    if (playerState.phase === "QUESTION_RESULT" || playerState.phase === "LEADERBOARD") {
      if (!playerState.nextStepAt) {
        setNextStepLeft(0);
        return;
      }
      const tickNext = () => {
        const nowServer = Date.now() - offset;
        setNextStepLeft(Math.max(0, Math.ceil((playerState.nextStepAt - nowServer) / 1000)));
      };
      tickNext();
      const timer = window.setInterval(tickNext, 200);
      return () => window.clearInterval(timer);
    }

    setNextStepLeft(0);
    if (!q || playerState.phase !== "QUESTION_ACTIVE") return;
    const tick = () => {
      const nowServer = Date.now() - offset;
      setSecondsLeft(Math.max(0, Math.ceil((q.endsAt - nowServer) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [playerState?.currentQuestion?.index, playerState?.phase, playerState?.countdownUntil, playerState?.nextStepAt]);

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
        ) : phase === "COUNTDOWN" ? (
          <div className="rounded-3xl border border-amber-400/30 bg-white/5 p-8 text-center backdrop-blur">
            <div className="mx-auto flex h-24 w-24 animate-pulse items-center justify-center rounded-full border-4 border-amber-300 bg-violet-600/30 text-5xl font-black text-white">
              {secondsLeft}
            </div>
            <h2 className="mt-5 text-2xl font-black">{t.play.getReadyTitle}</h2>
            <p className="mt-2 text-sm text-slate-300">{t.play.getReadySubtitle}</p>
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
                {q.prompt && (
                  <p className="mt-2 text-base font-bold leading-snug text-white sm:text-lg">
                    {q.prompt}
                  </p>
                )}
                {q.imageUrl && (
                  <img
                    src={q.imageUrl}
                    alt="Question"
                    className="mx-auto mt-3 max-h-40 rounded-xl object-contain"
                  />
                )}
              </div>

              {q.type === "type_answer" || q.type === "word_cloud" ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!textAnswer.trim()) return;
                    setSelectedChoice(0);
                    send({
                      type: "PLAYER_ANSWER",
                      questionIndex: q.index,
                      textAnswer: textAnswer.trim(),
                    });
                  }}
                  className="space-y-4"
                >
                  <input
                    type="text"
                    required
                    autoFocus
                    maxLength={q.type === "word_cloud" ? 30 : 100}
                    value={textAnswer}
                    onChange={(e) => setTextAnswer(e.target.value)}
                    placeholder={
                      q.type === "word_cloud"
                        ? t.play.wordCloudPlaceholder
                        : t.play.typeAnswerPlaceholder
                    }
                    className="w-full rounded-2xl border border-white/20 bg-slate-950/70 px-4 py-4 text-center text-lg font-bold text-white outline-none focus:border-violet-400"
                  />
                  <button
                    type="submit"
                    className="w-full rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 py-4 text-base font-black text-white shadow-lg"
                  >
                    {t.play.submitTextBtn}
                  </button>
                </form>
              ) : q.type === "multi_select" ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {q.options.map((optText, idx) => {
                      const theme = OPTION_THEMES[idx % OPTION_THEMES.length];
                      const active = selectedMulti.includes(idx);
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() =>
                            setSelectedMulti((prev) =>
                              prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx],
                            )
                          }
                          className={`flex min-h-[96px] items-center gap-4 rounded-2xl p-4 text-left text-white shadow-lg transition ${theme.bg} ${
                            active ? "ring-4 ring-white" : "opacity-80"
                          }`}
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-black/25 text-xl font-black">
                            {active ? "✓" : theme.shape}
                          </span>
                          <span className="text-base font-bold">{optText}</span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    disabled={selectedMulti.length === 0}
                    onClick={() => {
                      setSelectedChoice(selectedMulti[0] ?? 0);
                      send({
                        type: "PLAYER_ANSWER",
                        questionIndex: q.index,
                        choiceIndices: selectedMulti,
                      });
                    }}
                    className="w-full rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 py-4 text-base font-black text-white shadow-lg disabled:opacity-40"
                  >
                    {t.play.submitMultiBtn}
                  </button>
                </div>
              ) : (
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
              )}
            </div>
          )
        ) : phase === "QUESTION_RESULT" || phase === "LEADERBOARD" ? (
          <div
            className={`rounded-3xl border p-8 text-center ${
              outcome?.isNeutral
                ? "border-violet-400/40 bg-violet-500/15"
                : outcome?.isCorrect
                  ? "border-emerald-400/40 bg-emerald-500/15"
                  : "border-rose-400/40 bg-rose-500/15"
            }`}
          >
            {outcome?.isNeutral ? (
              <CheckCircle2 className="mx-auto h-16 w-16 text-violet-300" />
            ) : outcome?.isCorrect ? (
              <CheckCircle2 className="mx-auto h-16 w-16 text-emerald-400" />
            ) : (
              <XCircle className="mx-auto h-16 w-16 text-rose-400" />
            )}

            <h2 className="mt-4 text-3xl font-black">
              {outcome?.isNeutral
                ? t.play.pollRecordedTitle
                : outcome?.isCorrect
                  ? t.play.correctTitle
                  : outcome?.chosenIndex === null && !outcome?.submittedText
                    ? t.play.timeUpTitle
                    : t.play.wrongTitle}
            </h2>
            {outcome?.isNeutral && (
              <p className="mt-2 text-sm text-slate-300">{t.play.pollRecordedSubtitle}</p>
            )}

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

            {nextStepLeft > 0 && (
              <div className="mt-4">
                <span className="inline-flex items-center rounded-full border border-amber-400/35 bg-amber-500/15 px-4 py-1.5 text-xs font-bold text-amber-200">
                  {tf(t.play.nextInSeconds, { sec: nextStepLeft })}
                </span>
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
