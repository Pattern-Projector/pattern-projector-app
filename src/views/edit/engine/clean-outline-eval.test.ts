import { describe, it, expect } from "vitest";
import fs from "node:fs";
import paper from "paper";
import { inlineStyles } from "@/worker/svg-processor";
import { cornersOf, DEFAULT_MATCH_OPTIONS, matchOutlines, scaleMatchOptions } from "@/lib/pattern-geometry/match-sizes";
import { distanceToLines } from "@/lib/pattern-geometry/near-lines";
import { bboxOf, polygonArea, samplePolyline } from "@/lib/pattern-geometry/polygon";
import type { Loop } from "@/lib/pattern-geometry/loops";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { planCleanUp } from "./clean-up";
import { cleanUpOutlines } from "./clean-up.testing";
import { giveStyleSizesLayers } from "./grade-size";
import { isOriginalLine } from "./original-lines";
import { besideOutlines, cleanOutline, flatPoints, fromOutlines, type CleanOutline } from "./clean-outline";
import { normalizeImportedStrokes, prepareSvgForPaperImport, scaleImportedSvg, unpackImportedSvgLayers } from "./io";
import { pathsInLayer } from "./piece-detect";
import { piecesFound, searchForOutlines } from "./size-order";
import { isSizeLine, outlinesToClean, sizeOutlinesOf, sizesToClean } from "./size-outlines";
import { defaultSettings, setPaperScope, settings } from "./state";

/**
 * Drawing outlines again as one line each, on the pattern corpus: `npm run outline-eval`. The
 * patterns aren't in the repo, so this only runs when asked. It opens each SVG in corpus/ as the
 * edit view does, draws every outline again, and reports: the points before and after, how far the
 * new lines stray from the ones they're drawn from (away from gaps that were filled in), how much of
 * the lines with a part taken out is on neither the new outlines nor what's left of them, and
 * whether the sizes still match each other as well. It also writes corpus/outline-eval/<file>.svg:
 * the pattern in grey, the new outlines in black, gaps in red and what's left of the lines in blue.
 *
 * `OUTLINE_ONLY=cedar npm run outline-eval` runs only the files with that in their name (or any of several, with
 * commas between), so the slow ones can run beside the rest.
 */
const CORPUS = "corpus";
const OVERLAY = `${CORPUS}/outline-eval`;
const ONLY = process.env.OUTLINE_ONLY?.toLowerCase().split(",");
const files = () => fs.readdirSync(CORPUS).filter((f) => /\.svg$/i.test(f) && (!ONLY || ONLY.some((o) => f.toLowerCase().includes(o)))).sort();
/** The most a new line may stray, in pattern units: 1/96 in. */
const MOST_STRAY = 1;
/** Close enough to a line to be on it, for lines drawn twice a little apart. */
const DRAWN_AGAIN = 8;

const options = scaleMatchOptions(DEFAULT_MATCH_OPTIONS, 96 / 72);

/** Opens an SVG as the edit view does when one is added. */
function open(file: string): paper.PaperScope {
  Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
  const scope = new paper.PaperScope();
  scope.setup(new paper.Size(1000, 1000));
  setPaperScope(scope);
  const { svg, wPx, hPx, viewBoxStr, layers } = prepareSvgForPaperImport(fs.readFileSync(`${CORPUS}/${file}`, "utf8"), [], { cleanUp: true });
  settings.patternLayers = layers;
  const doc = new DOMParser().parseFromString(inlineStyles(svg), "image/svg+xml");
  const item = scope.project.importSVG(doc.documentElement as unknown as SVGElement, { expandShapes: false });
  scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
  normalizeImportedStrokes(item, scope);
  unpackImportedSvgLayers(item, file);
  return scope;
}

const loopOf = (path: paper.Path): Loop => {
  const flat = path.clone({ insert: false }) as paper.Path;
  flat.flatten(0.25);
  const points = flat.segments.map((s) => ({ x: s.point.x, y: s.point.y }));
  return { points, strokeIds: [], styleKeys: [], bridgedGaps: [], area: polygonArea(points), bbox: bboxOf(points) };
};

/** Places along paths, every 6 units or so. */
const along = (path: paper.Path) => samplePolyline(flatPoints(path), Math.max(2, Math.ceil(path.length / 6) + 1));
/** How far places are from paths, up to an inch. */
const offFrom = (paths: readonly paper.Path[]) => distanceToLines(paths.map(flatPoints), 96);

const totals = { outlines: 0, pointsBefore: 0, pointsAfter: 0, gaps: 0, fitted: 0, strayed: 0, bent: 0, linesCut: 0, lost: 0, pairs: 0, matchedBefore: 0, matchedAfter: 0, cornersDiffer: 0, cleaned: 0, again: 0, gone: 0, foundBefore: 0, foundAfter: 0 };

