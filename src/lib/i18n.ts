import { STORAGE_KEYS } from "@/lib/storage-keys";
// Dynamically import all JSON files in the messages directory
const modules = import.meta.glob("../../messages/*.json", { eager: true });

const translations: Record<string, any> = {};

for (const path in modules) {
  // Extract filename without extension (e.g., "../../messages/en.json" -> "en")
  const lang = path.split("/").pop()?.replace(".json", "");
  if (lang) {
    translations[lang] = (modules[path] as any).default;
  }
}

const LOCALE_NAMES: Record<string, string> = {
  cs: "Čeština",
  da: "Dansk",
  de: "Deutsch",
  en: "English",
  es: "Español",
  fi: "Suomi",
  fr: "Français",
  hu: "Magyar",
  it: "Italiano",
  "nb-NO": "Norwegian Bokmål",
  nl: "Nederlands",
  "pt-BR": "Português (Brasil)",
  sl: "Slovenščina",
  sv: "Svenska",
  ta: "தமிழ்",
  "zh-Hans": "简体中文",
};

/**
 * Returns the full display name for a language code.
 * Falls back to the uppercase code if not found.
 */
export function getLanguageName(lang: string): string {
  // Handle potential filename differences (e.g., nb_NO vs nb-NO)
  const normalized = lang.replace("_", "-");
  return LOCALE_NAMES[normalized] || lang.toUpperCase();
}

export const SUPPORTED_LANGS = Object.keys(translations).sort((a, b) => {
  // Keep English at the top, then sort others alphabetically by display name
  if (a === "en") return -1;
  if (b === "en") return 1;
  return getLanguageName(a).localeCompare(getLanguageName(b));
});

/**
 * Detects the best language to start with based on storage or browser settings.
 */
function deriveInitialLanguage(): string {
  const saved = localStorage.getItem(STORAGE_KEYS.LANGUAGE);
  if (saved && SUPPORTED_LANGS.includes(saved)) return saved;

  const browserLang = navigator.language.split("-")[0];
  return SUPPORTED_LANGS.includes(browserLang) ? browserLang : "en";
}

let currentLang = deriveInitialLanguage();

export function getLanguage() {
  return currentLang;
}

export function setLanguage(lang: string) {
  if (SUPPORTED_LANGS.includes(lang)) {
    currentLang = lang;
    localStorage.setItem(STORAGE_KEYS.LANGUAGE, lang);
  }
}

/**
 * Internal helper to resolve a nested path in a translation object.
 */
function getNestedValue(obj: any, keys: string[]): string | undefined {
  let current = obj;
  for (const key of keys) {
    if (current && typeof current === "object" && key in current) {
      current = current[key];
    } else {
      return undefined;
    }
  }
  return typeof current === "string" ? current : undefined;
}

/**
 * A simple translation helper that resolves dot-notation keys.
 */
export function t(path: string): string {
  const keys = path.split(".");
  const currentTranslation = getNestedValue(translations[currentLang], keys);

  if (currentTranslation !== undefined) return currentTranslation;

  // Fallback to English if the current language is not English and translation is missing
  if (currentLang !== "en") {
    const fallbackTranslation = getNestedValue(translations["en"], keys);
    if (fallbackTranslation !== undefined) return fallbackTranslation;
  }

  return path;
}

export type TagMap = Record<string, (text: string) => Node | string>;

/**
 * Resolves a translation and replaces <tag>content</tag> with custom elements.
 */
export function tNode(path: string, tagMap: TagMap = {}): (Node | string)[] {
  const str = t(path);
  const regex = /<(\w+)>([\s\S]*?)<\/\1>|<(\w+)\s*\/>/g;
  const result: (Node | string)[] = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(str)) !== null) {
    if (match.index > lastIndex)
      result.push(str.substring(lastIndex, match.index));

    const tagName = match[1] || match[3];
    const content = match[2] || "";

    result.push(
      tagMap[tagName] ? tagMap[tagName](content) : content || `[${tagName}]`,
    );
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < str.length) result.push(str.substring(lastIndex));
  return result;
}
