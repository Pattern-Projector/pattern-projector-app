import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { detectGrainlineForPiece } from "./annotations";
import { recordCounts } from "./corpus-counts";
import { betweenFiles, readStrokes, savedSvgStrokes, sizedPieces, svgPages } from "./corpus-strokes";
import { findCutOptions } from "./cut-options";
import { findDarts } from "./darts";
import { gradePiece } from "./grade-sizes";
import { findExtrasToKeep } from "./keep-extras";
import { notchesOn } from "./match-sizes";
import { dartsInPiece } from "./piece-darts";
import { bboxOf, pointInPolygon, polygonCentroid } from "./polygon";
import { boxOf, drawn, measured, placeOf, reviewFiles, simpler, writeReview, type ReviewItem, type ReviewPiece } from "./review-pictures";
import { sizeMarks } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

/**
 * What's found on each piece of the pattern corpus, for Courtney to say what's right: `npm run review` runs this and shows it.
 * It writes corpus-review/pieces/<file>.json with the pieces, their sizes, darts, notches, grainlines and folds, the lines to cut
 * on, and new sizes. Darts and marks are looked for in one size of a piece, the middle one, as the rest have the same.
 * `REVIEW_PART=1/3` does a third of the patterns, to run the parts side by side.
 */
const CORPUS = "corpus";
/** The corpus readers work in points. */
const UNITS = 72;
/** Clean up works in pattern units, 96 to the inch. */
const TO_PATTERN = 96 / 72;
/** A piece smaller than this one way, in inches, has no room for a dart. */
const LEAST_PIECE = 2;
/** Darts whose points are this close, in inches, are the same one. */
const SAME_DART = 0.25;
/** How much is drawn round a piece, in inches. */
const ROUND = 0.5;

type Dart = [Point2D, Point2D, Point2D];
const scaled = (p: Point2D, by: number): Point2D => ({ x: p.x * by, y: p.y * by });

/**
 * The darts on a piece, each from the end of one leg, by its point, to the end of the other: what the dart tools find in its
 * lines, and what's found once it's cleaned up. `unsure` when one is found only one of those ways.
 */
function dartsOf(outline: readonly Point2D[], lines: readonly Stroke[], inside: readonly Stroke[]) {
  const asPoints = ({ legs: [a, b], point }: ReturnType<typeof findDarts>[number]): Dart => [a, point, b];
  const byTools = findDarts(lines.flatMap((s) => s.polylines), { unitsPerInch: UNITS }).map(asPoints);
  const byCleanUp = [
    ...findDarts([{ points: outline, closed: true }], { unitsPerInch: UNITS }).map(asPoints),
    ...dartsInPiece(
      outline.map((p) => scaled(p, TO_PATTERN)),
      inside.map((s) => ({ ...s, polylines: s.polylines.map((l) => ({ ...l, points: l.points.map((p) => scaled(p, TO_PATTERN)) })) })),
    ).map(({ points: [a, tip, b] }): Dart => [scaled(a, 1 / TO_PATTERN), scaled(tip, 1 / TO_PATTERN), scaled(b, 1 / TO_PATTERN)]),
  ];
  const same = (a: Dart, b: Dart) => Math.hypot(a[1].x - b[1].x, a[1].y - b[1].y) <= SAME_DART * UNITS;
  const alone = byCleanUp.filter((d) => !byTools.some((t) => same(t, d)));
  const darts = [...byTools];
  for (const d of alone) if (!darts.some((k) => same(k, d))) darts.push(d);
  return { darts, byTools: byTools.length, byCleanUp: byCleanUp.length, unsure: alone.length > 0 || byTools.some((t) => !byCleanUp.some((d) => same(t, d))) };
}

