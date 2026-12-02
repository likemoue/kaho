import { Globe } from "lucide-react";
import { useI18n } from "../i18n/I18nContext";

export function LanguageSwitcher() {
  const { locale, setLocale, t } = useI18n();

  return (
    <div
      className="inline-flex items-center gap-1 rounded-full border border-[#E6DCCD] bg-[#F3ECE1] p-1 text-xs font-semibold"
      aria-label={t.nav.language}
    >
      <Globe className="ml-1.5 h-3.5 w-3.5 text-[#6F655B]" />
      <button
        type="button"
        onClick={() => setLocale("vi")}
        className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
          locale === "vi"
            ? "bg-[#C2592B] text-white shadow-sm"
            : "text-[#6F655B] hover:text-[#221E1A]"
        }`}
      >
        VI
      </button>
      <button
        type="button"
        onClick={() => setLocale("en")}
        className={`cursor-pointer rounded-full px-2.5 py-1 transition ${
          locale === "en"
            ? "bg-[#C2592B] text-white shadow-sm"
            : "text-[#6F655B] hover:text-[#221E1A]"
        }`}
      >
        EN
      </button>
    </div>
  );
}
