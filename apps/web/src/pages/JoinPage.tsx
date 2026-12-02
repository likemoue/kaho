import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Hash, User } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import { Navbar } from "../components/Navbar";

export function JoinPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialPin = (searchParams.get("pin") || "").replace(/\D/g, "").slice(0, 6);
  const [pin, setPin] = useState(initialPin);
  const [roomTitle, setRoomTitle] = useState<string | null>(null);
  const [requireIdentity, setRequireIdentity] = useState(false);
  const [nickname, setNickname] = useState("");
  const [identity, setIdentity] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function verifyPin(targetPin: string) {
    setChecking(true);
    setError(null);
    try {
      const res = await fetch(`/api/rooms/${targetPin}`);
      if (!res.ok) {
        setRoomTitle(null);
        setError(t.errors.ROOM_NOT_FOUND);
        return false;
      }
      const data = (await res.json()) as {
        exists: boolean;
        quizTitle: string;
        phase: string;
        playerCount: number;
        maxPlayers: number;
        requireIdentity?: boolean;
      };
      if (!data.exists) {
        setError(t.errors.ROOM_NOT_FOUND);
        return false;
      }
      if (data.phase !== "LOBBY") {
        setError(t.errors.GAME_ALREADY_STARTED);
        return false;
      }
      if (data.playerCount >= data.maxPlayers) {
        setError(t.errors.ROOM_FULL);
        return false;
      }
      setRoomTitle(data.quizTitle);
      setRequireIdentity(Boolean(data.requireIdentity));
      return true;
    } catch {
      setError(t.common.statusError);
      return false;
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (/^\d{6}$/.test(initialPin)) {
      void verifyPin(initialPin);
    }
  }, [initialPin]);

  async function handlePinSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = pin.replace(/\D/g, "");
    if (cleaned.length !== 6) {
      setError(t.errors.ROOM_NOT_FOUND);
      return;
    }
    await verifyPin(cleaned);
  }

  function handleJoinSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = nickname.trim();
    if (trimmed.length < 2 || trimmed.length > 24) {
      setError(t.errors.NICKNAME_INVALID);
      return;
    }
    const idTrimmed = identity.trim();
    if (requireIdentity && idTrimmed.length < 2) {
      setError(t.errors.IDENTITY_REQUIRED);
      return;
    }
    sessionStorage.setItem(`kaho_nickname_${pin}`, trimmed);
    if (idTrimmed) {
      sessionStorage.setItem(`kaho_identity_${pin}`, idTrimmed);
    } else {
      sessionStorage.removeItem(`kaho_identity_${pin}`);
    }
    navigate(`/play/${pin}`, { state: { nickname: trimmed, identity: idTrimmed } });
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-950 text-white">
      <Navbar />
      <main className="mx-auto flex max-w-md flex-col items-center px-4 pt-12 pb-16">
        <div className="mb-8 text-center">
          <h1 className="text-4xl font-black tracking-tight sm:text-5xl">{t.join.title}</h1>
          <p className="mt-2 text-sm text-slate-300">{t.join.subtitle}</p>
        </div>

        <div className="w-full rounded-3xl border border-white/15 bg-white/10 p-6 shadow-2xl backdrop-blur-xl">
          {error && (
            <div className="mb-4 rounded-xl border border-rose-400/40 bg-rose-500/20 px-4 py-2.5 text-center text-sm font-medium text-rose-100">
              {error}
            </div>
          )}

          {!roomTitle ? (
            <form onSubmit={handlePinSubmit} className="space-y-4">
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  <Hash className="h-3.5 w-3.5" />
                  {t.join.pinLabel}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder={t.join.pinPlaceholder}
                  className="w-full rounded-2xl border border-white/20 bg-slate-950/70 px-4 py-4 text-center text-3xl font-black tracking-[0.25em] text-white outline-none transition focus:border-violet-400"
                />
              </div>

              <button
                type="submit"
                disabled={checking || pin.length !== 6}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 py-4 text-base font-bold text-white shadow-lg shadow-violet-600/30 transition hover:brightness-110 disabled:opacity-50"
              >
                {checking ? t.join.checkingPin : t.join.submitBtn}
                <ArrowRight className="h-5 w-5" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleJoinSubmit} className="space-y-4">
              <div className="rounded-2xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-center">
                <div className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
                  PIN #{pin}
                </div>
                <div className="mt-0.5 text-base font-bold text-white">{roomTitle}</div>
              </div>

              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                  <User className="h-3.5 w-3.5" />
                  {t.join.nicknameLabel}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  maxLength={24}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder={t.join.nicknamePlaceholder}
                  className="w-full rounded-2xl border border-white/20 bg-slate-950/70 px-4 py-3.5 text-center text-lg font-bold text-white outline-none transition focus:border-violet-400"
                />
              </div>

              {requireIdentity && (
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    {t.join.identityLabel}
                  </label>
                  <input
                    type="text"
                    required
                    value={identity}
                    onChange={(e) => setIdentity(e.target.value)}
                    placeholder={t.join.identityPlaceholder}
                    className="w-full rounded-2xl border border-white/20 bg-slate-950/70 px-4 py-3 text-center text-sm font-semibold text-white outline-none transition focus:border-violet-400"
                  />
                </div>
              )}

              <button
                type="submit"
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 py-4 text-base font-bold text-white shadow-lg shadow-emerald-600/30 transition hover:brightness-110"
              >
                {t.join.submitBtn}
                <ArrowRight className="h-5 w-5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setRoomTitle(null);
                  setError(null);
                }}
                className="w-full py-1 text-xs text-slate-300 underline"
              >
                {t.common.back}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
