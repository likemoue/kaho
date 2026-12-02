import { Link, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import { LanguageSwitcher } from "./LanguageSwitcher";

export function Navbar({ adminEmail }: { adminEmail?: string | null }) {
  const { t } = useI18n();
  const location = useLocation();
  const isAdmin = location.pathname.startsWith("/admin");

  return (
    <header className="border-b border-white/10 bg-slate-950/70 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5">
        <Link to="/" className="flex items-center gap-2.5 text-xl font-black tracking-tight text-white">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 text-lg text-white shadow-lg shadow-violet-500/30">
            K
          </span>
          <span>{t.appName}</span>
        </Link>

        <div className="flex items-center gap-3">
          {adminEmail && (
            <div className="hidden items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300 sm:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{adminEmail}</span>
            </div>
          )}

          {isAdmin ? (
            <Link
              to="/"
              className="rounded-lg border border-white/15 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-white/10"
            >
              {t.nav.joinGame}
            </Link>
          ) : (
            <Link
              to="/admin"
              className="rounded-lg border border-white/15 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-white/10"
            >
              {t.nav.admin}
            </Link>
          )}
          <LanguageSwitcher />
        </div>
      </div>
    </header>
  );
}
