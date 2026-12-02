import { Link, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";
import { LanguageSwitcher } from "./LanguageSwitcher";

export function Navbar({ adminEmail }: { adminEmail?: string | null }) {
  const { t } = useI18n();
  const location = useLocation();
  const isAdmin = location.pathname.startsWith("/admin");

  return (
    <header className="sticky top-0 z-30 border-b border-[#E6DCCD] bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link
          to="/"
          className="flex items-center gap-2.5 text-xl font-extrabold tracking-tight text-[#221E1A]"
        >
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#C2592B] text-base font-extrabold text-white shadow-sm">
            K
          </span>
          <span>{t.appName}</span>
        </Link>

        <div className="flex items-center gap-2.5 sm:gap-3">
          {adminEmail && (
            <div className="hidden items-center gap-1.5 rounded-full border border-[#1D6F5A]/25 bg-[#1D6F5A]/10 px-3 py-1 text-xs font-semibold text-[#1D6F5A] sm:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{adminEmail}</span>
            </div>
          )}

          {isAdmin ? (
            <Link
              to="/"
              className="paper-lift rounded-xl border border-[#E6DCCD] bg-[#FAF6EF] px-3.5 py-2 text-xs font-semibold text-[#221E1A] hover:bg-[#F3ECE1] sm:text-sm"
            >
              {t.nav.joinGame}
            </Link>
          ) : (
            <Link
              to="/admin"
              className="paper-lift rounded-xl border border-[#E6DCCD] bg-[#FAF6EF] px-3.5 py-2 text-xs font-semibold text-[#221E1A] hover:bg-[#F3ECE1] sm:text-sm"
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
