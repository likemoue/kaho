import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, dictionaries, formatMessage } from "../../packages/shared/src/index.js";

describe("i18n dictionaries", () => {
  it("defaults to Vietnamese (vi)", () => {
    expect(DEFAULT_LOCALE).toBe("vi");
    expect(dictionaries.vi.join.title).toContain("Tham gia");
  });

  it("has full key parity between vi and en", () => {
    const viSections = Object.keys(dictionaries.vi).sort();
    const enSections = Object.keys(dictionaries.en).sort();
    expect(enSections).toEqual(viSections);

    for (const section of viSections as Array<keyof typeof dictionaries.vi>) {
      const viVal = dictionaries.vi[section];
      const enVal = dictionaries.en[section];
      if (typeof viVal === "object" && viVal !== null) {
        expect(Object.keys(enVal as object).sort()).toEqual(Object.keys(viVal).sort());
      }
    }
  });

  it("formats placeholders properly", () => {
    expect(formatMessage(dictionaries.vi.play.streakBanner, { count: 4 })).toBe(
      "Chuỗi 4 câu đúng liên tiếp!",
    );
    expect(formatMessage(dictionaries.en.play.streakBanner, { count: 4 })).toBe(
      "4 correct in a row!",
    );
  });
});
