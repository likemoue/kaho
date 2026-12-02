import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import {
  Bot,
  CheckCircle2,
  Copy,
  Crown,
  Download,
  ExternalLink,
  Flame,
  Play,
  SkipForward,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { HostSyncPayload, ServerMessage } from "@kaho/shared";
import { useI18n } from "../i18n/I18nContext";
import { useRoomSocket } from "../lib/wsClient";
import { OPTION_THEMES } from "../lib/answerShapes";
import { downloadSessionExcelReport } from "../lib/excel";
import { soundBoard } from "../lib/soundEffects";
import { LanguageSwitcher } from "../components/LanguageSwitcher";
import { Footer } from "../components/Footer";

export function HostPage() {
  const { pin = "" } = useParams();
  const { t, tf } = useI18n();

  const [hostState, setHostState] = useState<HostSyncPayload | null>(null);
  const [answerCountLive, setAnswerCountLive] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [nextStepLeft, setNextStepLeft] = useState(0);
  const [copied, setCopied] = useState(false);
  const [muted, setMuted] = useState(false);
  const [botsActive, setBotsActive] = useState(false);
  const botSocketsRef = useRef<WebSocket[]>([]);

  useEffect(() => {
    return () => {
      for (const bws of botSocketsRef.current) {
        try {
          bws.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  function startTestBots() {
    if (botsActive || !pin) return;
    setBotsActive(true);
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${proto}//${window.location.host}/api/rooms/${pin}/ws`;

    for (let i = 1; i <= 10; i++) {
      const bws = new WebSocket(wsUrl);
      botSocketsRef.current.push(bws);
      bws.onopen = () => {
        bws.send(JSON.stringify({ type: "PLAYER_JOIN", nickname: `Bot-${i}` }));
      };
      bws.onmessage = (evt) => {
        const msg = JSON.parse(String(evt.data)) as ServerMessage;
        if (
          msg.type === "SYNC_PLAYER" &&
          msg.state.phase === "QUESTION_ACTIVE" &&
          msg.state.currentQuestion &&
          !msg.state.hasAnsweredCurrent
        ) {
          const q = msg.state.currentQuestion;
          const delay = 400 + Math.floor(Math.random() * 1400);
          window.setTimeout(() => {
            if (bws.readyState !== WebSocket.OPEN) return;
            if (q.type === "word_cloud") {
              const words = ["Tuyệt vời", "Nhanh", "Cloudflare", "Kaho", "Sáng tạo"];
              bws.send(
                JSON.stringify({
                  type: "PLAYER_ANSWER",
                  questionIndex: q.index,
                  textAnswer: words[i % words.length],
                }),
              );
            } else if (q.type === "type_answer") {
              bws.send(
                JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: q.index, textAnswer: "D1" }),
              );
            } else if (q.type === "multi_select") {
              bws.send(
                JSON.stringify({
                  type: "PLAYER_ANSWER",
                  questionIndex: q.index,
                  choiceIndices: [0],
                }),
              );
            } else {
              bws.send(
                JSON.stringify({
                  type: "PLAYER_ANSWER",
                  questionIndex: q.index,
                  choiceIndex: i % Math.max(1, q.options.length),
                }),
              );
            }
          }, delay);
        }
      };
    }
  }

  const inviteUrl =
    typeof window !== "undefined" ? `${window.location.origin}/play?pin=${pin}` : "";

  const { send } = useRoomSocket({
    wsPath: `/api/host/rooms/${pin}/ws`,
    enabled: Boolean(pin),
    onOpen: (emit) => {
      const secret = sessionStorage.getItem(`kaho_host_secret_${pin}`);
      if (secret) {
        emit({ type: "HOST_AUTH", hostSecret: secret });
      }
    },
    onMessage: (msg: ServerMessage) => {
      if (msg.type === "SYNC_HOST") {
        setHostState(msg.state);
        setAnswerCountLive(msg.state.answerCount);
      } else if (msg.type === "PLAYER_JOINED") {
        setHostState((prev) =>
          prev
            ? {
                ...prev,
                playerCount: msg.playerCount,
                players: [
                  msg.player,
                  ...prev.players.filter((p) => p.id !== msg.player.id),
                ].slice(0, 350),
              }
            : prev,
        );
      } else if (msg.type === "PLAYER_LEFT") {
        setHostState((prev) =>
          prev
            ? {
                ...prev,
                playerCount: msg.playerCount,
                players: prev.players.map((p) =>
                  p.id === msg.playerId ? { ...p, connected: false } : p,
                ),
              }
            : prev,
        );
      } else if (msg.type === "ANSWER_COUNT") {
        setAnswerCountLive(msg.answerCount);
      }
    },
  });

  useEffect(() => {
    const q = hostState?.currentQuestion;
    if (!hostState) return;

    const offset = Date.now() - (hostState.serverTime || Date.now());
    if (hostState.phase === "COUNTDOWN") {
      soundBoard.playCountdownBeep(false);
      const tick = () => {
        const nowServer = Date.now() - offset;
        setSecondsLeft(Math.max(1, Math.ceil((hostState.countdownUntil - nowServer) / 1000)));
      };
      tick();
      const timer = window.setInterval(tick, 100);
      return () => window.clearInterval(timer);
    }

    if (hostState.phase === "QUESTION_RESULT") {
      soundBoard.playRevealChime();
    }
    if (hostState.phase === "PODIUM_FINAL") {
      soundBoard.playPodiumFanfare();
      setNextStepLeft(0);
      return;
    }

    if (hostState.phase === "QUESTION_RESULT" || hostState.phase === "LEADERBOARD") {
      if (!hostState.nextStepAt) {
        setNextStepLeft(0);
        return;
      }
      const tickNext = () => {
        const nowServer = Date.now() - offset;
        setNextStepLeft(Math.max(0, Math.ceil((hostState.nextStepAt - nowServer) / 1000)));
      };
      tickNext();
      const timer = window.setInterval(tickNext, 200);
      return () => window.clearInterval(timer);
    }

    setNextStepLeft(0);
    if (!q || hostState.phase !== "QUESTION_ACTIVE") return;
    soundBoard.playCountdownBeep(true);
    let lastBeepSec = -1;
    const tick = () => {
      const nowServer = Date.now() - offset;
      const left = Math.max(0, Math.ceil((q.endsAt - nowServer) / 1000));
      setSecondsLeft(left);
      if (left > 0 && left <= 5 && left !== lastBeepSec) {
        lastBeepSec = left;
        soundBoard.playTimerTick();
      }
    };
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [
    hostState?.currentQuestion?.index,
    hostState?.phase,
    hostState?.countdownUntil,
    hostState?.nextStepAt,
  ]);

  function copyLink() {
    navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (!hostState) {
    return (
      <div className="flex min-h-screen flex-col bg-[#FAF6EF] text-[#221E1A]">
        <div className="flex flex-1 items-center justify-center">
          <p className="text-lg font-semibold text-[#6F655B]">{t.common.loading}</p>
        </div>
        <Footer />
      </div>
    );
  }

  const q = hostState.currentQuestion;
  const result = hostState.lastResult;

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF6EF] text-[#221E1A]">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DCCD] bg-white/90 px-4 py-3 backdrop-blur-md sm:px-6">
        <div className="flex items-center gap-3">
          <Link to="/admin" className="text-sm font-semibold text-[#6F655B] hover:text-[#221E1A]">
            ← {t.nav.admin}
          </Link>
          <span className="text-[#E6DCCD]">|</span>
          <span className="font-extrabold text-[#221E1A]">{hostState.quizTitle}</span>
        </div>
        <div className="flex items-center gap-2.5 sm:gap-3">
          <button
            type="button"
            onClick={() => {
              const next = !muted;
              soundBoard.muted = next;
              setMuted(next);
            }}
            className="paper-lift inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-3 py-1 text-xs font-semibold text-[#221E1A] hover:bg-[#E6DCCD]/60"
          >
            {muted ? (
              <VolumeX className="h-3.5 w-3.5 text-rose-600" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 text-[#1D6F5A]" />
            )}
            <span className="hidden sm:inline">{muted ? t.host.soundOff : t.host.soundOn}</span>
          </button>
          <span className="font-mono-num inline-flex items-center gap-1.5 rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-3 py-1 text-sm font-bold text-[#221E1A]">
            <Users className="h-4 w-4 text-[#C2592B]" />
            {hostState.playerCount} / {hostState.maxPlayers}
          </span>
          <LanguageSwitcher />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center p-4 sm:p-6">
        {/* LOBBY */}
        {hostState.phase === "LOBBY" && (
          <div className="paper-enter grid gap-6 md:grid-cols-12">
            <div className="paper-card flex flex-col items-center justify-center rounded-3xl p-6 text-center md:col-span-5 sm:p-8">
              <div className="text-xs font-bold uppercase tracking-widest text-[#6F655B]">
                {t.host.joinAt}
              </div>
              <div className="mt-1 text-sm font-bold text-[#221E1A]">
                {window.location.host}/play
              </div>
              <div className="font-mono-num mt-4 rounded-2xl border border-[#E6DCCD] bg-[#F3ECE1] px-6 py-4 text-4xl font-black tracking-[0.2em] text-[#C2592B] sm:text-5xl">
                {pin}
              </div>

              <div className="mt-6 rounded-2xl border border-[#E6DCCD] bg-white p-4 shadow-sm">
                <QRCodeSVG value={inviteUrl} size={180} />
              </div>
              <p className="mt-3 text-xs font-medium text-[#6F655B]">{t.host.scanQr}</p>

              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={copyLink}
                  className="paper-lift inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E6DCCD] bg-[#F3ECE1] px-4 py-2 text-xs font-bold text-[#221E1A] hover:bg-[#E6DCCD]/60"
                >
                  <Copy className="h-3.5 w-3.5 text-[#C2592B]" />
                  {copied ? t.common.copied : t.host.copyInviteLink}
                </button>
                <button
                  type="button"
                  onClick={() => window.open(`/play?pin=${pin}`, "_blank", "width=420,height=760")}
                  className="paper-lift inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E6DCCD] bg-[#F3ECE1] px-3 py-2 text-xs font-bold text-[#221E1A] hover:bg-[#E6DCCD]/60"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#1D6F5A]" />
                  {t.host.previewPlayerBtn}
                </button>
                <button
                  type="button"
                  disabled={botsActive}
                  onClick={startTestBots}
                  className="paper-lift inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#C2592B]/30 bg-[#C2592B]/10 px-3 py-2 text-xs font-bold text-[#C2592B] hover:bg-[#C2592B]/20 disabled:opacity-40"
                >
                  <Bot className="h-3.5 w-3.5" />
                  {t.host.testBotsBtn}
                </button>
              </div>
            </div>

            <div className="paper-card flex flex-col justify-between rounded-3xl p-6 md:col-span-7">
              <div>
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#E6DCCD] pb-4">
                  <h2 className="text-xl font-extrabold text-[#221E1A] sm:text-2xl">
                    {t.host.waitingPlayers} ({hostState.playerCount})
                  </h2>
                  <button
                    type="button"
                    disabled={hostState.playerCount === 0}
                    onClick={() => send({ type: "HOST_START_GAME" })}
                    className="paper-lift inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-2xl bg-[#1D6F5A] px-6 py-3 text-base font-extrabold text-white shadow-sm hover:bg-[#165948] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Play className="h-5 w-5" />
                    {t.host.startGame}
                  </button>
                </div>

                {hostState.players.length === 0 ? (
                  <p className="py-16 text-center text-sm font-medium text-[#6F655B]">
                    {t.host.noPlayersYet}
                  </p>
                ) : (
                  <div className="flex max-h-[400px] flex-wrap gap-2.5 overflow-y-auto pr-1">
                    {hostState.players.map((p) => (
                      <div
                        key={p.id}
                        className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-bold ${
                          p.connected
                            ? "border-[#E6DCCD] bg-[#F3ECE1] text-[#221E1A]"
                            : "border-[#E6DCCD]/60 bg-white text-[#6F655B] opacity-70"
                        }`}
                      >
                        <span>
                          {p.avatar ? `${p.avatar} ` : ""}
                          {p.nickname}
                        </span>
                        <button
                          type="button"
                          onClick={() => send({ type: "HOST_KICK_PLAYER", playerId: p.id })}
                          className="cursor-pointer rounded p-0.5 text-[#6F655B] hover:bg-rose-100 hover:text-rose-700"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* COUNTDOWN 3-2-1 */}
        {hostState.phase === "COUNTDOWN" && (
          <div className="paper-enter flex flex-col items-center justify-center py-20 text-center">
            <p className="text-xl font-bold text-[#6F655B]">{t.host.getReady}</p>
            <div className="font-mono-num mt-6 flex h-36 w-36 animate-pulse items-center justify-center rounded-full border-8 border-[#C2592B] bg-white text-7xl font-black text-[#C2592B] shadow-md">
              {secondsLeft}
            </div>
          </div>
        )}

        {/* QUESTION ACTIVE */}
        {hostState.phase === "QUESTION_ACTIVE" && q && (
          <div className="paper-enter space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="rounded-full border border-[#E6DCCD] bg-white px-4 py-1.5 text-sm font-bold text-[#221E1A]">
                {t.common.question} {q.index + 1} / {q.total}
              </span>
              <div className="flex items-center gap-3">
                <span className="font-mono-num rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-4 py-1.5 text-sm font-bold text-[#221E1A]">
                  {t.host.answersCount}: {answerCountLive} / {hostState.playerCount}
                </span>
                <button
                  type="button"
                  onClick={() => send({ type: "HOST_END_QUESTION" })}
                  className="paper-lift min-h-[40px] cursor-pointer rounded-xl border border-[#E6DCCD] bg-white px-4 py-2 text-sm font-bold text-[#221E1A] hover:bg-[#F3ECE1]"
                >
                  {t.host.endQuestionNow}
                </button>
              </div>
            </div>

            <div className="paper-card rounded-3xl p-6 text-center sm:p-8">
              <div className="font-mono-num mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full border-4 border-[#C2592B] bg-[#F3ECE1] text-3xl font-black text-[#C2592B]">
                {secondsLeft}
              </div>
              <h1 className="text-2xl font-extrabold leading-tight text-[#221E1A] sm:text-4xl">
                {q.prompt}
              </h1>
              {q.imageUrl && (
                <img
                  src={q.imageUrl}
                  alt="Question"
                  className="mx-auto mt-6 max-h-64 rounded-2xl border border-[#E6DCCD] object-contain shadow-sm"
                />
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {q.options.map((opt, idx) => {
                const theme = OPTION_THEMES[idx % OPTION_THEMES.length];
                return (
                  <div
                    key={idx}
                    className={`flex items-center gap-4 rounded-2xl p-5 text-white shadow-sm ${theme.bg}`}
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-black/20 text-2xl font-black">
                      {theme.shape}
                    </span>
                    <span className="text-xl font-bold">{opt}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* QUESTION RESULT */}
        {hostState.phase === "QUESTION_RESULT" && q && result && (
          <div className="paper-enter space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl font-extrabold text-[#221E1A]">{q.prompt}</h2>
              <div className="flex items-center gap-3">
                {nextStepLeft > 0 && (
                  <span className="font-mono-num rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-3.5 py-1.5 text-sm font-bold text-[#C2592B]">
                    {tf(t.host.nextStepCountdown, { sec: nextStepLeft })}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => send({ type: "HOST_NEXT_STEP" })}
                  className="paper-lift inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-2xl bg-[#C2592B] px-6 py-3 text-base font-extrabold text-white shadow-sm hover:bg-[#AD4B20]"
                >
                  {q.index + 1 >= q.total ? t.host.finishGame : t.host.showLeaderboard}
                  <SkipForward className="h-5 w-5" />
                </button>
              </div>
            </div>

            {result.fastestPlayer && (
              <div className="paper-card flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#FDF9F3] px-5 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#C2592B] text-xl text-white">
                    ⚡
                  </span>
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-[#C2592B]">
                      {t.host.fastestPlayerLabel}
                    </div>
                    <div className="text-lg font-extrabold text-[#221E1A]">
                      {result.fastestPlayer.avatar} {result.fastestPlayer.nickname}
                    </div>
                  </div>
                </div>
                <div className="font-mono-num flex items-center gap-3 text-sm font-bold">
                  <span className="rounded-xl bg-[#1D6F5A] px-3 py-1 text-white">
                    +{result.fastestPlayer.pointsEarned} {t.common.points}
                  </span>
                  <span className="rounded-xl border border-[#E6DCCD] bg-white px-3 py-1 text-[#221E1A]">
                    {(result.fastestPlayer.elapsedMs / 1000).toFixed(1)}s
                  </span>
                </div>
              </div>
            )}

            {/* Result visualization */}
            {result.questionType === "word_cloud" ? (
              <div className="paper-card flex min-h-[220px] flex-wrap items-center justify-center gap-3 rounded-3xl p-8">
                {(result.wordCloud ?? []).length === 0 ? (
                  <p className="text-[#6F655B]">—</p>
                ) : (
                  (result.wordCloud ?? []).map((item, idx) => {
                    const maxCnt = Math.max(1, ...(result.wordCloud ?? []).map((w) => w.count));
                    const sizePx = 16 + Math.round((item.count / maxCnt) * 28);
                    return (
                      <span
                        key={idx}
                        style={{ fontSize: `${sizePx}px` }}
                        className="rounded-2xl border border-[#E6DCCD] bg-[#F3ECE1] px-4 py-1.5 font-extrabold text-[#221E1A]"
                      >
                        {item.word}{" "}
                        <span className="font-mono-num text-xs font-bold text-[#C2592B]">
                          ×{item.count}
                        </span>
                      </span>
                    );
                  })
                )}
              </div>
            ) : result.questionType === "type_answer" ? (
              <div className="paper-card rounded-3xl border-[#1D6F5A]/30 bg-emerald-50/70 p-8 text-center">
                <div className="text-sm font-bold uppercase tracking-wider text-[#1D6F5A]">
                  {t.host.acceptedAnswersLabel}
                </div>
                <div className="mt-4 flex flex-wrap justify-center gap-3">
                  {(result.acceptedTexts ?? []).map((txt, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-2 rounded-2xl bg-[#1D6F5A] px-5 py-2.5 text-xl font-extrabold text-white shadow-sm"
                    >
                      <CheckCircle2 className="h-5 w-5" />
                      {txt}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="paper-card grid grid-cols-2 gap-4 rounded-3xl p-6 sm:grid-cols-4">
                {q.options.map((opt, idx) => {
                  const count = result.distribution[idx] || 0;
                  const maxVal = Math.max(1, ...result.distribution);
                  const heightPct = Math.round((count / maxVal) * 100);
                  const isCorrect = result.correctIndices.includes(idx);
                  const isPoll = result.questionType === "poll";
                  const theme = OPTION_THEMES[idx % OPTION_THEMES.length];

                  return (
                    <div key={idx} className="flex flex-col items-center">
                      <div className="font-mono-num mb-2 text-xl font-extrabold text-[#221E1A]">
                        {count}
                      </div>
                      <div className="flex h-44 w-full items-end justify-center rounded-xl border border-[#E6DCCD] bg-[#F3ECE1] p-2">
                        <div
                          style={{ height: `${Math.max(10, heightPct)}%` }}
                          className={`paper-bar w-full rounded-lg ${theme.bar} ${
                            isCorrect ? "ring-4 ring-[#221E1A]" : isPoll ? "" : "opacity-55"
                          }`}
                        />
                      </div>
                      <div
                        className={`mt-3 flex items-center gap-1.5 text-center text-sm font-bold ${
                          isCorrect ? "text-[#1D6F5A]" : "text-[#221E1A]"
                        }`}
                      >
                        {isCorrect && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                        <span>{opt}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* LEADERBOARD */}
        {hostState.phase === "LEADERBOARD" && (
          <div className="paper-enter mx-auto w-full max-w-2xl space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl font-extrabold text-[#221E1A] sm:text-3xl">
                {t.host.leaderboardTitle}
              </h2>
              <div className="flex items-center gap-3">
                {nextStepLeft > 0 && (
                  <span className="font-mono-num rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-3.5 py-1.5 text-sm font-bold text-[#C2592B]">
                    {tf(t.host.nextStepCountdown, { sec: nextStepLeft })}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => send({ type: "HOST_NEXT_STEP" })}
                  className="paper-lift inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-2xl bg-[#C2592B] px-6 py-3 text-base font-extrabold text-white shadow-sm hover:bg-[#AD4B20]"
                >
                  {t.host.nextQuestion}
                  <SkipForward className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {hostState.leaderboard.map((entry) => (
                <div
                  key={entry.playerId}
                  className="paper-card flex items-center justify-between rounded-2xl px-5 py-4"
                >
                  <div className="flex items-center gap-4">
                    <span className="font-mono-num flex h-10 w-10 items-center justify-center rounded-xl bg-[#C2592B] font-extrabold text-white">
                      #{entry.rank}
                    </span>
                    <span className="text-lg font-extrabold text-[#221E1A] sm:text-xl">
                      {entry.nickname}
                    </span>
                    {entry.streak >= 2 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                        <Flame className="h-3.5 w-3.5 text-[#C2592B]" />
                        {entry.streak}
                      </span>
                    )}
                  </div>
                  <span className="font-mono-num text-xl font-extrabold text-[#1D6F5A] sm:text-2xl">
                    {entry.score}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* FINAL PODIUM TOP 3 */}
        {hostState.phase === "PODIUM_FINAL" && (
          <div className="paper-enter mx-auto w-full max-w-4xl space-y-6 text-center">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-3xl font-extrabold text-[#221E1A] sm:text-4xl">
                {t.host.podiumTitle}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {hostState.sessionId && (
                  <>
                    <button
                      type="button"
                      onClick={() => void downloadSessionExcelReport(hostState.sessionId)}
                      className="paper-lift inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl bg-[#1D6F5A] px-4 py-2 text-sm font-bold text-white hover:bg-[#165948]"
                    >
                      <Download className="h-4 w-4" />
                      {t.host.exportExcel}
                    </button>
                    <a
                      href={`/api/admin/sessions/${hostState.sessionId}/export`}
                      className="paper-lift inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E6DCCD] bg-white px-4 py-2 text-sm font-bold text-[#221E1A] hover:bg-[#F3ECE1]"
                    >
                      <Download className="h-4 w-4 text-[#C2592B]" />
                      {t.host.exportCsv}
                    </a>
                  </>
                )}
                <Link
                  to="/admin"
                  className="paper-lift inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[#E6DCCD] bg-white px-4 py-2 text-sm font-bold text-[#221E1A] hover:bg-[#F3ECE1]"
                >
                  {t.nav.admin}
                </Link>
              </div>
            </div>

            <div className="grid grid-cols-3 items-end gap-4 pt-6">
              {[1, 0, 2].map((pos) => {
                const winner = hostState.leaderboard[pos];
                if (!winner) return <div key={pos} />;
                const isFirst = pos === 0;
                const heightCls = isFirst
                  ? "h-56 bg-amber-100 border-[#D97706]"
                  : pos === 1
                    ? "h-44 bg-[#F3ECE1] border-[#6F655B]"
                    : "h-36 bg-orange-100 border-[#C2592B]";
                return (
                  <div key={winner.playerId} className="flex flex-col items-center">
                    {isFirst && <Crown className="mb-2 h-10 w-10 text-[#D97706]" />}
                    <div className="mb-2 text-base font-extrabold text-[#221E1A] sm:text-xl">
                      {winner.nickname}
                    </div>
                    <div
                      className={`flex w-full flex-col items-center justify-center rounded-t-3xl border-x border-t-4 border-[#E6DCCD] p-4 shadow-sm ${heightCls}`}
                    >
                      <div className="font-mono-num text-2xl font-black text-[#221E1A] sm:text-3xl">
                        #{winner.rank}
                      </div>
                      <div className="font-mono-num mt-1 text-base font-bold text-[#1D6F5A] sm:text-lg">
                        {winner.score} {t.common.points}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
