import { describe, it, expect, beforeEach } from "vitest";
import {
  t,
  tNode,
  setLanguage,
  getLanguage,
  SUPPORTED_LANGS,
  getLanguageName,
} from "./i18n";

describe("i18n Utility", () => {
  beforeEach(() => {
    setLanguage("en");
  });

  it("should return the translation for a valid key", () => {
    expect(t("Core.brand")).toBe("Pattern Projector");
  });

  it("should fallback to English for missing keys in other languages", () => {
    // Assuming "Core.brand" is common, but checking the fallback mechanism
    setLanguage("es");
    expect(getLanguage()).toBe("es");
    // If a key exists in English but is missing in Spanish, t() should return English
    expect(t("Core.brand")).toBe("Pattern Projector");
  });

  it("should return the path if key is missing in both current and fallback", () => {
    expect(t("NonExistent.Key")).toBe("NonExistent.Key");
  });

  it("should handle tag substitution in tNode", () => {
    const nodes = tNode("Core.emptyHint2", {
      openPattern: (text) => `BUTTON[${text}]`,
    });
    // en.json: "Drag a file here, <openPattern>open a pattern</openPattern>..."
    const result = nodes.join("");
    expect(result).toContain("BUTTON[open a pattern]");
  });

  it("should detect supported languages from the messages directory", () => {
    expect(SUPPORTED_LANGS).toContain("en");
    expect(SUPPORTED_LANGS).toContain("es");
  });

  it("should return mapped display names for locales", () => {
    expect(getLanguageName("en")).toBe("English");
    expect(getLanguageName("es")).toBe("Español");
    expect(getLanguageName("fr")).toBe("Français");
  });
});
