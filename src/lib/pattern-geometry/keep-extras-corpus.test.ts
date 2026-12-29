import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { findExtrasToKeep } from "./keep-extras";
import { guessCutStyles } from "./pieces";
import { computeStrokeComponents, DEFAULT_CONNECTIVITY_OPTIONS } from "./connectivity";
import { polylineLength } from "./polygon";
import type { Stroke } from "./types";
import { recordCounts } from "./corpus-counts";
import { betweenFiles, pdfPages, readStrokes, svgPages } from "./corpus-strokes";

/**
 * What's kept with a size, on the pattern corpus: `npm run keep-eval`. The patterns aren't in the
 * repo, so this only runs when asked. For each SVG in corpus/ it takes each guessed cut style as
 * "the size" and reports its pieces, grainlines, fold marks and shared edges found, by style. It also
 * writes corpus/keep-eval/<file>-<n>.svg for each: the size in black, grainlines in red, shared
 * edges in blue and fold marks in green over the rest in grey, to check by eye.
 *
 * `KEEP_SIZE="ratio_1 1 5 5" npm run keep-eval` takes the styles with that in their name as the size.
 * `KEEP_ONLY=gloria npm run keep-eval` runs only the files with that in their name, and also reads
 * PDFs (laid out with auto stitch and processed as the import view does).
 */
const CORPUS = "corpus";
const OVERLAY = `${CORPUS}/keep-eval`;
const ONLY = process.env.KEEP_ONLY?.toLowerCase();

/** The strokes as one SVG: everything grey, the size black, and what was found in colour. */
function overlay(strokes: readonly Stroke[], sizeKeys: ReadonlySet<string>, grain: Set<string>, edges: Set<string>, folds: Set<string>): string {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const path = (s: Stroke) =>
    s.polylines.map((pl) => {
      for (const p of pl.points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
      return `M${pl.points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}${pl.closed ? "Z" : ""}`;
    }).join("");
  const draw = (color: string, width: number, pick: (s: Stroke) => boolean) =>
    `<path fill="none" stroke="${color}" stroke-width="${width}" d="${strokes.filter(pick).map(path).join("")}"/>`;
  const body = [
    draw("#bbb", 0.5, (s) => !sizeKeys.has(s.styleKey) && !grain.has(s.id) && !edges.has(s.id) && !folds.has(s.id)),
    draw("#000", 1, (s) => sizeKeys.has(s.styleKey)),
    draw("#e00", 3, (s) => grain.has(s.id)),
    draw("#06f", 3, (s) => edges.has(s.id)),
    draw("#0a0", 3, (s) => folds.has(s.id)),
  ].join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${maxX - minX} ${maxY - minY}">${body}</svg>`;
}

/** How many grainline candidates were kept or dropped and why, then the best ones that weren't dropped for being near the edge. */
function grainlineSummary(report: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const r of report) counts.set(r.slice(r.lastIndexOf(": ") + 2), (counts.get(r.slice(r.lastIndexOf(": ") + 2)) ?? 0) + 1);
  return [
    `      candidates: ${[...counts].map(([reason, n]) => `${n} ${reason}`).join(", ") || "none"}`,
    ...report.filter((r) => !r.endsWith("too near the edge")).slice(0, 10).map((r) => `      candidate ${r}`),
  ];
}

/**
 * Straight lines that touch no other line, whatever its style: grainlines are like that, and so are
 * some marks and page lines. Longest first, with their style.
 */
function isolatedStraightLines(strokes: readonly Stroke[]): { id: string; styleKey: string; length: number; angle: number }[] {
  if (strokes.length > 8000) return [];
  const together = computeStrokeComponents(strokes.map((s) => ({ ...s, styleKey: "all" })), DEFAULT_CONNECTIVITY_OPTIONS);
  const found: { id: string; styleKey: string; length: number; angle: number }[] = [];
  for (const s of strokes) {
    if ((together.get(s.id) ?? [s.id]).length > 1 || s.polylines.length !== 1) continue;
    const [{ points, closed }] = s.polylines;
    if (closed || points.length < 2) continue;
    const length = polylineLength(points, false);
    const a = points[0];
    const b = points[points.length - 1];
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 60 || chord / length < 0.985) continue;
    found.push({ id: s.id, styleKey: s.styleKey, length: Math.round(length), angle: Math.round((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) });
  }
  return found.sort((x, y) => y.length - x.length);
}

