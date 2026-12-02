import { Globe } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 p-1 text-xs font-semibold backdrop-blur"
      aria-label={t.nav.language}
    >
      <Globe className="ml-1.5 h-3.5 w-3.5 text-slate-300" />
      <button
        type="button"
        onClick={() => setLocale("vi")}
        className={`rounded-full px-2.5 py-1 transition ${
          locale === "vi"
            ? "bg-violet-500 text-white shadow"
            : "text-slate-300 hover:text-white"
        }`}
      >
        VI
      </button>
      <button
        type="button"
        onClick={() => setLocale("en")}
        className={`rounded-full px-2.5 py-1 transition ${
          locale === "en"
            ? "bg-violet-500 text-white shadow"
            : "text-slate-300 hover:text-white"
        }`}
      >
        EN
      </button>
    </div>
  );
}
