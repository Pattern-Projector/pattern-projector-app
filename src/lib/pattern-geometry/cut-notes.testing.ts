/** The texts of a corpus pattern that are about cutting, and how each is read: for the evals. */
import { isFoldLabel, parseCutInfo } from "./cut-notes";
import { CUT_WORDS } from "./cut-words";

/** Texts that look like they're about cutting, whether or not they were read: any language's cut, fold and fabric words, and counts. */
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LOOKS_LIKE_A_NOTE = new RegExp(
  `${Object.values(CUT_WORDS).flatMap((w) => [...(w.cut ?? []), ...(w.foldLabel ?? []), ...(w.onFold ?? []), ...Object.values(w.fabrics ?? {}).flat()]).map(escapeRe).join("|")}|\\d\\s*[x×]\\b|\\b[x×]\\s*\\d`,
  "iu",
);

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" };

/** The text of each <text> element, tags and entities taken out. */
function textsOf(svg: string): string[] {
  const texts: string[] = [];
  for (const match of svg.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) {
    const text = match[1].replace(/<[^>]*>/g, "").replace(/&(?:amp|lt|gt|quot|apos);/g, (e) => ENTITIES[e]).replace(/\s+/g, " ").trim();
    if (text) texts.push(text);
  }
  return texts;
}

const describeRows = (text: string) =>
  (parseCutInfo([{ text }])?.rows ?? []).map((r) => `${r.count} ${r.fabric}${r.onFold ? " on fold" : ""}`).join(" + ");

/** Each different text that's about cutting, how many there are, and how it's read. `missed` when it wasn't, though it looks like a note. */
export function cuttingTexts(svg: string): { text: string; times: number; reading: string; label: boolean; missed: boolean }[] {
  const counts = new Map<string, number>();
  for (const text of textsOf(svg)) if (LOOKS_LIKE_A_NOTE.test(text)) counts.set(text, (counts.get(text) ?? 0) + 1);
  return [...counts].sort().map(([text, times]) => {
    const rows = describeRows(text);
    const label = !rows && isFoldLabel(text);
    return { text, times, reading: rows || (label ? "a fold label" : "not a cutting note"), label, missed: !rows && !label };
  });
}
