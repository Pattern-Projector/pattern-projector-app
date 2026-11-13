// English only for now. Translations were taken out until the app's text settles; they're in git
// history to bring back.
import en from "../../messages/en.json";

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
  return getNestedValue(en, path.split(".")) ?? path;
}

/**
 * A count in words: "1 path", "4 paths". The string has a form for each plural category the
 * language uses ("one", "few", "many", "other"; "other" is the fallback), with {n} for the number.
 */
export function tCount(path: string, n: number): string {
  const category = new Intl.PluralRules("en").select(n);
  const keys = path.split(".");
  const text = getNestedValue(en, [...keys, category]) ?? getNestedValue(en, [...keys, "other"]) ?? path;
  return text.replace("{n}", String(n));
}

type TagMap = Record<string, (text: string) => Node | string>;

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