const dartItem = ([a, tip, b]: Dart): ReviewItem => ({ at: placeOf(tip), ends: [placeOf(a), placeOf(b)], d: drawn({ points: [a, tip, b], closed: true }) });
/** A line found, placed by its middle. */
const lineItem = (points: readonly Point2D[], d: string): ReviewItem => {
  const line = simpler(points).map(placeOf);
  const { minX, minY, maxX, maxY } = bboxOf(points);
  return { at: placeOf({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }), ends: [line[0], line[line.length - 1]], line, d };
};
const outlineItem = (points: readonly Point2D[], key: string): ReviewItem => ({ key, ends: measured(points), d: drawn({ points, closed: true }) });

function reviewOf(file: string) {
  const svg = fs.readFileSync(`${CORPUS}/${file}`, "utf8");
  const pages = svgPages(svg);
  const read = pages.length > 0 ? readStrokes(pages) : savedSvgStrokes(svg);
  const { strokes, sizeKeys, by, pieces: found, outlineStrokeIds } = sizedPieces(read);
  const boxes = new Map(strokes.map((s) => [s, bboxOf(s.polylines.flatMap((l) => l.points))]));
  const marks = sizeMarks(strokes, { pieces: found, outlineStrokeIds }, sizeKeys, (s) => !read.dashed.get(s.styleKey));
  const folds = new Map<number, Set<string>>();
  const foldsOf = (size: number) => folds.get(size) ?? folds.set(size, new Set(findExtrasToKeep(strokes, [sizeKeys[size]]).foldMarkIds)).get(size)!;
  const nameOf = (size: number) => (by === "layer" && sizeKeys[size].startsWith("size ") ? sizeKeys[size].replace(/^(size\s+)+/i, "") : `${size + 1}`);

  const pieces: Parameters<typeof writeReview>[2]["pieces"] = [];
  const kinds: Record<string, ReviewPiece[]> = { pieces: [], sizes: [], darts: [], notches: [], grain: [], "cut-lines": [], "new-sizes": [] };
  const counts = { byTools: 0, byCleanUp: 0 };
  const all = strokes.flatMap((s) => s.polylines);
  if (all.length > 0) {
    kinds.pieces.push({
      box: boxOf(all.flatMap((l) => l.points)),
      lines: all.map(drawn).join(""),
      // Placed and measured by its largest size, with every size drawn: the others' lines would look left out.
      items: found.map(({ outlines }) => {
        const [{ loop }] = outlines;
        return { at: placeOf(polygonCentroid(loop.points)), ends: measured(loop.points), line: [...simpler(loop.points), loop.points[0]].map(placeOf), d: outlines.map((o) => drawn({ points: o.loop.points, closed: true })).join("") };
      }),
    });
  }
  for (const { outlines, missing } of found) {
    const { loop, size } = outlines[Math.floor(outlines.length / 2)];
    const { minX, minY, maxX, maxY } = loop.bbox;
    if (Math.min(maxX - minX, maxY - minY) < LEAST_PIECE * UNITS) continue;
    const pad = ROUND * UNITS;
    const near = strokes.filter((s) => {
      const b = boxes.get(s)!;
      return b.minX >= minX - pad && b.minY >= minY - pad && b.maxX <= maxX + pad && b.maxY <= maxY + pad;
    });
    const onOutline = new Set(loop.strokeIds);
    const ofSize = near.filter((s) => s.styleKey === sizeKeys[size] || !sizeKeys.includes(s.styleKey));
    const inside = ofSize.filter((s) => !onOutline.has(s.id) && s.polylines.some((l) => l.points.some((p) => pointInPolygon(p, loop.points))));
    const own = [...ofSize.filter((s) => onOutline.has(s.id)), ...inside];
    const kept = new Set(own);
    const piece = pieces.length;
    pieces.push({
      box: boxOf(loop.points),
      size: sizeKeys.length > 1 ? `size ${nameOf(size)}, ${size + 1} of ${sizeKeys.length}` : "",
      outline: drawn({ points: loop.points, closed: true }),
      lines: own.flatMap((s) => s.polylines.map(drawn)).join(""),
      others: near.filter((s) => !kept.has(s)).flatMap((s) => s.polylines.map(drawn)).join(""),
    });

    const { darts, byTools, byCleanUp, unsure } = dartsOf(loop.points, own, inside);
    counts.byTools += byTools;
    counts.byCleanUp += byCleanUp;
    kinds.darts.push({ piece, unsure, items: darts.map(dartItem) });
    kinds.notches.push({ piece, items: notchesOn(loop, size, marks).map((p) => ({ at: placeOf(p), ends: [placeOf(p)] })) });

    const grainline = detectGrainlineForPiece({ id: "", boundary: loop, outlines: outlines.map((o) => o.loop) }, strokes, [], onOutline);
    const foldIds = foldsOf(size);
    const foldItems = inside.filter((s) => foldIds.has(s.id)).map((s) => lineItem(s.polylines.flatMap((l) => l.points), s.polylines.map(drawn).join("")));
    kinds.grain.push({ piece, items: [...(grainline ? [lineItem([grainline.start, grainline.end], drawn({ points: [grainline.start, grainline.end], closed: false }))] : []), ...foldItems] });

    const cuts = findCutOptions(ofSize, loop.points, loop.styleKeys, { unitsPerInch: UNITS, skip: new Set(grainline ? [grainline.strokeId] : []) });
    kinds["cut-lines"].push({ piece, items: cuts.map((c) => lineItem(c.points, drawn({ points: c.points, closed: false }))) });

    if (sizeKeys.length < 2) continue;
    const inOrder = [...outlines].sort((a, b) => a.size - b.size);
    const says = missing.length > 3 ? `No outline for ${missing.length} of ${sizeKeys.length} sizes` : missing.length > 0 ? `No outline for ${missing.map(nameOf).join(", ")}` : `${outlines.length} sizes`;
    // Without the outline of one size in black, which would hide its colour.
    kinds.sizes.push({ piece, unsure: missing.length > 0, note: says, outline: "", box: boxOf(outlines.flatMap((o) => o.loop.points)), items: inOrder.map((o) => outlineItem(o.loop.points, nameOf(o.size))) });
    if (by !== "layer" || inOrder.length < 2) continue;
    const sized = inOrder.map((o) => ({ size: o.size, loop: o.loop, notches: notchesOn(o.loop, o.size, marks) }));
    const ends = [["smaller", inOrder[0].size - 1], ["larger", inOrder[inOrder.length - 1].size + 1]] as const;
    const graded = ends.flatMap(([key, value]) => {
      const made = gradePiece(sized, value);
      return made && "outline" in made ? [{ key, outline: made.outline }] : [];
    });
    if (graded.length === 0) continue;
    kinds["new-sizes"].push({
      piece,
      note: graded.length < 2 ? `Only a ${graded[0].key} one could be made` : "",
      box: boxOf(graded.flatMap((g) => g.outline)),
      outline: inOrder.map((o) => drawn({ points: o.loop.points, closed: true })).join(""),
      items: graded.map((g) => outlineItem(g.outline, g.key)),
    });
  }
  writeReview("pieces", file, { pieces, kinds });
  const items = (kind: string) => kinds[kind].reduce((n, p) => n + p.items.length, 0);
  recordCounts("review-pieces", file, {
    same: { "pieces with room for a dart": pieces.length, "darts the dart tools find": counts.byTools, "darts found once cleaned up": counts.byCleanUp, notches: items("notches"), "grainlines and folds": items("grain"), "lines to cut on": items("cut-lines"), "new sizes made": items("new-sizes") },
  });
}

describe.runIf(process.env.REVIEW_PIECES)("what's found on each piece, for review", () => {
  it("writes it for each pattern", async () => {
    const files = reviewFiles("pieces", /\.svg$/i);
    for (const file of files) {
      await betweenFiles();
      reviewOf(file);
    }
    expect(files.length).toBeGreaterThan(0);
  }, 600000);
});