function analyse(file: string): string[] {
  const t0 = Date.now();
  const scope = open(file);
  // As cleaning up does first.
  giveStyleSizesLayers();
  const report: string[] = [];
  const drawing: string[] = [];
  const gapLengths: number[] = [];
  const draw = (path: paper.PathItem, colour: string, width: number) => drawing.push(`<path d="${path.pathData}" fill="none" stroke="${colour}" stroke-width="${width}"/>`);
  let cleaning = 0;
  let box: paper.Rectangle | null = null;
  for (const layer of [...scope.project.layers]) {
    if (layer.bounds.area === 0) continue;
    box = box ? box.unite(layer.bounds) : layer.bounds;
    const { search, items } = outlinesToClean(layer, sizesToClean(() => []));
    const pieces = piecesFound(search, searchForOutlines([search])[0].outlines);
    for (const item of layer.getItems({ match: isSizeLine })) for (const p of pathsInLayer(item)) draw(p, "#bbb", 1);
    pieces.forEach((piece, i) => {
      const notes: string[] = [];
      const cleaned: { loop: Loop; clean: CleanOutline }[] = [];
      for (const { loop, size } of piece.outlines) {
        const t1 = performance.now();
        const clean = cleanOutline(loop, items);
        cleaning += performance.now() - t1;
        if (!clean) {
          notes.push(`size ${size + 1} not drawn`);
          continue;
        }
        cleaned.push({ loop, clean });
        const sources = loop.strokeIds.flatMap((id) => pathsInLayer(items.get(id)!));
        const off = offFrom(sources);
        const gapAt = (p: Point2D) => clean.gaps.some((g) => Math.hypot(p.x - (g.a.x + g.b.x) / 2, p.y - (g.a.y + g.b.y) / 2) <= 2 * g.length + 2);
        // Filled straight across, no place in a gap is further from its ends' lines than half of it.
        const bent = clean.gaps.filter((g) =>
          along(clean.path).some((p) => {
            if (Math.hypot(p.x - (g.a.x + g.b.x) / 2, p.y - (g.a.y + g.b.y) / 2) > 2 * g.length + 2 || off(p) <= g.length / 2 + MOST_STRAY) return false;
            return !clean.path.getNearestLocation(new scope.Point(p.x, p.y)).curve.isStraight();
          }),
        );
        if (bent.length) notes.push(`size ${size + 1} bends across the gaps at ${bent.map((g) => `${g.a.x.toFixed(0)},${g.a.y.toFixed(0)}`).join(" ")}`);
        totals.bent += bent.length;
        let worst = 0;
        let at: Point2D | null = null;
        for (const p of along(clean.path)) {
          const d = off(p);
          if (d > worst && !gapAt(p)) [worst, at] = [d, p];
        }
        totals.outlines++;
        totals.pointsBefore += sources.reduce((n, s) => n + s.segments.length, 0);
        totals.pointsAfter += clean.path.segments.length;
        totals.gaps += clean.gaps.length;
        for (const g of clean.gaps) gapLengths.push(g.length);
        totals.fitted += clean.fitted;
        if (worst > MOST_STRAY) {
          totals.strayed++;
          notes.push(`size ${size + 1} strays ${worst.toFixed(1)} at ${at!.x.toFixed(0)},${at!.y.toFixed(0)}`);
        }
        if (clean.fitted) notes.push(`size ${size + 1}: ${clean.fitted} of ${loop.runs?.length ?? 0} stretches fitted`);
        const area = Math.abs(clean.path.area);
        if (Math.abs(area - loop.area) > 0.01 * loop.area) notes.push(`size ${size + 1} area ${(area / loop.area).toFixed(2)} of what it was`);
        draw(clean.path, "#000", 1);
        for (const g of clean.gaps) drawing.push(`<circle cx="${(g.a.x + g.b.x) / 2}" cy="${(g.a.y + g.b.y) / 2}" r="${g.length / 2 + 4}" fill="none" stroke="red"/>`);
      }
      // What's left of the lines that were in the outlines, and whether anything's gone.

      const used = new Set(piece.outlines.flatMap((o) => o.loop.strokeIds));
      let lost = 0;
      for (const id of used) {
        const outlines = cleaned.filter((c) => c.loop.strokeIds.includes(id)).map((c) => c.clean.path);
        const offOutline = offFrom(outlines);
        const t1 = performance.now();
        const left = besideOutlines(items.get(id)!, fromOutlines(outlines));
        cleaning += performance.now() - t1;
        if (!left) continue;
        totals.linesCut++;
        left.forEach((p) => draw(p, "#06f", 2));
        const offLeft = offFrom(left);
        for (const path of pathsInLayer(items.get(id)!)) {
          for (const p of along(path)) if (offOutline(p) > DRAWN_AGAIN && offLeft(p) > MOST_STRAY) lost += 6;
        }
      }
      if (lost > 0) notes.push(`${Math.round(lost)} units of line lost`);
      totals.lost += lost;
      // Each size against the next, before and after.
      cleaned.forEach(({ loop, clean }, k) => {
        const next = cleaned[k + 1];
        const now = loopOf(clean.path);
        const corners = [cornersOf(loop.points, options).length, cornersOf(now.points, options).length];
        if (corners[0] !== corners[1]) {
          totals.cornersDiffer++;
          notes.push(`${k}: corners ${corners.join("->")}`);
        }
        if (!next) return;
        const before = !("reason" in matchOutlines(loop, next.loop, options));
        const after = !("reason" in matchOutlines(now, loopOf(next.clean.path), options));
        totals.pairs++;
        if (before) totals.matchedBefore++;
        if (after) totals.matchedAfter++;
        if (before && !after) notes.push(`${k} and ${k + 1} no longer match`);
      });
      if (notes.length) report.push(`  piece ${i}, ${piece.outlines.length} sizes: ${notes.join("; ")}`);
    });
  }
  report.push(...afterCleaningUp(scope));
  if (box) fs.writeFileSync(`${OVERLAY}/${file}`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.x} ${box.y} ${box.width} ${box.height}">${drawing.join("")}</svg>`);
  return [`${file} (${Date.now() - t0} ms, ${Math.round(cleaning)} of it cleaning)`, `  gaps: ${[2, 4, 8, 16, 1000].map((most, i, all) => `${gapLengths.filter((g) => g <= most && g > (all[i - 1] ?? 0)).length} to ${most}`).join(", ")}`, ...report];
}

