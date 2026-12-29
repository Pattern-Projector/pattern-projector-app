import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { recordCounts } from "./corpus-counts";
import { cuttingTexts } from "./cut-notes.testing";

/**
 * What cutting notes read from the pattern corpus: `npm run cut-eval`. The patterns aren't in the
 * repo, so this only runs when asked. It reads the text of every SVG in corpus/ and prints, for
 * each file, the notes that were read (and the rows each gave), the fold labels, and the texts that
 * look like a note but weren't read (MISSED), so a missing word shows up. It reports and doesn't fail on what it finds.
 */
const CORPUS = "corpus";
describe.runIf(process.env.CUT_EVAL)("cutting notes on the pattern corpus", () => {
  it("reports what was read from each pattern", () => {
    const report: string[] = [];
    const files = fs.readdirSync(CORPUS).filter((f) => f.toLowerCase().endsWith(".svg")).sort();
    for (const file of files) {
      const texts = cuttingTexts(fs.readFileSync(`${CORPUS}/${file}`, "utf8"));
      report.push(file);
      if (texts.length === 0) report.push("  no cutting text");
      const seen = { read: 0, labels: 0, missed: 0 };
      for (const { text, times, reading, label, missed } of texts) {
        seen[missed ? "missed" : label ? "labels" : "read"]++;
        report.push(`  ${missed ? "MISSED" : label ? "label " : "read  "} ${String(times).padStart(3)}x  ${text.slice(0, 70)}${missed || label ? "" : `  ->  ${reading}`}`);
      }
      recordCounts("cut", file, { more: { "cutting notes read": seen.read, "fold labels read": seen.labels }, less: { "possible cutting notes missed": seen.missed } });
    }
    console.log(report.join("\n"));
    expect(files.length).toBeGreaterThan(0);
  }, 120000);
});