/** The report lines for one pattern, and its overlays. */
function analyse(file: string, strokes: Stroke[], dashed: Map<string, boolean>): string[] {
  const report: string[] = [];
  const styles = [...dashed].map(([key, d]) => ({ key, dashed: d }));
  const guess = guessCutStyles(strokes, styles);
  report.push(`${file}: ${strokes.length} lines, cut styles ${guess.styleKeys.length}`);
  const byId = new Map(strokes.map((s) => [s.id, s.styleKey]));
  if (ONLY) {
    const counts = new Map<string, number>();
    for (const s of strokes) counts.set(s.styleKey, (counts.get(s.styleKey) ?? 0) + 1);
    report.push("  styles (lines each):", ...[...counts].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `    ${n}x ${k}`));
  }
  if (ONLY) {
    const lone = isolatedStraightLines(strokes);
    const byStyle = new Map<string, number>();
    for (const l of lone) byStyle.set(l.styleKey, (byStyle.get(l.styleKey) ?? 0) + 1);
    report.push(
      `  lines that touch nothing, straight, 60+ long: ${lone.length}${lone.length ? ` (${[...byStyle].map(([k, n]) => `${n}x ${k.replace(/^path__/, "").slice(0, 24)}`).join("; ")})` : ""}`,
      ...lone.slice(0, 10).map((l) => `    ${l.id} ${l.styleKey.replace(/^path__/, "").slice(0, 24)} length ${l.length} angle ${l.angle}`),
    );
  }
  // KEEP_SIZE=<part of a style> takes every style with that in its name as one size (a size can be
  // drawn in more than one colour); without it, each guessed cut style is a size.
  const matching = process.env.KEEP_SIZE ? [...new Set(strokes.map((s) => s.styleKey))].filter((k) => k.includes(process.env.KEEP_SIZE!)) : [];
  const sizes = matching.length > 0 ? [matching] : guess.styleKeys.slice(0, 3).map((k) => [k]);
  const kept = { pieces: 0, grainlines: 0, folds: 0, edges: 0 };
  for (const [n, keys] of sizes.entries()) {
    const key = keys[0];
    const keySet = new Set(keys);
    const t0 = Date.now();
    const found = findExtrasToKeep(strokes, keys);
    kept.pieces += found.pieceCount;
    kept.grainlines += found.grainlineIds.length;
    kept.folds += found.foldMarkIds.length;
    kept.edges += found.sharedEdgeIds.length;
    const styleOf = (ids: string[]) => {
      const counts = new Map<string, number>();
      for (const id of ids) counts.set(byId.get(id)!, (counts.get(byId.get(id)!) ?? 0) + 1);
      return [...counts].map(([k, c]) => `${c}x ${k.replace(/^path__/, "").slice(0, 28)}`).join("; ") || "none";
    };
    report.push(
      `  size ${keys.length > 1 ? `${keys.length} styles, ` : ""}${key.slice(0, 40)}: ${found.pieceCount} pieces (${Date.now() - t0} ms)`,
      `    grainlines ${found.grainlineIds.length}: ${styleOf(found.grainlineIds)}`,
      ...(ONLY ? grainlineSummary(found.grainlineReport) : []),
      `    fold marks ${found.foldMarkIds.length}`,
      `    shared edges ${found.sharedEdgeIds.length}: ${styleOf(found.sharedEdgeIds)}`,
    );
    fs.writeFileSync(`${OVERLAY}/${file.replace(/\.(svg|pdf)$/i, "")}-${n}.svg`, overlay(strokes, keySet, new Set(found.grainlineIds), new Set(found.sharedEdgeIds), new Set(found.foldMarkIds)));
  }
  recordCounts("keep", file, { same: { "cut styles": guess.styleKeys.length, "pieces": kept.pieces, "grainlines kept": kept.grainlines, "fold marks kept": kept.folds, "shared edges kept": kept.edges } });
  return report;
}

describe.runIf(process.env.KEEP_EVAL)("what's kept with a size, on the pattern corpus", () => {
  it("reports the fold marks, grainlines and shared edges found", async () => {
    const report: string[] = [];
    fs.mkdirSync(OVERLAY, { recursive: true });
    const files = fs.readdirSync(CORPUS).sort();
    const wanted = (f: string) => !ONLY || f.toLowerCase().includes(ONLY);
    for (const file of files.filter((f) => /\.svg$/i.test(f) && wanted(f))) {
      await betweenFiles();
      const { strokes, dashed } = readStrokes(svgPages(fs.readFileSync(`${CORPUS}/${file}`, "utf8")));
      report.push(...analyse(file, strokes, dashed));
    }
    // PDFs only when asked for by name: reading them is slow.
    for (const file of files.filter((f) => ONLY && /\.pdf$/i.test(f) && wanted(f))) {
      const { strokes, dashed } = readStrokes(await pdfPages(`${CORPUS}/${file}`));
      report.push(...analyse(file, strokes, dashed));
    }
    console.log(report.join("\n"));
    expect(report.length).toBeGreaterThan(0);
  }, 600000);
});
