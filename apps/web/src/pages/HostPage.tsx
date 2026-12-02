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
import type { HostSyncPayload, RoomSettings, ServerMessage } from "@kaho/shared";
import { useI18n } from "../i18n/I18nContext";
import { useRoomSocket } from "../lib/wsClient";
import { OPTION_THEMES } from "../lib/answerShapes";
import { downloadSessionExcelReport } from "../lib/excel";
import { soundBoard } from "../lib/soundEffects";
import { LanguageSwitcher } from "../components/LanguageSwitcher";

export function HostPage() {
  const { pin = "" } = useParams();
  const { t } = useI18n();

  const [hostState, setHostState] = useState<HostSyncPayload | null>(null);
  const [answerCountLive, setAnswerCountLive] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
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
        if (msg.type === "SYNC_PLAYER" && msg.state.phase === "QUESTION_ACTIVE" && msg.state.currentQuestion && !msg.state.hasAnsweredCurrent) {
          const q = msg.state.currentQuestion;
          const delay = 400 + Math.floor(Math.random() * 1400);
          window.setTimeout(() => {
            if (bws.readyState !== WebSocket.OPEN) return;
            if (q.type === "word_cloud") {
              const words = ["Tuyệt vời", "Nhanh", "Cloudflare", "Kaho", "Sáng tạo"];
              bws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: q.index, textAnswer: words[i % words.length] }));
            } else if (q.type === "type_answer") {
              bws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: q.index, textAnswer: "D1" }));
            } else if (q.type === "multi_select") {
              bws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: q.index, choiceIndices: [0] }));
            } else {
              bws.send(JSON.stringify({ type: "PLAYER_ANSWER", questionIndex: q.index, choiceIndex: i % Math.max(1, q.options.length) }));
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
      return;
    }
    if (hostState.phase === "PODIUM_FINAL") {
      soundBoard.playPodiumFanfare();
      return;
    }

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
  }, [hostState?.currentQuestion?.index, hostState?.phase, hostState?.countdownUntil]);

  function updateSetting(patch: Partial<RoomSettings>) {
    send({ type: "HOST_UPDATE_SETTINGS", settings: patch });
  }

  function copyLink() {
    navigator.clipboard.writeText(inviteUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (!hostState) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-white">
        <p className="text-lg font-semibold">{t.common.loading}</p>
      </div>
    );
  }

  const q = hostState.currentQuestion;
  const result = hostState.lastResult;

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-950 text-white">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-white/10 bg-black/20 px-6 py-3">
        <div className="flex items-center gap-3">
          <Link to="/admin" className="text-sm text-slate-300 hover:text-white">
            ← {t.nav.admin}
          </Link>
          <span className="text-slate-600">|</span>
          <span className="font-bold text-white">{hostState.quizTitle}</span>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              const next = !muted;
              soundBoard.muted = next;
              setMuted(next);
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-white/20"
          >
            {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-300" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-300" />}
            <span className="hidden sm:inline">{muted ? t.host.soundOff : t.host.soundOn}</span>
          </button>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-sm font-bold">
            <Users className="h-4 w-4 text-violet-300" />
            {hostState.playerCount} / {hostState.maxPlayers}
          </span>
          <LanguageSwitcher />
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center p-6">
        {/* LOBBY */}
        {hostState.phase === "LOBBY" && (
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="flex flex-col items-center justify-center rounded-3xl border border-white/15 bg-white/10 p-8 text-center backdrop-blur lg:col-span-5">
              <div className="text-xs font-bold uppercase tracking-widest text-violet-300">
                {t.host.joinAt}
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-200">
                {window.location.host}/play
              </div>
              <div className="mt-4 rounded-2xl bg-slate-950/80 px-6 py-4 text-5xl font-black tracking-[0.2em] text-amber-300">
                {pin}
              </div>

              <div className="mt-6 rounded-2xl bg-white p-4 shadow-xl">
                <QRCodeSVG value={inviteUrl} size={180} />
              </div>
              <p className="mt-3 text-xs text-slate-300">{t.host.scanQr}</p>

              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={copyLink}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-xs font-semibold hover:bg-white/20"
                >
                  <Copy className="h-3.5 w-3.5" />
                  {copied ? t.common.copied : t.host.copyInviteLink}
                </button>
                <button
                  type="button"
                  onClick={() => window.open(`/play?pin=${pin}`, "_blank", "width=420,height=760")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold hover:bg-white/20"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {t.host.previewPlayerBtn}
                </button>
                <button
                  type="button"
                  disabled={botsActive}
                  onClick={startTestBots}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
                >
                  <Bot className="h-3.5 w-3.5" />
                  {t.host.testBotsBtn}
                </button>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-3xl border border-white/15 bg-white/5 p-6 lg:col-span-7">
              <div>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-2xl font-black">
                    {t.host.waitingPlayers} ({hostState.playerCount})
                  </h2>
                  <button
                    type="button"
                    disabled={hostState.playerCount === 0}
                    onClick={() => send({ type: "HOST_START_GAME" })}
                    className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 px-6 py-3 text-base font-black text-white shadow-lg shadow-emerald-600/30 transition hover:brightness-110 disabled:opacity-40"
                  >
                    <Play className="h-5 w-5" />
                    {t.host.startGame}
                  </button>
                </div>

                {/* Lobby Room Settings */}
                <div className="mb-4 flex flex-wrap items-center gap-4 rounded-2xl border border-white/10 bg-slate-950/45 px-4 py-3 text-xs">
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-200">
                    <input
                      type="checkbox"
                      checked={hostState.settings.countdown321}
                      onChange={(e) => updateSetting({ countdown321: e.target.checked })}
                      className="h-4 w-4 accent-violet-500"
                    />
                    {t.host.countdown321}
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-200">
                    <input
                      type="checkbox"
                      checked={hostState.settings.showQuestionOnPlayer}
                      onChange={(e) => updateSetting({ showQuestionOnPlayer: e.target.checked })}
                      className="h-4 w-4 accent-violet-500"
                    />
                    {t.host.showQuestionOnPlayer}
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-200">
                    <input
                      type="checkbox"
                      checked={hostState.settings.shuffleQuestions}
                      onChange={(e) => updateSetting({ shuffleQuestions: e.target.checked })}
                      className="h-4 w-4 accent-violet-500"
                    />
                    {t.host.shuffleQuestions}
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-200">
                    <input
                      type="checkbox"
                      checked={hostState.settings.shuffleOptions}
                      onChange={(e) => updateSetting({ shuffleOptions: e.target.checked })}
                      className="h-4 w-4 accent-violet-500"
                    />
                    {t.host.shuffleOptions}
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-200">
                    <input
                      type="checkbox"
                      checked={hostState.settings.requireIdentity}
                      onChange={(e) => updateSetting({ requireIdentity: e.target.checked })}
                      className="h-4 w-4 accent-violet-500"
                    />
                    {t.host.requireIdentity}
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-200">
                    <input
                      type="checkbox"
                      checked={hostState.settings.singleDeviceLock}
                      onChange={(e) => updateSetting({ singleDeviceLock: e.target.checked })}
                      className="h-4 w-4 accent-violet-500"
                    />
                    {t.host.singleDeviceLock}
                  </label>
                  <label className="inline-flex items-center gap-2 font-medium text-slate-200">
                    <span>{t.host.autoPlayLabel}:</span>
                    <select
                      value={hostState.settings.autoPlaySec}
                      onChange={(e) => updateSetting({ autoPlaySec: Number(e.target.value) })}
                      className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-xs text-white"
                    >
                      <option value={0}>{t.host.autoPlayOff}</option>
                      <option value={4}>4s</option>
                      <option value={6}>6s</option>
                      <option value={10}>10s</option>
                    </select>
                  </label>
                </div>

                {hostState.players.length === 0 ? (
                  <p className="py-16 text-center text-slate-400">{t.host.noPlayersYet}</p>
                ) : (
                  <div className="flex max-h-[380px] flex-wrap gap-2.5 overflow-y-auto pr-1">
                    {hostState.players.map((p) => (
                      <div
                        key={p.id}
                        className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-bold ${
                          p.connected
                            ? "border-white/20 bg-white/10 text-white"
                            : "border-white/10 bg-white/5 text-slate-400"
                        }`}
                      >
                        <span>{p.avatar ? `${p.avatar} ` : ""}{p.nickname}</span>
                        <button
                          type="button"
                          onClick={() => send({ type: "HOST_KICK_PLAYER", playerId: p.id })}
                          className="rounded p-0.5 text-slate-400 hover:bg-rose-500/30 hover:text-rose-200"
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
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <p className="text-xl font-bold text-violet-300">{t.host.getReady}</p>
            <div className="mt-6 flex h-36 w-36 animate-pulse items-center justify-center rounded-full border-8 border-amber-300 bg-violet-600/30 text-7xl font-black text-white shadow-2xl">
              {secondsLeft}
            </div>
          </div>
        )}

        {/* QUESTION ACTIVE */}
        {hostState.phase === "QUESTION_ACTIVE" && q && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-white/10 px-4 py-1.5 text-sm font-bold">
                {t.common.question} {q.index + 1} / {q.total}
              </span>
              <div className="flex items-center gap-4">
                <span className="rounded-full bg-violet-500/25 px-4 py-1.5 text-sm font-bold">
                  {t.host.answersCount}: {answerCountLive} / {hostState.playerCount}
                </span>
                <button
                  type="button"
                  onClick={() => send({ type: "HOST_END_QUESTION" })}
                  className="rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-bold hover:bg-white/20"
                >
                  {t.host.endQuestionNow}
                </button>
              </div>
            </div>

            <div className="rounded-3xl border border-white/15 bg-white/10 p-8 text-center backdrop-blur">
              <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full border-4 border-violet-400 bg-slate-950 text-3xl font-black text-amber-300">
                {secondsLeft}
              </div>
              <h1 className="text-3xl font-black leading-tight sm:text-4xl">{q.prompt}</h1>
              {q.imageUrl && (
                <img
                  src={q.imageUrl}
                  alt="Question"
                  className="mx-auto mt-6 max-h-64 rounded-2xl object-contain shadow-lg"
                />
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {q.options.map((opt, idx) => {
                const theme = OPTION_THEMES[idx % OPTION_THEMES.length];
                return (
                  <div
                    key={idx}
                    className={`flex items-center gap-4 rounded-2xl p-5 shadow-lg ${theme.bg}`}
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
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-2xl font-black">{q.prompt}</h2>
              <button
                type="button"
                onClick={() => send({ type: "HOST_NEXT_STEP" })}
                className="inline-flex items-center gap-2 rounded-2xl bg-violet-600 px-6 py-3 text-base font-black hover:bg-violet-500"
              >
                {q.index + 1 >= q.total ? t.host.finishGame : t.host.showLeaderboard}
                <SkipForward className="h-5 w-5" />
              </button>
            </div>

            {/* Result visualization: Word Cloud / Type Answer / Distribution Bars */}
            {result.questionType === "word_cloud" ? (
              <div className="flex min-h-[220px] flex-wrap items-center justify-center gap-3 rounded-3xl border border-white/15 bg-white/5 p-8">
                {(result.wordCloud ?? []).length === 0 ? (
                  <p className="text-slate-400">—</p>
                ) : (
                  (result.wordCloud ?? []).map((item, idx) => {
                    const maxCnt = Math.max(1, ...(result.wordCloud ?? []).map((w) => w.count));
                    const sizePx = 16 + Math.round((item.count / maxCnt) * 28);
                    return (
                      <span
                        key={idx}
                        style={{ fontSize: `${sizePx}px` }}
                        className="rounded-2xl border border-violet-400/30 bg-violet-500/20 px-4 py-1.5 font-black text-white shadow"
                      >
                        {item.word}{" "}
                        <span className="text-xs font-semibold text-amber-300">×{item.count}</span>
                      </span>
                    );
                  })
                )}
              </div>
            ) : result.questionType === "type_answer" ? (
              <div className="rounded-3xl border border-emerald-400/30 bg-emerald-500/10 p-8 text-center">
                <div className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
                  {t.host.acceptedAnswersLabel}
                </div>
                <div className="mt-4 flex flex-wrap justify-center gap-3">
                  {(result.acceptedTexts ?? []).map((txt, idx) => (
                    <span
                      key={idx}
                      className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-5 py-2.5 text-xl font-black text-white shadow-lg"
                    >
                      <CheckCircle2 className="h-5 w-5" />
                      {txt}
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 rounded-3xl border border-white/15 bg-white/5 p-6 sm:grid-cols-4">
                {q.options.map((opt, idx) => {
                  const count = result.distribution[idx] || 0;
                  const maxVal = Math.max(1, ...result.distribution);
                  const heightPct = Math.round((count / maxVal) * 100);
                  const isCorrect = result.correctIndices.includes(idx);
                  const isPoll = result.questionType === "poll";
                  const theme = OPTION_THEMES[idx % OPTION_THEMES.length];

                  return (
                    <div key={idx} className="flex flex-col items-center">
                      <div className="mb-2 text-xl font-black">{count}</div>
                      <div className="flex h-44 w-full items-end justify-center rounded-xl bg-black/25 p-2">
                        <div
                          style={{ height: `${Math.max(10, heightPct)}%` }}
                          className={`w-full rounded-lg transition-all ${theme.bar} ${
                            isCorrect ? "ring-4 ring-white" : isPoll ? "" : "opacity-60"
                          }`}
                        />
                      </div>
                      <div
                        className={`mt-3 flex items-center gap-1.5 text-center text-sm font-bold ${
                          isCorrect ? "text-emerald-300" : "text-slate-200"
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
          <div className="mx-auto w-full max-w-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-3xl font-black">{t.host.leaderboardTitle}</h2>
              <button
                type="button"
                onClick={() => send({ type: "HOST_NEXT_STEP" })}
                className="inline-flex items-center gap-2 rounded-2xl bg-violet-600 px-6 py-3 text-base font-black hover:bg-violet-500"
              >
                {t.host.nextQuestion}
                <SkipForward className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              {hostState.leaderboard.map((entry) => (
                <div
                  key={entry.playerId}
                  className="flex items-center justify-between rounded-2xl border border-white/15 bg-white/10 px-5 py-4"
                >
                  <div className="flex items-center gap-4">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-500 font-black">
                      #{entry.rank}
                    </span>
                    <span className="text-xl font-bold">{entry.nickname}</span>
                    {entry.streak >= 2 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-xs font-bold text-amber-300">
                        <Flame className="h-3.5 w-3.5" /> {entry.streak}
                      </span>
                    )}
                  </div>
                  <div className="text-2xl font-black text-amber-300">{entry.score}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* PODIUM FINAL */}
        {hostState.phase === "PODIUM_FINAL" && (
          <div className="mx-auto w-full max-w-3xl space-y-8 text-center">
            <div className="flex items-center justify-between">
              <h1 className="text-4xl font-black">{t.host.podiumTitle}</h1>
              <div className="flex items-center gap-2">
                {hostState.sessionId && (
                  <>
                    <button
                      type="button"
                      onClick={() => void downloadSessionExcelReport(hostState.sessionId)}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-500"
                    >
                      <Download className="h-4 w-4" />
                      {t.host.exportExcel}
                    </button>
                    <a
                      href={`/api/admin/sessions/${hostState.sessionId}/export`}
                      className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-bold text-white hover:bg-white/20"
                    >
                      <Download className="h-4 w-4" />
                      {t.host.exportCsv}
                    </a>
                  </>
                )}
                <Link
                  to="/admin"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2 text-sm font-bold hover:bg-white/20"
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
                const heightCls = isFirst ? "h-56 bg-amber-500/25 border-amber-300" : pos === 1 ? "h-44 bg-slate-400/20 border-slate-300" : "h-36 bg-orange-500/20 border-orange-300";
                return (
                  <div key={winner.playerId} className="flex flex-col items-center">
                    {isFirst && <Crown className="mb-2 h-10 w-10 text-amber-300" />}
                    <div className="mb-2 text-xl font-black text-white">{winner.nickname}</div>
                    <div
                      className={`flex w-full flex-col items-center justify-center rounded-t-3xl border-t-4 p-4 ${heightCls}`}
                    >
                      <div className="text-3xl font-black">#{winner.rank}</div>
                      <div className="mt-1 text-lg font-bold text-amber-200">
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
    </div>
  );
}
