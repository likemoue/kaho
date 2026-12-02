import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  ImagePlus,
  Lock,
  Play,
  Plus,
  Radio,
  Sparkles,
  Trash2,
  Edit3,
  Clock,
  Settings,
  Trophy,
} from "lucide-react";
import {
  DEFAULT_ROOM_SETTINGS,
  SAMPLE_QUIZ_CSV,
  type QuestionDTO,
  type QuestionOption,
  type QuestionType,
  type QuizDTO,
  type RoomSettings,
} from "@kaho/shared";
import { useI18n } from "../i18n/I18nContext";
import { Navbar } from "../components/Navbar";
import { compressAndUploadImage } from "../lib/imageCompress";
import {
  downloadSampleExcel,
  downloadSessionExcelReport,
  parseSpreadsheetFile,
} from "../lib/excel";

interface SessionSummary {
  id: string;
  quiz_id: string;
  quiz_title: string;
  pin: string;
  host_email: string;
  status: string;
  player_count: number;
  started_at: number;
  ended_at: number | null;
}

interface ActiveRoomSummary {
  sessionId: string;
  pin: string;
  quizTitle: string;
  hostEmail: string;
  phase: string;
  playerCount: number;
  startedAt: number;
}

const DEFAULT_OPTIONS: QuestionOption[] = [
  { text: "", isCorrect: true },
  { text: "", isCorrect: false },
  { text: "", isCorrect: false },
  { text: "", isCorrect: false },
];

