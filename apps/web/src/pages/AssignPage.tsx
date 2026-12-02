import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { ArrowRight, CheckCircle2, Clock, Trophy, XCircle } from "lucide-react";
import type { PublicQuestion } from "@kaho/shared";
import { useI18n } from "../i18n/I18nContext";
import { Navbar } from "../components/Navbar";
import { OPTION_THEMES } from "../lib/answerShapes";

interface AssignInfo {
  code: string;
  quizTitle: string;
  opensAt: number;
  closesAt: number;
  status: "upcoming" | "open" | "closed";
  requireIdentity: boolean;
  questionCount: number;
  serverTime: number;
}

export function AssignPage() {
  const { code = "" } = useParams();
  const { t } = useI18n();
  const attemptKey = `kaho_assign_attempt_${code.toUpperCase()}`;

  const [info, setInfo] = useState<AssignInfo | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [nickname, setNickname] = useState("");
  const [identity, setIdentity] = useState("");
  const [attemptId, setAttemptId] = useState<string | null>(
    () => sessionStorage.getItem(attemptKey),
  );
  const [question, setQuestion] = useState<PublicQuestion | null>(null);
  const [status, setStatus] = useState<"in_progress" | "completed">("in_progress");
  const [score, setScore] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [totalQuestions, setTotalQuestions] = useState(0);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [selectedMulti, setSelectedMulti] = useState<number[]>([]);
  const [textAnswer, setTextAnswer] = useState("");
  const [lastFeedback, setLastFeedback] = useState<{
    isCorrect: boolean;
    isNeutral?: boolean;
    pointsEarned: number;
    nextQuestion: PublicQuestion | null;
    completed: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/assign/${code}`)
      .then(async (r) => {
        if (!r.ok) {
          setNotFound(true);
          return;
        }
        const data = (await r.json()) as AssignInfo;
        setInfo(data);
        setTotalQuestions(data.questionCount);
      })
      .catch(() => setNotFound(true));
  }, [code]);

  useEffect(() => {
    if (!attemptId) return;
    fetch(`/api/assign/${code}/attempt/${attemptId}`)
      .then(async (r) => {
        if (!r.ok) {
          sessionStorage.removeItem(attemptKey);
          setAttemptId(null);
          return;
        }
        const data = (await r.json()) as {
          score: number;
          correctCount: number;
          totalQuestions: number;
          status: "in_progress" | "completed";
          question: PublicQuestion | null;
        };
        setScore(data.score);
        setCorrectCount(data.correctCount);
        setTotalQuestions(data.totalQuestions);
        setStatus(data.status);
        setQuestion(data.question);
      })
      .catch(() => undefined);
  }, [attemptId, code]);

  useEffect(() => {
    if (!question || status !== "in_progress" || lastFeedback) return;
    const tick = () => {
      setSecondsLeft(Math.max(0, Math.ceil((question.endsAt - Date.now()) / 1000)));
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [question?.index, question?.endsAt, status, lastFeedback]);

  async function handleStart(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch(`/api/assign/${code}/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: nickname.trim(), identity: identity.trim() }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(err.error || t.errors.BAD_REQUEST);
      return;
    }
    const data = (await res.json()) as {
      attemptId: string;
      question: PublicQuestion;
    };
    sessionStorage.setItem(attemptKey, data.attemptId);
    setAttemptId(data.attemptId);
    setQuestion(data.question);
    setStatus("in_progress");
  }

  async function submitAnswer(payload: {
    choiceIndex?: number;
    choiceIndices?: number[];
    textAnswer?: string;
  }) {
    if (!attemptId || !question) return;
    const res = await fetch(`/api/assign/${code}/attempt/${attemptId}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionIndex: question.index, ...payload }),
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      isCorrect: boolean;
      isNeutral?: boolean;
      pointsEarned: number;
      totalScore: number;
      correctCount: number;
      completed: boolean;
      nextQuestion: PublicQuestion | null;
    };
    setScore(data.totalScore);
    setCorrectCount(data.correctCount);
    setLastFeedback({
      isCorrect: data.isCorrect,
      isNeutral: data.isNeutral,
      pointsEarned: data.pointsEarned,
      nextQuestion: data.nextQuestion,
      completed: data.completed,
    });
  }

  function goNextFromFeedback() {
    if (!lastFeedback) return;
    setSelectedMulti([]);
    setTextAnswer("");
    if (lastFeedback.completed) {
      setStatus("completed");
      setQuestion(null);
    } else {
      setQuestion(lastFeedback.nextQuestion);
    }
    setLastFeedback(null);
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-950 text-white">
      <Navbar />
      <main className="mx-auto max-w-xl px-4 py-10">
        {notFound ? (
          <div className="rounded-3xl border border-rose-500/30 bg-rose-500/10 p-8 text-center">
            {t.errors.ROOM_NOT_FOUND}
          </div>
        ) : !info ? (
          <p className="text-center text-slate-300">{t.common.loading}</p>
        ) : info.status !== "open" && !attemptId ? (
          <div className="rounded-3xl border border-amber-400/30 bg-amber-500/10 p-8 text-center">
            <Clock className="mx-auto h-12 w-12 text-amber-300" />
            <h1 className="mt-4 text-2xl font-black">{info.quizTitle}</h1>
            <p className="mt-2 text-sm text-amber-200">{t.assign.closedTitle}</p>
          </div>
        ) : status === "completed" ? (
          <div className="rounded-3xl border border-amber-400/35 bg-white/10 p-8 text-center">
            <Trophy className="mx-auto h-16 w-16 text-amber-300" />
            <h1 className="mt-4 text-3xl font-black">{t.assign.completedTitle}</h1>
            <div className="mt-4 text-4xl font-black text-amber-300">
              {score} {t.common.points}
            </div>
            <p className="mt-2 text-sm text-slate-300">
              {t.assign.correctSummary}: {correctCount} / {totalQuestions}
            </p>
          </div>
        ) : !attemptId ? (
          <form
            onSubmit={handleStart}
            className="space-y-4 rounded-3xl border border-white/15 bg-white/10 p-6 backdrop-blur"
          >
            <div className="text-center">
              <div className="text-xs font-bold uppercase tracking-wider text-violet-300">
                {t.assign.title}
              </div>
              <h1 className="mt-1 text-2xl font-black">{info.quizTitle}</h1>
              <p className="mt-1 text-xs text-slate-300">
                {info.questionCount} {t.admin.questionsCount.toLowerCase()}
              </p>
            </div>
            {error && (
              <div className="rounded-xl bg-rose-500/20 p-3 text-center text-xs text-rose-200">
                {error}
              </div>
            )}
            <input
              type="text"
              required
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder={t.join.nicknamePlaceholder}
              className="w-full rounded-2xl border border-white/20 bg-slate-950/70 px-4 py-3.5 text-center font-bold text-white outline-none"
            />
            {info.requireIdentity && (
              <input
                type="text"
                required
                value={identity}
                onChange={(e) => setIdentity(e.target.value)}
                placeholder={t.join.identityPlaceholder}
                className="w-full rounded-2xl border border-white/20 bg-slate-950/70 px-4 py-3 text-center text-sm font-semibold text-white outline-none"
              />
            )}
            <button
              type="submit"
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 py-4 text-base font-black text-white shadow-lg"
            >
              {t.assign.startBtn}
              <ArrowRight className="h-5 w-5" />
            </button>
          </form>
        ) : lastFeedback ? (
          <div className="rounded-3xl border border-white/15 bg-white/10 p-8 text-center">
            {lastFeedback.isNeutral || lastFeedback.isCorrect ? (
              <CheckCircle2 className="mx-auto h-16 w-16 text-emerald-400" />
            ) : (
              <XCircle className="mx-auto h-16 w-16 text-rose-400" />
            )}
            <h2 className="mt-4 text-2xl font-black">
              {lastFeedback.isNeutral
                ? t.play.pollRecordedTitle
                : lastFeedback.isCorrect
                  ? `${t.play.correctTitle} (+${lastFeedback.pointsEarned})`
                  : t.play.wrongTitle}
            </h2>
            <p className="mt-2 text-sm text-slate-300">
              {t.play.totalScore}: <strong className="text-amber-300">{score}</strong>
            </p>
            <button
              type="button"
              onClick={goNextFromFeedback}
              className="mt-6 rounded-2xl bg-violet-600 px-6 py-3 font-black text-white hover:bg-violet-500"
            >
              {lastFeedback.completed ? t.host.finishGame : t.host.nextQuestion}
            </button>
          </div>
        ) : question ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-5">
              <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                <span>
                  {t.common.question} {question.index + 1} / {question.total}
                </span>
                <span className="rounded-full bg-violet-500/30 px-3 py-1 text-white">
                  {secondsLeft}s
                </span>
              </div>
              <h2 className="mt-3 text-xl font-black">{question.prompt}</h2>
              {question.imageUrl && (
                <img
                  src={question.imageUrl}
                  alt="Question"
                  className="mx-auto mt-3 max-h-48 rounded-xl object-contain"
                />
              )}
            </div>

            {question.type === "type_answer" || question.type === "word_cloud" ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitAnswer({ textAnswer: textAnswer.trim() });
                }}
                className="space-y-3"
              >
                <input
                  type="text"
                  required
                  value={textAnswer}
                  onChange={(e) => setTextAnswer(e.target.value)}
                  placeholder={t.play.typeAnswerPlaceholder}
                  className="w-full rounded-2xl border border-white/20 bg-slate-950/70 px-4 py-4 text-center font-bold text-white"
                />
                <button
                  type="submit"
                  className="w-full rounded-2xl bg-violet-600 py-4 font-black text-white"
                >
                  {t.play.submitTextBtn}
                </button>
              </form>
            ) : question.type === "multi_select" ? (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {question.options.map((opt, idx) => {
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
                        className={`flex items-center gap-3 rounded-2xl p-4 text-left font-bold ${theme.bg} ${
                          active ? "ring-4 ring-white" : "opacity-80"
                        }`}
                      >
                        <span className="text-xl">{active ? "✓" : theme.shape}</span>
                        <span>{opt}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={selectedMulti.length === 0}
                  onClick={() => void submitAnswer({ choiceIndices: selectedMulti })}
                  className="w-full rounded-2xl bg-emerald-600 py-4 font-black text-white disabled:opacity-40"
                >
                  {t.play.submitMultiBtn}
                </button>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {question.options.map((opt, idx) => {
                  const theme = OPTION_THEMES[idx % OPTION_THEMES.length];
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => void submitAnswer({ choiceIndex: idx })}
                      className={`flex items-center gap-3 rounded-2xl p-4 text-left font-bold ${theme.bg} ${theme.hover}`}
                    >
                      <span className="text-xl">{theme.shape}</span>
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </main>
    </div>
  );
}
