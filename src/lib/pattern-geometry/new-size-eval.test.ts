import { describe, it, expect } from "vitest";
import fs from "node:fs";
import type { SizedOutline } from "./blend-sizes";
import { gradePiece } from "./grade-sizes";
import { recordCounts } from "./corpus-counts";
import { betweenFiles, readStrokes, savedSvgStrokes, svgPages } from "./corpus-strokes";
import { bboxOf, signedArea, selfCrosses } from "./polygon";
import { guessSizes } from "./sizes";
import { sizeMarks, sizeOutlines } from "./size-outlines";
import { cornersOf, matchOutlines, notchHits } from "./match-sizes";
import type { Loop } from "./loops";
import type { Point2D } from "./types";

/**
 * Grading new sizes, on the pattern corpus: `npm run new-size-eval`. For
 * each piece of each SVG with size layers, it grades the size above the largest, then the size
 * above that from the sizes with the new one, and the same below the smallest, as adding sizes one
 * at a time does. It counts the graded outlines that cross themselves, that have different corners
 * from the size they're drawn from, or that the next size can't be matched to. Each outline that
 * crosses itself is drawn to corpus/new-size-eval/, with the sizes it's from, to look at.
 */
const CORPUS = "corpus";

const loopOf = (points: Point2D[]): Loop => ({ points, strokeIds: [], styleKeys: [], bridgedGaps: [], area: Math.abs(signedArea(points)), bbox: bboxOf(points) });

describe.runIf(process.env.NEW_SIZE_EVAL)("grading new sizes, on the pattern corpus", () => {
  it("reports how graded outlines come out", async () => {
    const report: string[] = [];
    const t = { pieces: 0, failed: 0, crossed: 0, corners: 0, unmatched: 0, notchesApprox: 0 };
    for (const file of fs.readdirSync(CORPUS).filter((f) => /\.svg$/i.test(f)).sort()) {
      await betweenFiles();
      const svg = fs.readFileSync(`${CORPUS}/${file}`, "utf8");
      const pages = svgPages(svg);
      const { strokes, dashed, layerOf } = pages.length > 0 ? readStrokes(pages) : savedSvgStrokes(svg);
      const names = [...new Set(layerOf.values())];
      const layers = guessSizes(names.map((name) => ({ id: name, name }))).map((s) => s.id);
      const before = { ...t };
      const record = () => recordCounts("new-size", file, { more: { "size layers": layers.length, "pieces graded": t.pieces - before.pieces }, less: { "new sizes that failed": t.failed - before.failed, "new sizes that cross themselves": t.crossed - before.crossed, "new sizes with different corners": t.corners - before.corners, "new sizes that can't be matched": t.unmatched - before.unmatched, "new sizes with notches placed roughly": t.notchesApprox - before.notchesApprox } });
      if (layers.length < 2) {
        record();
        continue;
      }
      const keyed = strokes.map((s) => { const l = layerOf.get(s.id); return l && layers.includes(l) ? { ...s, styleKey: `size ${l}` } : s; });
      const keys = layers.map((l) => `size ${l}`);
      const { pieces, outlineStrokeIds } = sizeOutlines(keyed, keys);
      const marks = sizeMarks(keyed, { pieces, outlineStrokeIds }, keys, (s) => !dashed.get(s.styleKey));
      report.push(`${file}: ${layers.join(", ")}`);
      pieces.forEach((p, i) => {
        if (p.outlines.length < 2) return;
        t.pieces++;
        // Sizes by their place among the pattern's sizes: this piece's own, from the layers' order.
        // The notches drawn in an outline come with it, as in the app: these are the marks to place.
        const outlines: SizedOutline[] = p.outlines.map((o) => ({ size: o.size, loop: o.loop, notches: notchHits(o.loop, o.size, marks).map((h) => h.p) }));
        const sizes = outlines.map((o) => o.size).sort((a, b) => a - b);
        const problems: string[] = [];
        for (const [end, dir] of [[sizes[sizes.length - 1], 1], [sizes[0], -1]] as const) {
          let have = [...outlines];
          for (const step of [1, 2]) {
            const label = `${dir > 0 ? "+" : "-"}${step}`;
            const value = end + step * dir;
            const graded = gradePiece(have, value);
            if (!graded || !("outline" in graded)) {
              t.failed++;
              problems.push(`${label} failed${graded && "reason" in graded ? `: ${graded.reason}` : ""}`);
              break;
            }
            if (selfCrosses(graded.outline) && !selfCrosses(graded.nearest.loop.points)) {
              t.crossed++;
              problems.push(`${label} crosses`);
              // Drawn to look at: the sizes it's from in grey, the new one in red.
              const path = (pts: readonly Point2D[]) => `M${pts.map((q) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`).join("L")}Z`;
              const box = bboxOf(graded.outline);
              fs.mkdirSync(`${CORPUS}/new-size-eval`, { recursive: true });
              fs.writeFileSync(`${CORPUS}/new-size-eval/${file.slice(0, 12)}-${i}${label}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.minX - 20} ${box.minY - 20} ${box.maxX - box.minX + 40} ${box.maxY - box.minY + 40}"><path d="${have.map((o) => path(o.loop.points)).join("")}" fill="none" stroke="#999" stroke-width="0.3"/><path d="${path(graded.outline)}" fill="none" stroke="red" stroke-width="0.3"/></svg>`);
            }
            const nc = cornersOf(graded.nearest.loop.points).length, gc = cornersOf(graded.outline).length;
            if (nc !== gc) { t.corners++; problems.push(`${label} corners ${nc}->${gc}`); }
            if (!graded.notchesMatched) t.notchesApprox++;
            const loop = loopOf(graded.outline);
            if ("reason" in matchOutlines(graded.nearest.loop, loop)) { t.unmatched++; problems.push(`${label} can't be matched to the size it's from`); }
            have = [...have, { size: value, loop, notches: graded.notches }];
          }
        }
        if (problems.length) report.push(`  piece ${i} (${p.outlines.length} sizes): ${problems.join("; ")}`);
      });
      record();
    }
    report.push("", JSON.stringify(t));
    console.log(report.join("\n"));
    expect(report.length).toBeGreaterThan(0);
  }, 900000);
});
