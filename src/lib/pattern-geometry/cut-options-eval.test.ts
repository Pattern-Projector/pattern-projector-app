import fs from "node:fs";
import { describe, it, expect } from "vitest";
import { detectGrainlineForPiece } from "./annotations";
import { corpusSizes, pdfPages, readStrokes, savedSvgStrokes, svgPages } from "./corpus-strokes";
import { findCutOptions, groupCutOptions } from "./cut-options";
import { cutsOnSizes } from "./cut-sizes";
import { guessCutStyles } from "./pieces";
import { bboxOf } from "./polygon";
import { sizeOutlines } from "./size-outlines";
import type { Point2D } from "./types";

/**
 * Which lines are offered to cut a piece on, on the pattern corpus: `npm run cut-options-eval`
 * (CUT_OPTIONS_ONLY=<name> for some files, CUT_OPTIONS_PART=1/3 for a third of them, to run the
 * parts side by side). Few patterns have such lines, so most of what's found is
 * wrongly offered. A line drawn another way than the outline has a * by it. For each piece with any, it reports how many each size has, in groups, and draws
 * them in corpus/cut-options-eval/<file>.svg, a colour for each group, to check by eye.
 */
const CORPUS = "corpus";
const OVERLAY = `${CORPUS}/cut-options-eval`;
const ONLY = process.env.CUT_OPTIONS_ONLY?.toLowerCase();
const [PART, PARTS] = (process.env.CUT_OPTIONS_PART ?? "1/1").split("/").map(Number);
/** The corpus readers work in points. */
const UNITS = 72;
const COLOURS = ["#e00", "#06f", "#0a0", "#f80", "#a0f", "#0aa"];

const pathOf = (points: readonly Point2D[], closed: boolean) => `M${points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}${closed ? "Z" : ""}`;
const drawn = (d: string, colour: string, width: number) => `<path fill="none" stroke="${colour}" stroke-width="${width}" d="${d}"/>`;

describe.runIf(process.env.CUT_OPTIONS_EVAL)("lines to cut on, on the pattern corpus", () => {
  it("reports the lines offered on each piece", async () => {
    fs.mkdirSync(OVERLAY, { recursive: true });
    const all = fs.readdirSync(CORPUS).sort();
    // A pattern that's there as an SVG isn't read from its PDF too, which is slow.
    const files = all.filter((f) => (/\.svg$/i.test(f) || (/\.pdf$/i.test(f) && !all.includes(f.replace(/\.pdf$/i, ".svg")))) && (!ONLY || f.toLowerCase().includes(ONLY))).filter((_, i) => i % PARTS === PART - 1);
    let pieceCount = 0;
    let withLines = 0;
    for (const file of files) {
      const path = `${CORPUS}/${file}`;
      const svg = /\.svg$/i.test(file) ? fs.readFileSync(path, "utf8") : null;
      const pages = svg === null ? await pdfPages(path).catch(() => null) : svgPages(svg);
      if (pages === null) {
        console.log(`${file}: can't be read here (it has pictures in it)`);
        continue;
      }
      const read = pages.length > 0 || svg === null ? readStrokes(pages) : savedSvgStrokes(svg);
      const { strokes, sizeKeys: named, by } = corpusSizes(read);
      // Sizes can be told apart by their dashes, as the edit view does with one piece.
      const dashed = named.length < 2 ? guessCutStyles(strokes, [...read.dashed].map(([key, d]) => ({ key, dashed: d })), undefined, true).styleKeys : [];
      const sizeKeys = dashed.length > 1 ? dashed : named;
      const started = Date.now();
      const { pieces } = sizeOutlines(strokes, sizeKeys);
      const layers: string[] = [];
      const lines: string[] = [];
      for (const [i, piece] of pieces.entries()) {
        // The app knows each piece's grainline.
        const boundary = piece.outlines[0].loop;
        const grainline = detectGrainlineForPiece({ id: "", boundary, outlines: piece.outlines.map((o) => o.loop) }, strokes, [], new Set(boundary.strokeIds));
        const skip = new Set(grainline ? [grainline.strokeId] : []);
        const each = piece.outlines.map(({ size, loop }) => {
          const options = findCutOptions(strokes.filter((s) => s.styleKey === sizeKeys[size] || !sizeKeys.includes(s.styleKey)), loop.points, loop.styleKeys, { unitsPerInch: UNITS, skip });
          const groups = groupCutOptions(options, loop.points, UNITS);
          groups.forEach((g, n) => layers.push(drawn(g.map((o) => pathOf(options[o].points, false)).join(""), COLOURS[n % COLOURS.length], 5)));
          return { size, loop, options, groups: groups.map((g) => g.map((o) => `${Math.round(options[o].share * 100)}%${options[o].asOutline ? "" : "*"}`).join("+")) };
        });
        layers.unshift(drawn(piece.outlines.map((o) => pathOf(o.loop.points, true)).join(""), "#000", 1.5));
        if (each.every((e) => e.groups.length === 0)) continue;
        const { bbox } = piece.outlines[0].loop;
        layers.push(`<text x="${bbox.minX}" y="${bbox.minY + 40}" font-size="50" fill="#f0f">${i}</text>`);
        // How many sizes each line was found on, and the share it cuts off on the largest and smallest of them.
        const sized = piece.outlines.length < 2 ? [] : cutsOnSizes(each, UNITS).map((cuts) => {
          const on = cuts.filter((c) => c !== null);
          return `${on.length}/${cuts.length} ${Math.round(on[0].share * 100)}-${Math.round(on[on.length - 1].share * 100)}%`;
        });
        if (sized.length > 0) lines.push(`  piece ${i} on its sizes: ${sized.join(", ")}`);
        lines.push(`  piece ${i}: ${each.map((e) => `size ${e.size + 1} (${e.groups.join(" | ")})`).join(", ")}`);
      }
      pieceCount += pieces.length;
      withLines += lines.filter((l) => !l.includes("on its sizes")).length;
      console.log(`${file}: ${sizeKeys.length} sizes by ${by}, ${pieces.length} pieces, ${lines.length} with lines (${Date.now() - started} ms)\n${lines.join("\n")}`);
      if (lines.length === 0) continue;
      const box = bboxOf(strokes.flatMap((s) => s.polylines.flatMap((l) => l.points)));
      const grey = drawn(strokes.flatMap((s) => s.polylines.map((l) => pathOf(l.points, l.closed))).join(""), "#bbb", 0.7);
      fs.writeFileSync(
        `${OVERLAY}/${file.replace(/\.(svg|pdf)$/i, "")}.svg`,
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.minX - 40} ${box.minY - 40} ${box.maxX - box.minX + 80} ${box.maxY - box.minY + 80}">${grey}${layers.join("")}</svg>`,
      );
    }
    console.log(`${withLines} of ${pieceCount} pieces have lines offered`);
    expect(files.length).toBeGreaterThan(0);
  }, 900000);
});
