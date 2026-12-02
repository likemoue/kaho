import { useI18n } from "../i18n/I18nContext";

export function Footer() {
  const { t } = useI18n();

  return (
    <footer className="border-t border-[#E6DCCD] bg-[#FAF6EF]/80 py-4 text-center text-xs font-medium text-[#6F655B]">
      <div className="mx-auto max-w-6xl px-4">{t.common.footerCredit}</div>
    </footer>
  );
}