export function AdminPage() {
  const { t, tf, locale } = useI18n();
  const navigate = useNavigate();

  const [email, setEmail] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [quizzes, setQuizzes] = useState<QuizDTO[]>([]);
  const [selectedQuiz, setSelectedQuiz] = useState<QuizDTO | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeRooms, setActiveRooms] = useState<ActiveRoomSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);

  // Create quiz state
  const [showNewQuiz, setShowNewQuiz] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newVisibility, setNewVisibility] = useState<"shared" | "private">("shared");
  const [quizFilter, setQuizFilter] = useState<"all" | "mine">("all");

  // Question editor state
  const [editingQuestion, setEditingQuestion] = useState<QuestionDTO | null>(null);
  const [showQuestionForm, setShowQuestionForm] = useState(false);
  const [qType, setQType] = useState<QuestionType>("multiple_choice");
  const [qPrompt, setQPrompt] = useState("");
  const [qImageUrl, setQImageUrl] = useState("");
  const [qTimeLimit, setQTimeLimit] = useState(10);
  const [qMultiplier, setQMultiplier] = useState<1 | 2>(1);
  const [qOptions, setQOptions] = useState<QuestionOption[]>(DEFAULT_OPTIONS);

  // CSV Import modal
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState("");

  async function loadDashboard(filterOverride = quizFilter) {
    setLoading(true);
    try {
      const meRes = await fetch("/api/admin/me");
      if (!meRes.ok) {
        setAuthError(t.errors.UNAUTHORIZED);
        setLoading(false);
        return;
      }
      const meData = (await meRes.json()) as { email: string };
      setEmail(meData.email);

      const [qRes, sRes, aRes] = await Promise.all([
        fetch(`/api/admin/quizzes?filter=${filterOverride}`),
        fetch("/api/admin/sessions"),
        fetch("/api/host/rooms/active"),
      ]);
      const qData = (await qRes.json()) as { quizzes: QuizDTO[] };
      const sData = (await sRes.json()) as { sessions: SessionSummary[] };
      const aData = aRes.ok
        ? ((await aRes.json()) as { activeRooms: ActiveRoomSummary[] })
        : { activeRooms: [] };
      setQuizzes(qData.quizzes || []);
      setSessions(sData.sessions || []);
      setActiveRooms(aData.activeRooms || []);
    } catch {
      setAuthError(t.common.statusError);
    } finally {
      setLoading(false);
    }
  }

  async function loadQuizDetail(quizId: string) {
    const res = await fetch(`/api/admin/quizzes/${quizId}`);
    if (res.ok) {
      const data = (await res.json()) as { quiz: QuizDTO };
      setSelectedQuiz(data.quiz);
    }
  }

  useEffect(() => {
    void loadDashboard();
  }, []);

  async function handleCreateQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const res = await fetch("/api/admin/quizzes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: newTitle.trim(),
        description: newDesc.trim(),
        visibility: newVisibility,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { quiz: QuizDTO };
      setNewTitle("");
      setNewDesc("");
      setNewVisibility("shared");
      setShowNewQuiz(false);
      await loadDashboard();
      await loadQuizDetail(data.quiz.id);
    }
  }

  async function handleDuplicateQuiz(quizId: string) {
    const res = await fetch(`/api/admin/quizzes/${quizId}/duplicate`, { method: "POST" });
    if (res.ok) {
      const data = (await res.json()) as { id: string };
      await loadDashboard();
      await loadQuizDetail(data.id);
    }
  }

  async function handleMoveQuestion(index: number, delta: -1 | 1) {
    if (!selectedQuiz?.questions) return;
    const target = index + delta;
    if (target < 0 || target >= selectedQuiz.questions.length) return;
    const reordered = [...selectedQuiz.questions];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setSelectedQuiz({ ...selectedQuiz, questions: reordered });
    await fetch(`/api/admin/quizzes/${selectedQuiz.id}/reorder`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ questionIds: reordered.map((q) => q.id) }),
    });
  }

  async function handleCreateSampleQuiz() {
    const title =
      locale === "vi" ? "Quiz Demo: Hiểu về Cloudflare & Kaho" : "Demo Quiz: Cloudflare & Kaho";
    const createRes = await fetch("/api/admin/quizzes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, description: "Sample starter quiz" }),
    });
    if (!createRes.ok) return;
    const { quiz } = (await createRes.json()) as { quiz: QuizDTO };
    await fetch(`/api/admin/quizzes/${quiz.id}/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csv: SAMPLE_QUIZ_CSV }),
    });
    await loadDashboard();
    await loadQuizDetail(quiz.id);
  }

  async function handleDeleteQuiz(quizId: string) {
    await fetch(`/api/admin/quizzes/${quizId}`, { method: "DELETE" });
    if (selectedQuiz?.id === quizId) setSelectedQuiz(null);
    await loadDashboard();
  }

  function openNewQuestionForm() {
    setEditingQuestion(null);
    setQType("multiple_choice");
    setQPrompt("");
    setQImageUrl("");
    setQTimeLimit(10);
    setQMultiplier(1);
    setQOptions(DEFAULT_OPTIONS.map((o) => ({ ...o })));
    setShowQuestionForm(true);
  }

  function openEditQuestionForm(q: QuestionDTO) {
    setEditingQuestion(q);
    setQType(q.type);
    setQPrompt(q.prompt);
    setQImageUrl(q.imageUrl || "");
    setQTimeLimit(q.timeLimitSec);
    setQMultiplier(q.pointsMultiplier);
    const opts = q.options.map((o) => ({ ...o }));
    while (q.type === "multiple_choice" && opts.length < 4) {
      opts.push({ text: "", isCorrect: false });
    }
    setQOptions(opts);
    setShowQuestionForm(true);
  }

  function handleTypeChange(nextType: QuestionType) {
    setQType(nextType);
    if (nextType === "true_false") {
      setQOptions([
        { text: locale === "vi" ? "Đúng" : "True", isCorrect: true },
        { text: locale === "vi" ? "Sai" : "False", isCorrect: false },
      ]);
    } else if (nextType === "word_cloud") {
      setQOptions([]);
    } else if (nextType === "type_answer") {
      setQOptions([
        { text: "", isCorrect: true },
        { text: "", isCorrect: true },
      ]);
    } else {
      setQOptions(DEFAULT_OPTIONS.map((o) => ({ ...o })));
    }
  }

  async function handleSaveQuestion(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedQuiz) return;

    const filteredOpts = qOptions
      .filter((o) => o.text.trim().length > 0)
      .map((o) =>
        qType === "type_answer"
          ? { text: o.text.trim(), isCorrect: true }
          : qType === "poll"
            ? { text: o.text.trim(), isCorrect: false }
            : { text: o.text.trim(), isCorrect: o.isCorrect },
      );

    const payload = {
      type: qType,
      prompt: qPrompt.trim(),
      imageUrl: qImageUrl.trim() || null,
      timeLimitSec: qTimeLimit,
      pointsMultiplier: qType === "poll" || qType === "word_cloud" ? 1 : qMultiplier,
      options: qType === "word_cloud" ? [] : filteredOpts,
    };

    const url = editingQuestion
      ? `/api/admin/quizzes/${selectedQuiz.id}/questions/${editingQuestion.id}`
      : `/api/admin/quizzes/${selectedQuiz.id}/questions`;
    const method = editingQuestion ? "PUT" : "POST";

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (res.ok) {
      setShowQuestionForm(false);
      await loadQuizDetail(selectedQuiz.id);
      await loadDashboard();
    } else {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      setBanner(err.message || t.errors.BAD_REQUEST);
    }
  }

  async function handleDeleteQuestion(qId: string) {
    if (!selectedQuiz) return;
    await fetch(`/api/admin/quizzes/${selectedQuiz.id}/questions/${qId}`, {
      method: "DELETE",
    });
    await loadQuizDetail(selectedQuiz.id);
    await loadDashboard();
  }

  async function handleImportCsv(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedQuiz || !csvText.trim()) return;
    const res = await fetch(`/api/admin/quizzes/${selectedQuiz.id}/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ csv: csvText }),
    });
    if (res.ok) {
      const data = (await res.json()) as { importedCount: number };
      setBanner(tf(t.admin.importSuccess, { count: data.importedCount }));
      setShowImport(false);
      setCsvText("");
      await loadQuizDetail(selectedQuiz.id);
      await loadDashboard();
    } else {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      setBanner(err.message || t.errors.BAD_REQUEST);
    }
  }

  function handleDownloadSampleCsv() {
    const blob = new Blob([SAMPLE_QUIZ_CSV], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "kaho-sample-quiz.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImageBlobUpload(blob: Blob) {
    setUploadingImg(true);
    try {
      const url = await compressAndUploadImage(blob);
      setQImageUrl(url);
    } catch (err) {
      setBanner(err instanceof Error ? err.message : t.errors.BAD_REQUEST);
    } finally {
      setUploadingImg(false);
    }
  }

  async function handleSpreadsheetUpload(file: File) {
    if (!selectedQuiz) return;
    try {
      const parsed = await parseSpreadsheetFile(file);
      const res = await fetch(`/api/admin/quizzes/${selectedQuiz.id}/import`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questions: parsed }),
      });
      if (res.ok) {
        const data = (await res.json()) as { importedCount: number };
        setBanner(tf(t.admin.importSuccess, { count: data.importedCount }));
        setShowImport(false);
        setCsvText("");
        await loadQuizDetail(selectedQuiz.id);
        await loadDashboard();
      } else {
        const err = (await res.json().catch(() => ({}))) as { message?: string };
        setBanner(err.message || t.errors.BAD_REQUEST);
      }
    } catch (err) {
      setBanner(err instanceof Error ? err.message : t.errors.BAD_REQUEST);
    }
  }

  async function handleUpdateQuizSettings(patch: Partial<RoomSettings>) {
    if (!selectedQuiz) return;
    const nextSettings: RoomSettings = {
      ...DEFAULT_ROOM_SETTINGS,
      ...(selectedQuiz.settings ?? {}),
      ...patch,
    };
    setSelectedQuiz({ ...selectedQuiz, settings: nextSettings });
    const res = await fetch(`/api/admin/quizzes/${selectedQuiz.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ settings: nextSettings }),
    });
    if (!res.ok) {
      await loadQuizDetail(selectedQuiz.id);
    }
  }

  async function handleDeleteSession(sessionId: string) {
    const res = await fetch(`/api/admin/sessions/${sessionId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    }
  }

  async function handleHostQuiz(quizId: string) {
    const res = await fetch("/api/host/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quizId }),
    });
    if (res.ok) {
      const data = (await res.json()) as { pin: string; hostSecret: string };
      sessionStorage.setItem(`kaho_host_secret_${data.pin}`, data.hostSecret);
      navigate(`/host/${data.pin}`);
    } else {
      const err = (await res.json().catch(() => ({}))) as { message?: string };
      setBanner(err.message || t.errors.BAD_REQUEST);
    }
  }

  if (authError) {
    return (
      <div className="min-h-screen bg-slate-950 text-white">
        <Navbar />
        <div className="mx-auto max-w-lg px-4 pt-20 text-center">
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6">
            <p className="text-lg font-semibold text-rose-300">{authError}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-slate-100">
      <Navbar adminEmail={email} />

      <main className="mx-auto max-w-6xl px-4 py-8">
        {banner && (
          <div className="mb-6 flex items-center justify-between rounded-xl border border-violet-400/30 bg-violet-500/15 px-4 py-3 text-sm text-violet-100">
            <span>{banner}</span>
            <button onClick={() => setBanner(null)} className="text-xs underline">
              {t.common.close}
            </button>
          </div>
        )}

        {activeRooms.length > 0 && (
          <section className="mb-6 rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-4 backdrop-blur">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-emerald-200">
              <Radio className="h-4 w-4 animate-pulse text-emerald-400" />
              {t.admin.activeRoomsTitle} ({activeRooms.length})
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {activeRooms.map((r) => (
                <div
                  key={r.sessionId}
                  className="flex items-center justify-between rounded-xl border border-emerald-400/25 bg-slate-950/60 px-4 py-3"
                >
                  <div>
                    <div className="text-sm font-bold text-white">
                      {r.quizTitle} <span className="text-amber-300">#{r.pin}</span>
                    </div>
                    <div className="text-xs text-slate-300">
                      {r.playerCount} {t.common.players} · {r.phase}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/host/${r.pin}`)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500"
                  >
                    {t.admin.resumeHostBtn}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left column: Quizzes list + Past sessions */}
          <div className="space-y-6 lg:col-span-5">
            <section className="rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h1 className="text-xl font-bold text-white">{t.admin.title}</h1>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleCreateSampleQuiz}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/30 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Demo
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewQuiz(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg shadow-violet-600/30 transition hover:bg-violet-500"
                  >
                    <Plus className="h-4 w-4" />
                    {t.admin.newQuizBtn}
                  </button>
                </div>
              </div>

              <div className="mb-3 flex gap-1.5 text-xs">
                {(["all", "mine"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => {
                      setQuizFilter(f);
                      void loadDashboard(f);
                    }}
                    className={`rounded-lg px-3 py-1 font-semibold transition ${
                      quizFilter === f
                        ? "bg-violet-600 text-white"
                        : "bg-white/5 text-slate-300 hover:bg-white/10"
                    }`}
                  >
                    {f === "all" ? t.admin.filterAll : t.admin.filterMine}
                  </button>
                ))}
              </div>

              {showNewQuiz && (
                <form
                  onSubmit={handleCreateQuiz}
                  className="mb-4 space-y-3 rounded-xl border border-white/15 bg-slate-900/80 p-4"
                >
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder={t.admin.quizTitle}
                    className="w-full rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-violet-400"
                  />
                  <input
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder={t.admin.quizDescription}
                    className="w-full rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-violet-400"
                  />
                  <select
                    value={newVisibility}
                    onChange={(e) =>
                      setNewVisibility(e.target.value === "private" ? "private" : "shared")
                    }
                    className="w-full rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    <option value="shared">{t.admin.visibilityShared}</option>
                    <option value="private">{t.admin.visibilityPrivate}</option>
                  </select>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewQuiz(false)}
                      className="rounded-lg px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                    >
                      {t.common.create}
                    </button>
                  </div>
                </form>
              )}

              {loading ? (
                <p className="py-6 text-center text-sm text-slate-400">{t.common.loading}</p>
              ) : quizzes.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400">{t.admin.emptyQuizzes}</p>
              ) : (
                <ul className="space-y-2.5">
                  {quizzes.map((quiz) => {
                    const active = selectedQuiz?.id === quiz.id;
                    return (
                      <li
                        key={quiz.id}
                        className={`rounded-xl border p-3.5 transition ${
                          active
                            ? "border-violet-400 bg-violet-500/15"
                            : "border-white/10 bg-slate-900/50 hover:border-white/25"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => void loadQuizDetail(quiz.id)}
                            className="flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5 font-semibold text-white">
                              {quiz.visibility === "private" && (
                                <Lock className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                              )}
                              <span>{quiz.title}</span>
                            </div>
                            <div className="mt-1 text-xs text-slate-400">
                              {quiz.questionCount ?? 0} {t.admin.questionsCount.toLowerCase()}
                            </div>
                          </button>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleHostQuiz(quiz.id)}
                              disabled={(quiz.questionCount ?? 0) === 0}
                              title={t.admin.hostNow}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Play className="h-3.5 w-3.5" />
                              {t.admin.hostNow}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDuplicateQuiz(quiz.id)}
                              title={t.admin.duplicateQuiz}
                              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                            >
                              <Copy className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteQuiz(quiz.id)}
                              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                              title={t.common.delete}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Past sessions & CSV export */}
            <section className="rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur">
              <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-white">
                <Trophy className="h-4 w-4 text-amber-400" />
                {t.admin.sessionsHistory}
              </h2>
              {sessions.length === 0 ? (
                <p className="text-xs text-slate-400">—</p>
              ) : (
                <ul className="space-y-2">
                  {sessions.slice(0, 8).map((s) => (
                    <li
                      key={s.id}
                      className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-900/50 px-3 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-white">
                          {s.quiz_title} <span className="text-violet-300">#{s.pin}</span>
                        </div>
                        <div className="text-slate-400">
                          {s.player_count} {t.common.players} ·{" "}
                          {new Date(s.started_at).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void downloadSessionExcelReport(s.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600/80 px-2.5 py-1 font-medium text-white hover:bg-emerald-500"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {t.admin.exportExcelReport}
                        </button>
                        <a
                          href={`/api/admin/sessions/${s.id}/export`}
                          className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 font-medium text-slate-200 hover:bg-white/10"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {t.admin.exportReport}
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSession(s.id)}
                          title={t.common.delete}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* Right column: Selected quiz questions editor */}
          <div className="lg:col-span-7">
            {!selectedQuiz ? (
              <div className="flex h-full min-h-[320px] items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center text-sm text-slate-400">
                {t.admin.emptyQuizzes}
              </div>
            ) : (
              <section className="rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                  <div>
                    <h2 className="text-xl font-bold text-white">{selectedQuiz.title}</h2>
                    {selectedQuiz.description && (
                      <p className="mt-0.5 text-xs text-slate-400">{selectedQuiz.description}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setShowImport(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      {t.admin.importCsvBtn}
                    </button>
                    <button
                      type="button"
                      onClick={openNewQuestionForm}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-500"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t.admin.addQuestion}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleHostQuiz(selectedQuiz.id)}
                      disabled={(selectedQuiz.questions?.length ?? 0) === 0}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {t.admin.hostNow}
                    </button>
                  </div>
                </div>

                {/* Game settings configured at quiz stage */}
                {(() => {
                  const cfg: RoomSettings = {
                    ...DEFAULT_ROOM_SETTINGS,
                    ...(selectedQuiz.settings ?? {}),
                  };
                  return (
                    <div className="mb-5 rounded-xl border border-white/10 bg-slate-900/50 p-4">
                      <div className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-violet-300">
                        <Settings className="h-3.5 w-3.5" />
                        {t.host.roomSettings}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs text-slate-200">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.countdown321}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({ countdown321: e.target.checked })
                            }
                            className="accent-violet-500"
                          />
                          {t.host.countdown321}
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.showQuestionOnPlayer}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({
                                showQuestionOnPlayer: e.target.checked,
                              })
                            }
                            className="accent-violet-500"
                          />
                          {t.host.showQuestionOnPlayer}
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.shuffleQuestions}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({
                                shuffleQuestions: e.target.checked,
                              })
                            }
                            className="accent-violet-500"
                          />
                          {t.host.shuffleQuestions}
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.shuffleOptions}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({ shuffleOptions: e.target.checked })
                            }
                            className="accent-violet-500"
                          />
                          {t.host.shuffleOptions}
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.requireIdentity}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({
                                requireIdentity: e.target.checked,
                              })
                            }
                            className="accent-violet-500"
                          />
                          {t.host.requireIdentity}
                        </label>
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.singleDeviceLock}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({
                                singleDeviceLock: e.target.checked,
                              })
                            }
                            className="accent-violet-500"
                          />
                          {t.host.singleDeviceLock}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">{t.host.autoPlayLabel}:</span>
                          <select
                            value={cfg.autoPlaySec}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({
                                autoPlaySec: Number(e.target.value),
                              })
                            }
                            className="rounded-lg border border-white/15 bg-slate-950 px-2 py-1 text-xs text-white"
                          >
                            <option value={0}>{t.host.autoPlayOff}</option>
                            <option value={3}>3s</option>
                            <option value={5}>5s</option>
                            <option value={6}>6s</option>
                            <option value={10}>10s</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* CSV Import Modal */}
                {showImport && (
                  <form
                    onSubmit={handleImportCsv}
                    className="mb-5 space-y-3 rounded-xl border border-violet-400/30 bg-slate-900/90 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">{t.admin.importCsvBtn}</span>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={downloadSampleExcel}
                          className="text-xs text-emerald-300 underline"
                        >
                          {t.admin.downloadSampleExcel}
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadSampleCsv}
                          className="text-xs text-violet-300 underline"
                        >
                          {t.admin.downloadSampleCsv}
                        </button>
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv,text/csv"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            if (file.name.toLowerCase().endsWith(".csv")) {
                              setCsvText(await file.text());
                            } else {
                              await handleSpreadsheetUpload(file);
                            }
                          }}
                          className="text-xs text-slate-300"
                        />
                      </div>
                    </div>
                    <textarea
                      rows={5}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder='prompt,type,option_a,option_b,option_c,option_d,correct,time_limit_sec,points_multiplier,image_url'
                      className="w-full rounded-lg border border-white/15 bg-slate-950 p-2.5 font-mono text-xs text-slate-100 outline-none focus:border-violet-400"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowImport(false)}
                        className="rounded-lg px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                      >
                        {t.common.cancel}
                      </button>
                      <button
                        type="submit"
                        className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                      >
                        {t.admin.importCsvBtn}
                      </button>
                    </div>
                  </form>
                )}

                {/* Question Editor Form */}
                {showQuestionForm && (
                  <form
                    onSubmit={handleSaveQuestion}
                    className="mb-5 space-y-4 rounded-xl border border-violet-400/35 bg-slate-900/90 p-4"
                  >
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs text-slate-400">
                          {t.admin.questionType}
                        </label>
                        <select
                          value={qType}
                          onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
                          className="w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-2 text-xs text-white"
                        >
                          <option value="multiple_choice">{t.admin.typeMultipleChoice}</option>
                          <option value="true_false">{t.admin.typeTrueFalse}</option>
                          <option value="multi_select">{t.admin.typeMultiSelect}</option>
                          <option value="type_answer">{t.admin.typeTypeAnswer}</option>
                          <option value="poll">{t.admin.typePoll}</option>
                          <option value="word_cloud">{t.admin.typeWordCloud}</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-slate-400">
                          {t.admin.timeLimitLabel}
                        </label>
                        <select
                          value={qTimeLimit}
                          onChange={(e) => setQTimeLimit(Number(e.target.value))}
                          className="w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-2 text-xs text-white"
                        >
                          {[5, 10, 15, 20, 30, 45, 60].map((sec) => (
                            <option key={sec} value={sec}>
                              {sec} {t.common.seconds}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-slate-400">
                          {t.admin.multiplierLabel}
                        </label>
                        <select
                          value={qMultiplier}
                          onChange={(e) => setQMultiplier(Number(e.target.value) === 2 ? 2 : 1)}
                          className="w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-2 text-xs text-white"
                        >
                          <option value={1}>{t.admin.multiplierNormal}</option>
                          <option value={2}>{t.admin.multiplierDouble}</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs text-slate-400">
                        {t.admin.promptLabel}
                      </label>
                      <input
                        type="text"
                        required
                        value={qPrompt}
                        onChange={(e) => setQPrompt(e.target.value)}
                        className="w-full rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-violet-400"
                      />
                    </div>

                    <div
                      onPaste={(e) => {
                        const imgItem = Array.from(e.clipboardData.items).find((it) =>
                          it.type.startsWith("image/"),
                        );
                        const blob = imgItem?.getAsFile();
                        if (blob) {
                          e.preventDefault();
                          void handleImageBlobUpload(blob);
                        }
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const file = e.dataTransfer.files?.[0];
                        if (file && file.type.startsWith("image/")) {
                          void handleImageBlobUpload(file);
                        }
                      }}
                      className="rounded-xl border border-dashed border-white/20 bg-slate-950/60 p-3"
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="text-xs text-slate-400">{t.admin.imageUrlLabel}</label>
                        <span className="text-[11px] text-slate-500">{t.admin.imageHelpText}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={qImageUrl}
                          onChange={(e) => setQImageUrl(e.target.value)}
                          placeholder="https://... hoặc Ctrl+V dán ảnh trực tiếp"
                          className="flex-1 rounded-lg border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-violet-400"
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/20">
                          <ImagePlus className="h-3.5 w-3.5" />
                          {uploadingImg ? t.admin.uploadingImage : t.admin.uploadImageBtn}
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) void handleImageBlobUpload(file);
                            }}
                          />
                        </label>
                      </div>
                      {qImageUrl && (
                        <div className="mt-2 flex items-center gap-3">
                          <img
                            src={qImageUrl}
                            alt="Preview"
                            className="h-16 rounded-lg border border-white/15 object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => setQImageUrl("")}
                            className="text-xs text-rose-300 underline"
                          >
                            {t.common.delete}
                          </button>
                        </div>
                      )}
                    </div>

                    {qType !== "word_cloud" && (
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        {qOptions.map((opt, idx) => (
                          <div
                            key={idx}
                            className={`flex items-center gap-2 rounded-lg border p-2 ${
                              qType !== "poll" && (opt.isCorrect || qType === "type_answer")
                                ? "border-emerald-400/50 bg-emerald-500/10"
                                : "border-white/10 bg-slate-950"
                            }`}
                          >
                            {qType !== "poll" && qType !== "type_answer" && (
                              <input
                                type="checkbox"
                                checked={opt.isCorrect}
                                onChange={(e) => {
                                  const next = [...qOptions];
                                  next[idx] = { ...next[idx], isCorrect: e.target.checked };
                                  setQOptions(next);
                                }}
                                title={t.admin.correctAnswerMark}
                                className="h-4 w-4 accent-emerald-500"
                              />
                            )}
                            <input
                              type="text"
                              required={qType === "type_answer" ? idx === 0 : idx < 2}
                              value={opt.text}
                              onChange={(e) => {
                                const next = [...qOptions];
                                next[idx] = { ...next[idx], text: e.target.value };
                                setQOptions(next);
                              }}
                              placeholder={
                                qType === "type_answer"
                                  ? `${t.host.acceptedAnswersLabel} #${idx + 1}`
                                  : `Option ${String.fromCharCode(65 + idx)}`
                              }
                              className="w-full bg-transparent text-xs text-white outline-none"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowQuestionForm(false)}
                        className="rounded-lg px-3 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                      >
                        {t.common.cancel}
                      </button>
                      <button
                        type="submit"
                        className="rounded-lg bg-violet-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
                      >
                        {t.common.save}
                      </button>
                    </div>
                  </form>
                )}

                {/* Questions list */}
                <div className="space-y-3">
                  {(selectedQuiz.questions ?? []).map((q, idx) => (
                    <div
                      key={q.id}
                      className="rounded-xl border border-white/10 bg-slate-900/60 p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                            <span className="rounded bg-violet-500/20 px-2 py-0.5 font-semibold text-violet-200">
                              #{idx + 1}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" /> {q.timeLimitSec}s
                            </span>
                            {q.pointsMultiplier === 2 && (
                              <span className="rounded bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-300">
                                2x
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 font-semibold text-white">{q.prompt}</p>
                          <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                            {q.options.map((o, i) => (
                              <div
                                key={i}
                                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs ${
                                  o.isCorrect
                                    ? "bg-emerald-500/20 text-emerald-200"
                                    : "bg-white/5 text-slate-300"
                                }`}
                              >
                                {o.isCorrect && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                                <span className="truncate">{o.text}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void handleMoveQuestion(idx, -1)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
                          >
                            <ArrowUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === (selectedQuiz.questions?.length ?? 1) - 1}
                            onClick={() => void handleMoveQuestion(idx, 1)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-30"
                          >
                            <ArrowDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditQuestionForm(q)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteQuestion(q.id)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
