import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { detectStitching, type PageOutline } from "@/lib/auto-stitch";
import { getPageNumbers } from "@/lib/pagination";
import { recordCounts } from "@/lib/pattern-geometry/corpus-counts";
import { pdfjsEngine } from "@/worker/pdf-engine/pdfjs-engine";

/**
 * Auto stitch against real patterns: `npm run stitch-eval`. The patterns aren't in the repo, so
 * this only runs when asked. It reads every PDF in corpus/ and compares the guess with
 * corpus/stitch-answers.json (the import view's saved settings, by file name);
 * corpus/stitch-corrections.json, if there, replaces answers that are known to be wrong.
 */
const CORPUS = "corpus";
/** Overlaps are set by eye: this close is the same. */
const MARGIN_TOLERANCE = 3;

interface Answer {
  currentPageRange: string;
  currentLineCount: number;
  currentLineDirection: string;
  currentVerticalAlignment: string;
  currentHorizontalMargin: number;
  currentVerticalMargin: number;
}

const readJson = (file: string) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});

describe.runIf(process.env.STITCH_EVAL)("auto stitch on the pattern corpus", () => {
  it("matches the saved stitch settings", async () => {
    const answers: Record<string, Answer> = { ...readJson(`${CORPUS}/stitch-answers.json`), ...readJson(`${CORPUS}/stitch-corrections.json`) };
    const report: string[] = [];
    const failed: string[] = [];
    for (const file of fs.readdirSync(CORPUS).filter((f) => f.toLowerCase().endsWith(".pdf")).sort()) {
      const want = answers[file];
      if (!want) continue;
      const doc = await pdfjsEngine.open(new Uint8Array(fs.readFileSync(`${CORPUS}/${file}`)), "pdf");
      const outlines: PageOutline[] = [];
      for (let i = 0; i < doc.pageCount; i++) outlines.push(await doc.outline(i));
      doc.close();
      const got = detectStitching(outlines);
      const pages = (range: string, lineCount: number) => getPageNumbers(range, outlines.length, lineCount).join(",");
      // One line of pages is the same layout whichever way it's said to run.
      const oneLine = got !== null && got.lineCount === 1 && want.currentLineCount === 1;
      const wrong = !got ? ["no guess"] : [
        pages(got.pageRange, got.lineCount) !== pages(want.currentPageRange, want.currentLineCount) && "pages",
        got.lineCount !== want.currentLineCount && "line count",
        got.lineDirection !== want.currentLineDirection && "order",
        got.verticalAlignment !== want.currentVerticalAlignment && "alignment",
        !oneLine && Math.abs(got.horizontalMargin - want.currentHorizontalMargin) > MARGIN_TOLERANCE && "horizontal",
        Math.abs(got.verticalMargin - want.currentVerticalMargin) > MARGIN_TOLERANCE && "vertical",
      ].filter(Boolean);
      recordCounts("stitch", file, { less: { "things wrong with the layout": wrong.length } });
      if (wrong.length) failed.push(file);
      report.push(
        `${wrong.length ? "FAIL" : "ok  "} ${file}${wrong.length ? `  (${wrong.join(", ")})` : ""}`,
        `       got  ${got ? `${got.pageRange} | ${got.lineCount} per ${got.lineDirection === "column" ? "row" : "column"} | ${got.verticalAlignment} | h ${got.horizontalMargin} v ${got.verticalMargin} | sure ${got.confidence.toFixed(2)}` : "nothing"}`,
        `       want ${want.currentPageRange} | ${want.currentLineCount} per ${want.currentLineDirection === "column" ? "row" : "column"} | ${want.currentVerticalAlignment} | h ${want.currentHorizontalMargin} v ${want.currentVerticalMargin}`,
      );
    }
    console.log(report.join("\n"));
    expect(failed).toEqual([]);
  }, 300000);
});
