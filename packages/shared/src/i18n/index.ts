import type { Locale } from "../types.js";
import { vi } from "./vi.js";
import { en } from "./en.js";

export const dictionaries = { vi, en } as const;

export const DEFAULT_LOCALE: Locale = "vi";

export function formatMessage(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in params ? String(params[key]) : `{${key}}`,
  );
}

export { vi, en };
export type { TranslationKeys } from "./vi.js";