/**
 * Cleans the pattern up as the app will, and checks what's in it after: every line there was is still
 * drawn (in its own size, or shared), nothing's left out of it and the old lines, the sizes match as
 * well, and doing it again finds next to nothing.
 */
function afterCleaningUp(scope: paper.PaperScope): string[] {
  const layers = [...scope.project.layers].filter((l) => l.bounds.area > 0);
  const lines = () => layers.flatMap((l) => l.getItems({ match: (i: paper.Item) => isSizeLine(i) && !isOriginalLine(i) && i.parent?.className !== "CompoundPath" }));
  const sizeOf = (i: paper.Item): string => i.data?.layer ?? "";
  const before = lines().map((i) => ({ size: sizeOf(i), paths: pathsInLayer(i) }));
  const outlines = () => layers.flatMap((l) => sizeOutlinesOf(l)).reduce((n, p) => n + p.outlines.length, 0);
  const found = outlines();
  const t0 = performance.now();
  const done = cleanUpOutlines(planCleanUp());
  const took = performance.now() - t0;
  const after = new Map<string, paper.Path[]>();
  for (const i of lines()) after.set(sizeOf(i), [...(after.get(sizeOf(i)) ?? []), ...pathsInLayer(i)]);
  const all = offFrom([...after.values()].flat());
  const near = new Map([...after].map(([size, paths]) => [size, offFrom(paths)]));
  let gone = 0;
  let from = "";
  for (const { size, paths } of before) {
    // A line on no size's layer can be drawn by any of them now.
    const off = size ? (near.get(size) ?? all) : all;
    for (const path of paths) for (const p of along(path)) if (off(p) > DRAWN_AGAIN) {
      gone += 6;
      from ||= `${size || "shared"} at ${p.x.toFixed(0)},${p.y.toFixed(0)}`;
    }
  }
  const now = outlines();
  const again = cleanUpOutlines(planCleanUp()).cleaned.reduce((n, c) => n + c.sizes, 0);
  const cleaned = done.cleaned.reduce((n, c) => n + c.sizes, 0);
  totals.cleaned += cleaned;
  totals.gone += gone;
  totals.again += again;
  totals.foundBefore += found;
  totals.foundAfter += now;
  return [`  cleaned up: ${cleaned} outlines in ${Math.round(took)} ms, ${done.unclosed.reduce((n, u) => n + u.sizes.length, 0)} not closed, ${done.skipped.length} skipped, ${again} the second time; outlines found ${found} -> ${now}; ${gone} units of line gone${from && ` (${from})`}`];
}

describe.runIf(process.env.OUTLINE_EVAL)("drawing outlines again, on the pattern corpus", () => {
  const report: string[] = [];

  it.each(process.env.OUTLINE_EVAL ? files() : [])("%s", (file) => {
    fs.mkdirSync(OVERLAY, { recursive: true });
    report.push(...analyse(file));
    expect(totals.lost).toBe(0);
  }, 300000);

  it("reports how close the new lines are to the old", () => {
    console.log([...report, "", JSON.stringify(totals)].join("\n"));
    expect(totals.outlines).toBeGreaterThan(0);
  });
});
