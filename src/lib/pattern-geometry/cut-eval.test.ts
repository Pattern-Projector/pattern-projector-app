import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { isFoldLabel, parseCutInfo } from "./cut-notes";
import { CUT_WORDS } from "./cut-words";

/**
 * What cutting notes read from the pattern corpus: `npm run cut-eval`. The patterns aren't in the
 * repo, so this only runs when asked. It reads the text of every SVG in corpus/ and prints, for
 * each file, the notes that were read (and the rows each gave), the fold labels, and the texts that
 * look like a note but weren't read (MISSED), so a missing word shows up. It reports and doesn't fail on what it finds.
 */
const CORPUS = "corpus";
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

describe.runIf(process.env.CUT_EVAL)("cutting notes on the pattern corpus", () => {
  it("reports what was read from each pattern", () => {
    const report: string[] = [];
    const files = fs.readdirSync(CORPUS).filter((f) => f.toLowerCase().endsWith(".svg")).sort();
    for (const file of files) {
      const counts = new Map<string, number>();
      for (const text of textsOf(fs.readFileSync(`${CORPUS}/${file}`, "utf8"))) {
        if (LOOKS_LIKE_A_NOTE.test(text)) counts.set(text, (counts.get(text) ?? 0) + 1);
      }
      report.push(file);
      if (counts.size === 0) report.push("  no cutting text");
      for (const [text, n] of [...counts].sort()) {
        const rows = describeRows(text);
        report.push(`  ${rows ? "read  " : isFoldLabel(text) ? "label " : "MISSED"} ${String(n).padStart(3)}x  ${text.slice(0, 70)}${rows ? `  ->  ${rows}` : ""}`);
      }
    }
    console.log(report.join("\n"));
    expect(files.length).toBeGreaterThan(0);
  }, 120000);
});
