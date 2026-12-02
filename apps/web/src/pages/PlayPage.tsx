import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { CheckCircle2, Flame, Loader2, Trophy, WifiOff, XCircle } from "lucide-react";
import type { ErrorCode, PlayerSyncPayload, ServerMessage } from "@kaho/shared";
import { useI18n } from "../i18n/I18nContext";
import { useRoomSocket } from "../lib/wsClient";
import { OPTION_THEMES } from "../lib/answerShapes";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Footer } from "../components/Footer";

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
  }, [
    playerState?.currentQuestion?.index,
    playerState?.phase,
    playerState?.countdownUntil,
    playerState?.nextStepAt,
  ]);

  if (fatalError) {
    return (
      <div className="flex min-h-screen flex-col bg-[#FAF6EF] text-[#221E1A]">
        <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
          <div className="paper-card max-w-sm rounded-3xl border-rose-300 bg-white p-6">
            <XCircle className="mx-auto h-12 w-12 text-rose-600" />
            <p className="mt-3 text-base font-bold text-[#221E1A]">{fatalError}</p>
            <button
              type="button"
              onClick={() => navigate(`/play?pin=${pin}`)}
              className="paper-lift mt-5 min-h-[44px] cursor-pointer rounded-xl bg-[#C2592B] px-5 py-2.5 text-sm font-bold text-white"
            >
              {t.common.back}
            </button>
          </div>
        </div>
        <Footer />
      </div>
    );
  }

  const phase = playerState?.phase;
  const q = playerState?.currentQuestion;
  const outcome = playerState?.lastQuestionOutcome;

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF6EF] text-[#221E1A]">
      {/* Top status bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[#E6DCCD] bg-white/90 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-2 text-sm font-bold">
          <span className="font-mono-num rounded-lg bg-[#C2592B] px-2.5 py-0.5 text-xs text-white">
            #{pin}
          </span>
          <span className="max-w-[140px] truncate text-[#221E1A]">
            {playerState?.nickname || savedNickname}
          </span>
        </div>
        <div className="flex items-center gap-2.5 sm:gap-3">
          {playerState && (
            <span className="font-mono-num rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-3 py-1 text-xs font-extrabold text-[#C2592B]">
              {playerState.score} {t.common.points}
            </span>
          )}
          <LanguageSwitcher />
        </div>
      </header>

      {reconnecting && (
        <div className="flex items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-xs font-bold text-amber-900">
          <WifiOff className="h-3.5 w-3.5" />
          {t.play.connectionLost}
        </div>
      )}

      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center p-4 sm:p-6">
        {!playerState || !connected ? (
          <div className="flex flex-col items-center text-center">
            <Loader2 className="h-10 w-10 animate-spin text-[#C2592B]" />
            <p className="mt-3 text-sm font-medium text-[#6F655B]">{t.common.loading}</p>
          </div>
        ) : phase === "LOBBY" ? (
          <div className="paper-card paper-enter rounded-3xl p-8 text-center">
            <div className="mx-auto inline-flex h-16 w-16 items-center justify-center rounded-2xl bg-[#1D6F5A]/15 text-[#1D6F5A]">
              <CheckCircle2 className="h-9 w-9" />
            </div>
            <h1 className="mt-4 text-2xl font-extrabold text-[#221E1A]">{t.join.lobbyWaitTitle}</h1>
            <p className="mt-2 text-sm text-[#6F655B]">{t.join.lobbyWaitSubtitle}</p>
            <div className="mt-6 inline-block rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-4 py-1.5 text-xs font-bold text-[#221E1A]">
              {playerState.playerCount} {t.common.players}
            </div>
          </div>
        ) : phase === "COUNTDOWN" ? (
          <div className="paper-card paper-enter rounded-3xl p-8 text-center">
            <div className="font-mono-num mx-auto flex h-24 w-24 animate-pulse items-center justify-center rounded-full border-4 border-[#C2592B] bg-[#F3ECE1] text-5xl font-black text-[#C2592B]">
              {secondsLeft}
            </div>
            <h2 className="mt-5 text-2xl font-extrabold text-[#221E1A]">{t.play.getReadyTitle}</h2>
            <p className="mt-2 text-sm text-[#6F655B]">{t.play.getReadySubtitle}</p>
          </div>
        ) : phase === "QUESTION_ACTIVE" && q ? (
          playerState.hasAnsweredCurrent || selectedChoice !== null ? (
            <div className="paper-card paper-enter rounded-3xl p-8 text-center">
              <Loader2 className="mx-auto h-12 w-12 animate-spin text-[#C2592B]" />
              <h2 className="mt-4 text-2xl font-extrabold text-[#221E1A]">{t.play.answeredTitle}</h2>
              <p className="mt-2 text-sm text-[#6F655B]">{t.play.answeredSubtitle}</p>
            </div>
          ) : (
            <div className="paper-enter flex flex-1 flex-col justify-between gap-4">
              <div className="paper-card rounded-2xl p-4 text-center">
                <div className="flex items-center justify-between text-xs font-bold text-[#6F655B]">
                  <span>
                    {t.common.question} {q.index + 1} / {q.total}
                  </span>
                  <span className="font-mono-num rounded-full bg-[#C2592B] px-3 py-0.5 text-white">
                    {secondsLeft}s
                  </span>
                </div>
                {q.prompt && (
                  <p className="mt-2.5 text-base font-extrabold leading-snug text-[#221E1A] sm:text-lg">
                    {q.prompt}
                  </p>
                )}
                {q.imageUrl && (
                  <img
                    src={q.imageUrl}
                    alt="Question"
                    className="mx-auto mt-3 max-h-44 rounded-xl border border-[#E6DCCD] object-contain"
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
                    className="w-full rounded-2xl border border-[#E6DCCD] bg-white px-4 py-4 text-center text-lg font-bold text-[#221E1A] outline-none transition focus:border-[#C2592B]"
                  />
                  <button
                    type="submit"
                    className="paper-lift min-h-[48px] w-full cursor-pointer rounded-2xl bg-[#C2592B] py-4 text-base font-extrabold text-white shadow-sm hover:bg-[#AD4B20]"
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
                          className={`paper-lift flex min-h-[88px] cursor-pointer items-center gap-4 rounded-2xl p-4 text-left text-white shadow-sm ${theme.bg} ${
                            active ? "ring-4 ring-[#221E1A]" : "opacity-85"
                          }`}
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-black/20 text-xl font-black">
                            {active ? "✓" : theme.shape}
                          </span>
                          <span className="text-base font-bold leading-snug">{optText}</span>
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
                    className="paper-lift min-h-[48px] w-full cursor-pointer rounded-2xl bg-[#1D6F5A] py-4 text-base font-extrabold text-white shadow-sm hover:bg-[#165948] disabled:opacity-40"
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
                        className={`paper-lift flex min-h-[92px] cursor-pointer items-center gap-4 rounded-2xl p-5 text-left text-white shadow-sm ${theme.bg} ${theme.hover}`}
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
            className={`paper-enter rounded-3xl border-2 p-8 text-center shadow-sm ${
              outcome?.isNeutral
                ? "border-[#E6DCCD] bg-white"
                : outcome?.isCorrect
                  ? "border-[#1D6F5A]/40 bg-emerald-50"
                  : "border-rose-300 bg-rose-50"
            }`}
          >
            {outcome?.isNeutral ? (
              <CheckCircle2 className="mx-auto h-16 w-16 text-[#C2592B]" />
            ) : outcome?.isCorrect ? (
              <CheckCircle2 className="mx-auto h-16 w-16 text-[#1D6F5A]" />
            ) : (
              <XCircle className="mx-auto h-16 w-16 text-rose-600" />
            )}

            <h2 className="mt-4 text-3xl font-extrabold text-[#221E1A]">
              {outcome?.isNeutral
                ? t.play.pollRecordedTitle
                : outcome?.isCorrect
                  ? t.play.correctTitle
                  : outcome?.chosenIndex === null && !outcome?.submittedText
                    ? t.play.timeUpTitle
                    : t.play.wrongTitle}
            </h2>
            {outcome?.isNeutral && (
              <p className="mt-2 text-sm text-[#6F655B]">{t.play.pollRecordedSubtitle}</p>
            )}

            {outcome?.isCorrect && (
              <p className="mt-2 text-xl font-extrabold text-[#1D6F5A]">
                +{outcome.pointsEarned} {t.common.points}
              </p>
            )}

            {playerState.streak >= 2 && (
              <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-4 py-1.5 text-sm font-bold text-amber-800">
                <Flame className="h-4 w-4 text-[#C2592B]" />
                {tf(t.play.streakBanner, { count: playerState.streak })}
              </div>
            )}

            {nextStepLeft > 0 && (
              <div className="mt-4">
                <span className="font-mono-num inline-flex items-center rounded-full border border-[#E6DCCD] bg-white px-4 py-1.5 text-xs font-bold text-[#C2592B]">
                  {tf(t.play.nextInSeconds, { sec: nextStepLeft })}
                </span>
              </div>
            )}

            <div className="mt-6 grid grid-cols-2 gap-3 rounded-2xl border border-[#E6DCCD] bg-white p-4">
              <div>
                <div className="text-xs font-semibold text-[#6F655B]">{t.play.totalScore}</div>
                <div className="font-mono-num text-2xl font-extrabold text-[#221E1A]">
                  {playerState.score}
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold text-[#6F655B]">{t.play.currentRank}</div>
                <div className="font-mono-num text-2xl font-extrabold text-[#C2592B]">
                  #{playerState.rank ?? "-"}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="paper-card paper-enter rounded-3xl bg-white p-8 text-center">
            <Trophy className="mx-auto h-16 w-16 text-amber-500" />
            <h2 className="mt-4 text-3xl font-extrabold text-[#221E1A]">{t.play.podiumTitle}</h2>
            <p className="mt-2 text-xl font-bold text-[#C2592B]">
              {tf(t.play.finalRank, { rank: playerState.rank ?? "-" })}
            </p>
            <div className="font-mono-num mt-4 text-4xl font-extrabold text-[#1D6F5A]">
              {playerState.score}{" "}
              <span className="font-sans text-lg font-medium text-[#6F655B]">
                {t.common.points}
              </span>
            </div>
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
