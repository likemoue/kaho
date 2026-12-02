import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, Hash, User } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import { Navbar } from "../components/Navbar";
import { Footer } from "../components/Footer";

export function JoinPage() {
  const { t, locale } = useI18n();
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
    <div className="flex min-h-screen flex-col bg-[#FAF6EF] text-[#221E1A]">
      <Navbar />

      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-4 py-8 sm:px-6 sm:py-12">
        <div className="grid w-full items-center gap-8 md:grid-cols-12 md:gap-10">
          {/* Left Hero Story + Editorial Warm Paper Illustration (PC + Tablet) */}
          <div className="paper-enter space-y-5 text-center md:col-span-6 md:text-left lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#E6DCCD] bg-[#F3ECE1] px-3.5 py-1.5 text-xs font-bold text-[#C2592B]">
              <span className="h-2 w-2 rounded-full bg-[#1D6F5A]" />
              {locale === "vi" ? "350 người chơi · Kết nối tức thì" : "350 players · Instant real-time"}
            </div>

            <h1 className="text-3xl font-extrabold leading-[1.15] tracking-tight text-[#221E1A] sm:text-4xl lg:text-5xl">
              {t.join.title}
            </h1>
            <p className="mx-auto max-w-lg text-sm leading-relaxed text-[#6F655B] sm:text-base md:mx-0">
              {t.join.subtitle}
            </p>

            {/* Warm Paper Editorial Vector Illustration (hidden only on ultra-small heights if needed, shown cleanly on md+) */}
            <div className="hidden pt-2 md:block">
              <svg
                viewBox="0 0 380 205"
                className="w-full max-w-[420px] rounded-2xl border border-[#E6DCCD] bg-[#F3ECE1] shadow-sm"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <rect width="380" height="205" rx="16" fill="#F3ECE1" />
                <circle cx="328" cy="38" r="28" fill="#C2592B" fillOpacity="0.12" />
                <circle cx="48" cy="166" r="32" fill="#1D6F5A" fillOpacity="0.12" />
                <rect x="28" y="24" width="218" height="132" rx="14" fill="#FFFFFF" stroke="#E6DCCD" strokeWidth="2" />
                <rect x="44" y="40" width="90" height="10" rx="5" fill="#C2592B" fillOpacity="0.24" />
                <rect x="44" y="58" width="166" height="8" rx="4" fill="#E6DCCD" />
                <rect x="44" y="80" width="88" height="26" rx="8" fill="#DC4A3D" />
                <rect x="140" y="80" width="88" height="26" rx="8" fill="#2563EB" />
                <rect x="44" y="114" width="88" height="26" rx="8" fill="#D97706" />
                <rect x="140" y="114" width="88" height="26" rx="8" fill="#1D6F5A" />
                <rect x="226" y="72" width="124" height="104" rx="14" fill="#FFFFFF" stroke="#E6DCCD" strokeWidth="2" />
                <circle cx="288" cy="104" r="18" fill="#F3ECE1" />
                <path
                  d="M280 97h16v8a8 8 0 0 1-16 0v-8Zm-5 2h5m16 0h5m-13 14v6m-6 0h12"
                  stroke="#C2592B"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <rect x="246" y="134" width="84" height="8" rx="4" fill="#1D6F5A" fillOpacity="0.28" />
                <rect x="256" y="148" width="64" height="8" rx="4" fill="#E6DCCD" />
                <circle cx="62" cy="172" r="14" fill="#FFFFFF" stroke="#E6DCCD" strokeWidth="2" />
                <circle cx="62" cy="169" r="5" fill="#C2592B" />
                <circle cx="94" cy="172" r="14" fill="#FFFFFF" stroke="#E6DCCD" strokeWidth="2" />
                <circle cx="94" cy="169" r="5" fill="#1D6F5A" />
                <rect x="118" y="159" width="76" height="26" rx="13" fill="#C2592B" />
                <text
                  x="156"
                  y="176"
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize="11"
                  fontWeight="700"
                >
                  350 Live
                </text>
              </svg>
            </div>
          </div>

          {/* Right Join Card */}
          <div className="paper-enter md:col-span-6 lg:col-span-5">
            <div className="paper-card rounded-3xl p-6 sm:p-8">
              {error && (
                <div className="mb-5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-center text-sm font-semibold text-rose-800">
                  {error}
                </div>
              )}

              {!roomTitle ? (
                <form onSubmit={handlePinSubmit} className="space-y-5">
                  <div>
                    <label className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#6F655B]">
                      <Hash className="h-3.5 w-3.5 text-[#C2592B]" />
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
                      className="font-mono-num w-full rounded-2xl border border-[#E6DCCD] bg-[#F3ECE1] px-4 py-4 text-center text-3xl font-bold tracking-[0.25em] text-[#221E1A] placeholder-[#6F655B]/50 outline-none transition focus:border-[#C2592B] focus:bg-white"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={checking || pin.length !== 6}
                    className="paper-lift flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#C2592B] py-4 text-base font-bold text-white shadow-sm hover:bg-[#AD4B20] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {checking ? t.join.checkingPin : t.join.submitBtn}
                    <ArrowRight className="h-5 w-5" />
                  </button>
                </form>
              ) : (
                <form onSubmit={handleJoinSubmit} className="space-y-4">
                  <div className="rounded-2xl border border-[#1D6F5A]/30 bg-[#1D6F5A]/10 p-3.5 text-center">
                    <div className="font-mono-num text-xs font-bold uppercase tracking-wider text-[#1D6F5A]">
                      PIN #{pin}
                    </div>
                    <div className="mt-0.5 text-base font-extrabold text-[#221E1A]">{roomTitle}</div>
                  </div>

                  <div>
                    <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#6F655B]">
                      <User className="h-3.5 w-3.5 text-[#C2592B]" />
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
                      className="w-full rounded-2xl border border-[#E6DCCD] bg-[#F3ECE1] px-4 py-3.5 text-center text-lg font-bold text-[#221E1A] placeholder-[#6F655B]/60 outline-none transition focus:border-[#C2592B] focus:bg-white"
                    />
                  </div>

                  {requireIdentity && (
                    <div>
                      <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#6F655B]">
                        {t.join.identityLabel}
                      </label>
                      <input
                        type="text"
                        required
                        value={identity}
                        onChange={(e) => setIdentity(e.target.value)}
                        placeholder={t.join.identityPlaceholder}
                        className="w-full rounded-2xl border border-[#E6DCCD] bg-[#F3ECE1] px-4 py-3 text-center text-sm font-semibold text-[#221E1A] placeholder-[#6F655B]/60 outline-none transition focus:border-[#C2592B] focus:bg-white"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    className="paper-lift flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-[#1D6F5A] py-4 text-base font-bold text-white shadow-sm hover:bg-[#165948]"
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
                    className="w-full cursor-pointer py-1.5 text-xs font-semibold text-[#6F655B] underline hover:text-[#221E1A]"
                  >
                    {t.common.back}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
