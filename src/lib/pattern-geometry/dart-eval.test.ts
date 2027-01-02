import fs from "node:fs";
import { describe, it, expect } from "vitest";
import { recordCounts } from "./corpus-counts";
import { betweenFiles, readStrokes, savedSvgStrokes, svgPages } from "./corpus-strokes";
import { findDarts } from "./darts";

/**
 * How darts are drawn on the pattern corpus: `npm run dart-eval` (DART_ONLY=<name> for one file).
 * For each SVG in corpus/ it counts the darts found by how they're drawn (a V in an outline, a V
 * in an open line, or two lines) and lists a few with their depth and length, to set the limits
 * in DEFAULT_DART_OPTIONS by.
 */
const CORPUS = "corpus";
const ONLY = process.env.DART_ONLY?.toLowerCase();
/** The corpus readers work in points. */
const UNITS = 72;

describe.runIf(process.env.DART_EVAL)("darts, on the pattern corpus", () => {
  it("reports the darts found in each pattern", async () => {
    const report: string[] = [];
    const totals = { outline: 0, v: 0, lines: 0 };
    const files = fs.readdirSync(CORPUS).filter((f) => /\.svg$/i.test(f) && (!ONLY || f.toLowerCase().includes(ONLY))).sort();
    for (const file of files) {
      await betweenFiles();
      const svg = fs.readFileSync(`${CORPUS}/${file}`, "utf8");
      const pages = svgPages(svg);
      const { strokes } = pages.length > 0 ? readStrokes(pages) : savedSvgStrokes(svg);
      const lines = strokes.flatMap((s) => s.polylines);
      const darts = findDarts(lines, { unitsPerInch: UNITS });
      const count = { outline: 0, v: 0, lines: 0 };
      for (const d of darts) count[d.drawn]++;
      for (const k of ["outline", "v", "lines"] as const) totals[k] += count[k];
      recordCounts("dart", file, { same: { "darts in an outline": count.outline, "darts in an open line": count.v, "darts of two lines": count.lines } });
      const inches = (n: number) => (n / UNITS).toFixed(2);
      const sample = darts.slice(0, 3).map((d) => {
        const depth = Math.hypot(d.legs[0].x - d.legs[1].x, d.legs[0].y - d.legs[1].y);
        const length = Math.hypot(d.legs[0].x - d.point.x, d.legs[0].y - d.point.y);
        return `${d.drawn} ${inches(depth)}x${inches(length)}in`;
      });
      report.push(`${file}: ${darts.length} (outline ${count.outline}, v ${count.v}, lines ${count.lines}) ${sample.join("; ")}`);
    }
    report.push("", `totals: outline ${totals.outline}, v ${totals.v}, lines ${totals.lines}`);
    console.log(report.join("\n"));
    expect(report.length).toBeGreaterThan(0);
  }, 900000);
});
