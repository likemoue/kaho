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
import { Footer } from "../components/Footer";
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
      <div className="flex min-h-screen flex-col bg-[#FAF6EF] text-[#221E1A]">
        <Navbar />
        <div className="mx-auto flex w-full max-w-lg flex-1 items-center justify-center px-4 text-center">
          <div className="paper-card rounded-2xl border-rose-300 bg-rose-50 p-6">
            <p className="text-lg font-bold text-rose-700">{authError}</p>
          </div>
        </div>
        <Footer />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF6EF] text-[#221E1A]">
      <Navbar adminEmail={email} />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {banner && (
          <div className="mb-6 flex items-center justify-between rounded-xl border border-[#C2592B]/30 bg-[#FDF9F3] px-4 py-3 text-sm font-medium text-[#221E1A] shadow-sm">
            <span>{banner}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="cursor-pointer text-xs font-bold text-[#C2592B] underline"
            >
              {t.common.close}
            </button>
          </div>
        )}

        {activeRooms.length > 0 && (
          <section className="paper-card mb-6 rounded-2xl border-[#1D6F5A]/30 bg-emerald-50/70 p-4">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-extrabold text-[#1D6F5A]">
              <Radio className="h-4 w-4 animate-pulse text-[#1D6F5A]" />
              {t.admin.activeRoomsTitle} ({activeRooms.length})
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {activeRooms.map((r) => (
                <div
                  key={r.sessionId}
                  className="flex items-center justify-between rounded-xl border border-[#E6DCCD] bg-white px-4 py-3 shadow-xs"
                >
                  <div>
                    <div className="text-sm font-bold text-[#221E1A]">
                      {r.quizTitle}{" "}
                      <span className="font-mono-num text-[#C2592B]">#{r.pin}</span>
                    </div>
                    <div className="text-xs text-[#6F655B]">
                      {r.playerCount} {t.common.players} · {r.phase}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/host/${r.pin}`)}
                    className="paper-lift cursor-pointer rounded-lg bg-[#1D6F5A] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#165948]"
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
            <section className="paper-card rounded-2xl p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h1 className="text-xl font-extrabold text-[#221E1A]">{t.admin.title}</h1>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleCreateSampleQuiz}
                    className="paper-lift inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E6DCCD] bg-[#F3ECE1] px-3 py-2 text-xs font-bold text-[#221E1A] hover:bg-[#E6DCCD]/60"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#C2592B]" />
                    Demo
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNewQuiz(true)}
                    className="paper-lift inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C2592B] px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#AD4B20]"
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
                    className={`cursor-pointer rounded-lg px-3 py-1.5 font-bold transition ${
                      quizFilter === f
                        ? "bg-[#C2592B] text-white"
                        : "bg-[#F3ECE1] text-[#6F655B] hover:text-[#221E1A]"
                    }`}
                  >
                    {f === "all" ? t.admin.filterAll : t.admin.filterMine}
                  </button>
                ))}
              </div>

              {showNewQuiz && (
                <form
                  onSubmit={handleCreateQuiz}
                  className="mb-4 space-y-3 rounded-xl border border-[#E6DCCD] bg-[#FAF6EF] p-4"
                >
                  <input
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder={t.admin.quizTitle}
                    className="w-full rounded-lg border border-[#E6DCCD] bg-white px-3 py-2 text-sm text-[#221E1A] outline-none focus:border-[#C2592B]"
                  />
                  <input
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder={t.admin.quizDescription}
                    className="w-full rounded-lg border border-[#E6DCCD] bg-white px-3 py-2 text-sm text-[#221E1A] outline-none focus:border-[#C2592B]"
                  />
                  <select
                    value={newVisibility}
                    onChange={(e) =>
                      setNewVisibility(e.target.value === "private" ? "private" : "shared")
                    }
                    className="w-full rounded-lg border border-[#E6DCCD] bg-white px-3 py-2 text-xs font-medium text-[#221E1A]"
                  >
                    <option value="shared">{t.admin.visibilityShared}</option>
                    <option value="private">{t.admin.visibilityPrivate}</option>
                  </select>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewQuiz(false)}
                      className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-[#6F655B] hover:bg-[#F3ECE1]"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="submit"
                      className="cursor-pointer rounded-lg bg-[#C2592B] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#AD4B20]"
                    >
                      {t.common.create}
                    </button>
                  </div>
                </form>
              )}

              {loading ? (
                <p className="py-6 text-center text-sm text-[#6F655B]">{t.common.loading}</p>
              ) : quizzes.length === 0 ? (
                <p className="py-6 text-center text-sm text-[#6F655B]">{t.admin.emptyQuizzes}</p>
              ) : (
                <ul className="space-y-2.5">
                  {quizzes.map((quiz) => {
                    const active = selectedQuiz?.id === quiz.id;
                    return (
                      <li
                        key={quiz.id}
                        className={`rounded-xl border p-3.5 transition ${
                          active
                            ? "border-[#C2592B] bg-[#FDF9F3] shadow-xs"
                            : "border-[#E6DCCD] bg-white hover:border-[#C2592B]/50"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => void loadQuizDetail(quiz.id)}
                            className="flex-1 cursor-pointer text-left"
                          >
                            <div className="flex items-center gap-1.5 font-bold text-[#221E1A]">
                              {quiz.visibility === "private" && (
                                <Lock className="h-3.5 w-3.5 shrink-0 text-[#C2592B]" />
                              )}
                              <span>{quiz.title}</span>
                            </div>
                            <div className="mt-1 text-xs text-[#6F655B]">
                              {quiz.questionCount ?? 0} {t.admin.questionsCount.toLowerCase()}
                            </div>
                          </button>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleHostQuiz(quiz.id)}
                              disabled={(quiz.questionCount ?? 0) === 0}
                              title={t.admin.hostNow}
                              className="paper-lift inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-lg bg-[#1D6F5A] px-2.5 py-1.5 text-xs font-bold text-white hover:bg-[#165948] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Play className="h-3.5 w-3.5" />
                              {t.admin.hostNow}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDuplicateQuiz(quiz.id)}
                              title={t.admin.duplicateQuiz}
                              className="cursor-pointer rounded-lg p-1.5 text-[#6F655B] transition hover:bg-[#F3ECE1] hover:text-[#221E1A]"
                            >
                              <Copy className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteQuiz(quiz.id)}
                              className="cursor-pointer rounded-lg p-1.5 text-[#6F655B] transition hover:bg-rose-50 hover:text-rose-700"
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
            <section className="paper-card rounded-2xl p-5">
              <h2 className="mb-3 flex items-center gap-2 text-base font-extrabold text-[#221E1A]">
                <Trophy className="h-4 w-4 text-[#D97706]" />
                {t.admin.sessionsHistory}
              </h2>
              {sessions.length === 0 ? (
                <p className="text-xs text-[#6F655B]">—</p>
              ) : (
                <ul className="space-y-2">
                  {sessions.slice(0, 8).map((s) => (
                    <li
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E6DCCD] bg-[#FAF6EF] px-3 py-2.5 text-xs"
                    >
                      <div>
                        <div className="font-bold text-[#221E1A]">
                          {s.quiz_title}{" "}
                          <span className="font-mono-num text-[#C2592B]">#{s.pin}</span>
                        </div>
                        <div className="text-[#6F655B]">
                          {s.player_count} {t.common.players} ·{" "}
                          {new Date(s.started_at).toLocaleString()}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void downloadSessionExcelReport(s.id)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#1D6F5A] px-2.5 py-1 font-bold text-white hover:bg-[#165948]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          {t.admin.exportExcelReport}
                        </button>
                        <a
                          href={`/api/admin/sessions/${s.id}/export`}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E6DCCD] bg-white px-2.5 py-1 font-bold text-[#221E1A] hover:bg-[#F3ECE1]"
                        >
                          <Download className="h-3.5 w-3.5 text-[#C2592B]" />
                          {t.admin.exportReport}
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSession(s.id)}
                          title={t.common.delete}
                          className="cursor-pointer rounded-lg p-1.5 text-[#6F655B] transition hover:bg-rose-50 hover:text-rose-700"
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
              <div className="flex h-full min-h-[320px] items-center justify-center rounded-2xl border-2 border-dashed border-[#E6DCCD] bg-white/60 p-8 text-center text-sm font-medium text-[#6F655B]">
                {t.admin.emptyQuizzes}
              </div>
            ) : (
              <section className="paper-card rounded-2xl p-5">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-[#E6DCCD] pb-4">
                  <div>
                    <h2 className="text-xl font-extrabold text-[#221E1A]">{selectedQuiz.title}</h2>
                    {selectedQuiz.description && (
                      <p className="mt-0.5 text-xs text-[#6F655B]">{selectedQuiz.description}</p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setShowImport(true)}
                      className="paper-lift inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#E6DCCD] bg-[#F3ECE1] px-3 py-2 text-xs font-bold text-[#221E1A] hover:bg-[#E6DCCD]/60"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5 text-[#1D6F5A]" />
                      {t.admin.importCsvBtn}
                    </button>
                    <button
                      type="button"
                      onClick={openNewQuestionForm}
                      className="paper-lift inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#C2592B] px-3 py-2 text-xs font-bold text-white hover:bg-[#AD4B20]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      {t.admin.addQuestion}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleHostQuiz(selectedQuiz.id)}
                      disabled={(selectedQuiz.questions?.length ?? 0) === 0}
                      className="paper-lift inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-xl bg-[#1D6F5A] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#165948] disabled:cursor-not-allowed disabled:opacity-40"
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
                    <div className="mb-5 rounded-xl border border-[#E6DCCD] bg-[#FAF6EF] p-4">
                      <div className="mb-2.5 flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#C2592B]">
                        <Settings className="h-3.5 w-3.5" />
                        {t.host.roomSettings}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs font-medium text-[#221E1A]">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={cfg.countdown321}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({ countdown321: e.target.checked })
                            }
                            className="h-4 w-4 accent-[#C2592B]"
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
                            className="h-4 w-4 accent-[#C2592B]"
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
                            className="h-4 w-4 accent-[#C2592B]"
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
                            className="h-4 w-4 accent-[#C2592B]"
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
                            className="h-4 w-4 accent-[#C2592B]"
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
                            className="h-4 w-4 accent-[#C2592B]"
                          />
                          {t.host.singleDeviceLock}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[#6F655B]">{t.host.autoPlayLabel}:</span>
                          <select
                            value={cfg.autoPlaySec}
                            onChange={(e) =>
                              void handleUpdateQuizSettings({
                                autoPlaySec: Number(e.target.value),
                              })
                            }
                            className="rounded-lg border border-[#E6DCCD] bg-white px-2.5 py-1 text-xs font-semibold text-[#221E1A]"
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
                    className="mb-5 space-y-3 rounded-xl border border-[#E6DCCD] bg-[#FAF6EF] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-[#221E1A]">
                        {t.admin.importCsvBtn}
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={downloadSampleExcel}
                          className="cursor-pointer text-xs font-semibold text-[#1D6F5A] underline"
                        >
                          {t.admin.downloadSampleExcel}
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadSampleCsv}
                          className="cursor-pointer text-xs font-semibold text-[#C2592B] underline"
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
                          className="text-xs text-[#6F655B]"
                        />
                      </div>
                    </div>
                    <textarea
                      rows={5}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      placeholder="prompt,type,option_a,option_b,option_c,option_d,correct,time_limit_sec,points_multiplier,image_url"
                      className="font-mono-num w-full rounded-lg border border-[#E6DCCD] bg-white p-2.5 text-xs text-[#221E1A] outline-none focus:border-[#C2592B]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowImport(false)}
                        className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-[#6F655B] hover:bg-[#F3ECE1]"
                      >
                        {t.common.cancel}
                      </button>
                      <button
                        type="submit"
                        className="cursor-pointer rounded-lg bg-[#C2592B] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#AD4B20]"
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
                    className="mb-5 space-y-4 rounded-xl border border-[#C2592B]/35 bg-[#FAF6EF] p-4"
                  >
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[#6F655B]">
                          {t.admin.questionType}
                        </label>
                        <select
                          value={qType}
                          onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
                          className="w-full rounded-lg border border-[#E6DCCD] bg-white px-2.5 py-2 text-xs font-medium text-[#221E1A]"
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
                        <label className="mb-1 block text-xs font-semibold text-[#6F655B]">
                          {t.admin.timeLimitLabel}
                        </label>
                        <select
                          value={qTimeLimit}
                          onChange={(e) => setQTimeLimit(Number(e.target.value))}
                          className="w-full rounded-lg border border-[#E6DCCD] bg-white px-2.5 py-2 text-xs font-medium text-[#221E1A]"
                        >
                          {[5, 10, 15, 20, 30, 45, 60].map((sec) => (
                            <option key={sec} value={sec}>
                              {sec} {t.common.seconds}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-[#6F655B]">
                          {t.admin.multiplierLabel}
                        </label>
                        <select
                          value={qMultiplier}
                          onChange={(e) => setQMultiplier(Number(e.target.value) === 2 ? 2 : 1)}
                          className="w-full rounded-lg border border-[#E6DCCD] bg-white px-2.5 py-2 text-xs font-medium text-[#221E1A]"
                        >
                          <option value={1}>{t.admin.multiplierNormal}</option>
                          <option value={2}>{t.admin.multiplierDouble}</option>
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#6F655B]">
                        {t.admin.promptLabel}
                      </label>
                      <input
                        type="text"
                        required
                        value={qPrompt}
                        onChange={(e) => setQPrompt(e.target.value)}
                        className="w-full rounded-lg border border-[#E6DCCD] bg-white px-3 py-2 text-sm font-medium text-[#221E1A] outline-none focus:border-[#C2592B]"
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
                      className="rounded-xl border border-dashed border-[#D6C9B6] bg-white p-3"
                    >
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="text-xs font-semibold text-[#6F655B]">
                          {t.admin.imageUrlLabel}
                        </label>
                        <span className="text-[11px] text-[#6F655B]">{t.admin.imageHelpText}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          value={qImageUrl}
                          onChange={(e) => setQImageUrl(e.target.value)}
                          placeholder="https://... hoặc Ctrl+V dán ảnh trực tiếp"
                          className="flex-1 rounded-lg border border-[#E6DCCD] bg-[#FAF6EF] px-3 py-2 text-xs text-[#221E1A] outline-none focus:border-[#C2592B]"
                        />
                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E6DCCD] bg-[#F3ECE1] px-3 py-2 text-xs font-bold text-[#221E1A] hover:bg-[#E6DCCD]/60">
                          <ImagePlus className="h-3.5 w-3.5 text-[#C2592B]" />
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
                            className="h-16 rounded-lg border border-[#E6DCCD] object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => setQImageUrl("")}
                            className="cursor-pointer text-xs font-semibold text-rose-700 underline"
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
                                ? "border-[#1D6F5A]/50 bg-emerald-50"
                                : "border-[#E6DCCD] bg-white"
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
                                className="h-4 w-4 accent-[#1D6F5A]"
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
                              className="w-full bg-transparent text-xs font-medium text-[#221E1A] outline-none"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowQuestionForm(false)}
                        className="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold text-[#6F655B] hover:bg-[#F3ECE1]"
                      >
                        {t.common.cancel}
                      </button>
                      <button
                        type="submit"
                        className="cursor-pointer rounded-lg bg-[#C2592B] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#AD4B20]"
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
                      className="rounded-xl border border-[#E6DCCD] bg-[#FAF6EF] p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#6F655B]">
                            <span className="font-mono-num rounded bg-[#C2592B]/15 px-2 py-0.5 font-bold text-[#C2592B]">
                              #{idx + 1}
                            </span>
                            <span className="font-mono-num inline-flex items-center gap-1 font-semibold">
                              <Clock className="h-3 w-3" /> {q.timeLimitSec}s
                            </span>
                            {q.pointsMultiplier === 2 && (
                              <span className="font-mono-num rounded bg-amber-100 px-2 py-0.5 font-bold text-amber-800">
                                2x
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 font-bold text-[#221E1A]">{q.prompt}</p>
                          <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                            {q.options.map((o, i) => (
                              <div
                                key={i}
                                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                                  o.isCorrect
                                    ? "border-[#1D6F5A]/30 bg-emerald-50 text-[#1D6F5A]"
                                    : "border-[#E6DCCD] bg-white text-[#6F655B]"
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
                            className="cursor-pointer rounded-lg p-1.5 text-[#6F655B] hover:bg-white hover:text-[#221E1A] disabled:opacity-30"
                          >
                            <ArrowUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === (selectedQuiz.questions?.length ?? 1) - 1}
                            onClick={() => void handleMoveQuestion(idx, 1)}
                            className="cursor-pointer rounded-lg p-1.5 text-[#6F655B] hover:bg-white hover:text-[#221E1A] disabled:opacity-30"
                          >
                            <ArrowDown className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditQuestionForm(q)}
                            className="cursor-pointer rounded-lg p-1.5 text-[#6F655B] hover:bg-white hover:text-[#221E1A]"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteQuestion(q.id)}
                            className="cursor-pointer rounded-lg p-1.5 text-[#6F655B] hover:bg-rose-50 hover:text-rose-700"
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

      <Footer />
    </div>
  );
}
