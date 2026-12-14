import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { detectPieces, guessCutStyles } from "./pieces";
import { findExtrasToKeep } from "./keep-extras";
import type { Loop } from "./loops";
import { bboxOf, pointToSegment, signedArea } from "./polygon";
import type { Point2D, Stroke } from "./types";
import { pdfPages, readStrokes, savedSvgStrokes, svgPages } from "./corpus-strokes";

/**
 * Whether the sizes of each piece can be blended, on the pattern corpus: `npm run grade-eval`. The
 * patterns aren't in the repo, so this only runs when asked. Blending one size into the next needs
 * each size's outline closed, and the same corners and notches on every size, in the same order.
 * For each SVG in corpus/ (from the import view, or saved by the app) it takes the pattern's size
 * layers as the sizes, or the guessed cut styles when it has none. It finds each size's pieces as
 * showing one size does (closed with the lines all sizes share), groups them into pieces, and
 * reports for each piece: which sizes closed, which needed a shared line or a gap bridged, and the
 * corners and notches each size has. It also writes corpus/grade-eval/<file>.svg, with
 * corners in red, notches in blue, the pieces that don't match numbered in orange and (with
 * GRADE_ONLY) each size's lines that didn't close in purple, to check by eye.
 *
 * `GRADE_ONLY=cedar npm run grade-eval` runs only the files with that in their name, and also reads
 * PDFs (laid out with auto stitch and processed as the import view does).
 */
const CORPUS = "corpus";
const OVERLAY = `${CORPUS}/grade-eval`;
const ONLY = process.env.GRADE_ONLY?.toLowerCase();

// In points (1/72 in), as the corpus is.
/** How far either side of a point the outline is looked at to see if it turns there: 1/4 in. */
const CORNER_REACH = 18;
/** An outline that turns more than this (in degrees) over that stretch has a corner there. */
const CORNER_ANGLE = 40;
/** A notch is a small mark: no bigger than 3/4 in across... */
const NOTCH_MAX = 54;
/** ...and not a speck. */
const NOTCH_MIN = 3;
/** How close a mark must come to the outline to be on it. */
const TOUCH = 3;
/** A notch runs across the outline, not along it: its far end is at least this much of its size away. */
const NOTCH_ACROSS = 0.4;
/** Outlines of one piece in two sizes next to each other: the smaller is at least this much of the larger's area... */
const SIZE_AREA_RATIO = 0.6;
/** ...and at least this much of its box is over the larger's. */
const SIZE_OVERLAP = 0.8;
/** A layer named like a size: "12", "00", "Size 6", "XS", "3XL", "1X", "14D"... */
const SIZE_NAME = /^(size\s*)?(\d{1,2}|\d{1,2}[A-H]{1,2}|[2-6]?X{0,3}[SL]|M|[1-6]X)$/i;

const dist = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where each point of a closed outline is along it, and the whole length. */
function arcLengths(points: readonly Point2D[]): { at: number[]; total: number } {
  const at = [0];
  for (let i = 1; i <= points.length; i++) at.push(at[i - 1] + dist(points[i - 1], points[i % points.length]));
  return { at, total: at[points.length] };
}

/** The point that far along a closed outline (wrapping round). */
function pointAlong(points: readonly Point2D[], at: readonly number[], total: number, s: number): Point2D {
  s = ((s % total) + total) % total;
  let lo = 0;
  let hi = points.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (at[mid] <= s) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[(lo + 1) % points.length];
  const span = at[lo + 1] - at[lo];
  const t = span > 0 ? (s - at[lo]) / span : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** The corners of a closed outline, in order along it: where it turns sharply, the sharpest of any close together. */
function cornersOf(points: readonly Point2D[]): Point2D[] {
  const { at, total } = arcLengths(points);
  if (total < 4 * CORNER_REACH) return [];
  const turns: { i: number; turn: number }[] = [];
  points.forEach((p, i) => {
    const before = pointAlong(points, at, total, at[i] - CORNER_REACH);
    const after = pointAlong(points, at, total, at[i] + CORNER_REACH);
    const a = Math.atan2(p.y - before.y, p.x - before.x);
    const b = Math.atan2(after.y - p.y, after.x - p.x);
    let turn = Math.abs(((b - a) * 180) / Math.PI);
    if (turn > 180) turn = 360 - turn;
    if (turn > CORNER_ANGLE) turns.push({ i, turn });
  });
  const kept: number[] = [];
  const apart = (i: number, j: number) => {
    const d = Math.abs(at[i] - at[j]);
    return Math.min(d, total - d) > CORNER_REACH;
  };
  for (const c of [...turns].sort((x, y) => y.turn - x.turn)) {
    if (kept.every((k) => apart(k, c.i))) kept.push(c.i);
  }
  return kept.sort((x, y) => x - y).map((i) => points[i]);
}

/** How far along a closed outline its point nearest to p is. */
function placeAlong(points: readonly Point2D[], at: readonly number[], p: Point2D): { s: number; d: number } {
  let best = { s: 0, d: Infinity };
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const { distSq, t } = pointToSegment(p, a, b);
    if (distSq < best.d) best = { s: at[i] + t * (at[i + 1] - at[i]), d: distSq };
  }
  return { s: best.s, d: Math.sqrt(best.d) };
}

/** A small mark that might be a notch: its points, and its box to check against first. */
interface Mark {
  id: string;
  /** The size it's drawn with (by number), or 0 when it's drawn for every size. */
  size: number;
  points: Point2D[];
  box: ReturnType<typeof bboxOf>;
}

/** The marks on a size's closed outline (notches), each by where it meets it, in order along it. Another size's marks don't count, even where they touch it. */
function notchesOn(loop: Loop, size: number, marks: readonly Mark[]): Point2D[] {
  const { at } = arcLengths(loop.points);
  const box = loop.bbox;
  const found: { s: number; p: Point2D }[] = [];
  for (const m of marks) {
    if (m.size !== 0 && m.size !== size) continue;
    if (m.box.maxX < box.minX - TOUCH || m.box.minX > box.maxX + TOUCH || m.box.maxY < box.minY - TOUCH || m.box.minY > box.maxY + TOUCH) continue;
    let best = { s: 0, d: Infinity, p: m.points[0] };
    let far = 0;
    for (const p of m.points) {
      const placed = placeAlong(loop.points, at, p);
      if (placed.d < best.d) best = { ...placed, p };
      far = Math.max(far, placed.d);
    }
    const across = Math.hypot(m.box.maxX - m.box.minX, m.box.maxY - m.box.minY);
    if (best.d <= TOUCH && far >= NOTCH_ACROSS * across) found.push({ s: best.s, p: best.p });
  }
  return found.sort((a, b) => a.s - b.s).map((f) => f.p);
}

/**
 * Whether two sizes' points (corners or notches, each in order along its outline) are the same
 * ones: as many, and each nearest to the one in the same place along the other, both going round
 * the same way.
 */
function sameInOrder(a: readonly Point2D[], b: readonly Point2D[], sameWay: boolean): boolean {
  if (a.length !== b.length) return false;
  if (a.length === 0) return true;
  const other = sameWay ? b : [...b].reverse();
  const nearest = a.map((p) => other.reduce((bi, q, i) => (dist(p, q) < dist(p, other[bi]) ? i : bi), 0));
  return nearest.every((j, i) => j === (nearest[0] + i) % a.length);
}

/** One size's outline of a piece, and what's on it. */
interface SizeOutline {
  /** Which size (by number). */
  size: number;
  loop: Loop;
  /** Whether it needed a line drawn once for every size (a fold, a centre front) to close. */
  shared: boolean;
  corners: Point2D[];
  notches: Point2D[];
}

/** A piece: each size's outline of it, largest first. */
interface PieceReport {
  outlines: SizeOutline[];
  missing: number[];
  cornersMatch: boolean;
  notchesMatch: boolean;
}

/** How much of the smaller box is inside the larger. */
function overlapOfSmaller(a: Loop["bbox"], b: Loop["bbox"]): number {
  const w = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const h = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  const area = (r: Loop["bbox"]) => (r.maxX - r.minX) * (r.maxY - r.minY);
  return (w * h) / Math.max(1, Math.min(area(a), area(b)));
}

/** Whether two outlines are the same one, found twice (a line drawn over itself, or a piece printed twice for two paper sizes). */
function sameOutline(a: SizeOutline, b: SizeOutline): boolean {
  const near = (x: number, y: number) => Math.abs(x - y) <= 2;
  const p = a.loop.bbox;
  const q = b.loop.bbox;
  return a.size === b.size && near(p.minX, q.minX) && near(p.minY, q.minY) && near(p.maxX, q.maxX) && near(p.maxY, q.maxY);
}

/**
 * Each size's outlines grouped into pieces: an outline joins the piece whose last (smallest so
 * far) outline it sits over, is near the size of, and has no outline of its size yet. An outline
 * found twice counts once.
 */
function groupIntoPieces(outlines: SizeOutline[]): SizeOutline[][] {
  const pieces: SizeOutline[][] = [];
  for (const o of [...outlines].sort((a, b) => b.loop.area - a.loop.area)) {
    if (pieces.some((p) => p.some((q) => sameOutline(o, q)))) continue;
    const piece = pieces.find((p) => {
      const last = p[p.length - 1];
      return !p.some((q) => q.size === o.size) && o.loop.area >= SIZE_AREA_RATIO * last.loop.area && overlapOfSmaller(o.loop.bbox, last.loop.bbox) >= SIZE_OVERLAP;
    });
    if (piece) piece.push(o);
    else pieces.push([o]);
  }
  return pieces;
}

/** The overlay: every line in grey, the outlines in black, corners in red, notches in blue, what stayed open in purple, and the pieces that don't match numbered. */
function overlay(strokes: readonly Stroke[], reports: readonly PieceReport[], open: readonly Point2D[][]): string {
  const all = strokes.flatMap((s) => s.polylines.flatMap((pl) => pl.points));
  const box = bboxOf(all);
  const pathOf = (pts: readonly Point2D[], closed: boolean) => `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}${closed ? "Z" : ""}`;
  const grey = strokes.flatMap((s) => s.polylines.map((pl) => pathOf(pl.points, pl.closed))).join("");
  const outlines = reports.flatMap((r) => r.outlines.map((o) => pathOf(o.loop.points, true))).join("");
  const dots = (pts: readonly Point2D[], colour: string, r: number) =>
    pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${r}" fill="${colour}"/>`).join("");
  const marks = reports.flatMap((r) => r.outlines.map((o) => dots(o.corners, "#e00", 3) + dots(o.notches, "#06f", 2.5))).join("");
  const openLines = open.map((pts) => pathOf(pts, false)).join("");
  const labels = reports
    .map((r, i) => {
      if (r.cornersMatch && r.notchesMatch && r.missing.length === 0) return "";
      const { bbox } = r.outlines[0].loop;
      return `<text x="${bbox.minX}" y="${bbox.minY - 6}" font-size="36" fill="#f80">${i}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.minX - 40} ${box.minY - 40} ${box.maxX - box.minX + 80} ${box.maxY - box.minY + 80}"><path fill="none" stroke="#bbb" stroke-width="0.5" d="${grey}"/><path fill="none" stroke="#000" stroke-width="0.8" d="${outlines}"/><path fill="none" stroke="#e0f" stroke-width="2" d="${openLines}"/>${marks}${labels}</svg>`;
}

/** Running totals over the corpus. */
const totals = { pieces: 0, oneSize: 0, allClosed: 0, shared: 0, bridged: 0, cornersMatch: 0, notchesMatch: 0, both: 0 };

/**
 * The sizes: the pattern's size layers, when it has two or more, with all of each layer's lines
 * as one style (sizes are often told apart by their dashes). Otherwise the guessed cut styles.
 * With them, the lines, restyled by size.
 */
function sizesOf(read: ReturnType<typeof readStrokes>): { strokes: Stroke[]; sizeKeys: string[]; by: string } {
  const { strokes, dashed, layerOf } = read;
  const layers = [...new Set(layerOf.values())].filter((name) => SIZE_NAME.test(name.trim()));
  if (layers.length >= 2) {
    const keyed = strokes.map((s) => {
      const layer = layerOf.get(s.id);
      return layer && layers.includes(layer) ? { ...s, styleKey: `size ${layer}` } : s;
    });
    return { strokes: keyed, sizeKeys: layers.map((l) => `size ${l}`), by: "layer" };
  }
  const styles = [...dashed].map(([key, d]) => ({ key, dashed: d }));
  return { strokes, sizeKeys: guessCutStyles(strokes, styles).styleKeys, by: "style" };
}

/** The report lines for one pattern, and its overlay. */
function analyse(file: string, read: ReturnType<typeof readStrokes>): string[] {
  const t0 = Date.now();
  const { dashed } = read;
  const { strokes, sizeKeys, by } = sizesOf(read);
  const report = [`${file}: ${strokes.length} lines, ${sizeKeys.length} sizes by ${by}`];
  if (sizeKeys.length < 2) return [...report, "  only one size: nothing to blend"];
  report.push(`  sizes: ${sizeKeys.map((k, i) => `${i + 1}=${k.replace(/^(path__|size )/, "").slice(0, 24)}`).join(", ")}`);

  // Each size on its own, closed with the lines every size shares, as showing one size does.
  const open: Point2D[][] = [];
  const found = sizeKeys.map((key, i) => {
    const extras = findExtrasToKeep(strokes, [key]);
    if (ONLY) open.push(...detectPieces(strokes, [key]).openChains.map((c) => c.points));
    const shared = new Set(extras.sharedEdgeIds);
    return extras.pieces.map((p) => ({ size: i + 1, loop: p.boundary, shared: p.boundary.strokeIds.some((id) => shared.has(id)) }));
  });
  const inOutline = new Set(found.flat().flatMap((o) => o.loop.strokeIds));
  const marks: Mark[] = [];
  for (const s of strokes) {
    if (inOutline.has(s.id) || dashed.get(s.styleKey)) continue;
    const points = s.polylines.flatMap((pl) => pl.points);
    const box = bboxOf(points);
    const across = Math.hypot(box.maxX - box.minX, box.maxY - box.minY);
    if (across >= NOTCH_MIN && across <= NOTCH_MAX) marks.push({ id: s.id, size: sizeKeys.indexOf(s.styleKey) + 1, points, box });
  }
  const outlines = found.flat().map((o) => ({ ...o, corners: cornersOf(o.loop.points), notches: notchesOn(o.loop, o.size, marks) }));

  const reports: PieceReport[] = groupIntoPieces(outlines).map((group) => {
    const present = new Set(group.map((o) => o.size));
    const missing = sizeKeys.map((_, i) => i + 1).filter((n) => !present.has(n));
    // Each size against the next one down.
    let cornersMatch = true;
    let notchesMatch = true;
    for (let i = 0; i + 1 < group.length; i++) {
      const a = group[i];
      const b = group[i + 1];
      const sameWay = Math.sign(signedArea(a.loop.points)) === Math.sign(signedArea(b.loop.points));
      cornersMatch &&= sameInOrder(a.corners, b.corners, sameWay);
      notchesMatch &&= sameInOrder(a.notches, b.notches, sameWay);
    }
    return { outlines: group, missing, cornersMatch, notchesMatch };
  });

  for (const [i, r] of reports.entries()) {
    const { bbox } = r.outlines[0].loop;
    const where = `at ${(bbox.minX / 72).toFixed(0)},${(bbox.minY / 72).toFixed(0)} in, ${((bbox.maxX - bbox.minX) / 72).toFixed(0)}x${((bbox.maxY - bbox.minY) / 72).toFixed(0)} in`;
    totals.pieces++;
    if (r.outlines.length < 2) {
      totals.oneSize++;
      report.push(`  piece ${i} ${where}: one size only (${r.outlines[0].size})`);
      continue;
    }
    const shared = r.outlines.filter((o) => o.shared).length;
    const bridged = r.outlines.filter((o) => o.loop.bridgedGaps.length > 0).length;
    if (r.missing.length === 0) totals.allClosed++;
    if (shared > 0) totals.shared++;
    if (bridged > 0) totals.bridged++;
    if (r.cornersMatch) totals.cornersMatch++;
    if (r.notchesMatch) totals.notchesMatch++;
    if (r.cornersMatch && r.notchesMatch) totals.both++;
    const counts = (pick: (o: SizeOutline) => Point2D[]) => {
      const n = r.outlines.map((o) => pick(o).length);
      return n.every((c) => c === n[0]) ? `${n[0]} on each` : n.join(",");
    };
    report.push(
      `  piece ${i} ${where}: ${r.outlines.length} sizes` +
        (r.missing.length ? `, MISSING ${r.missing.join(",")}` : "") +
        (shared ? `, ${shared} closed with shared lines` : "") +
        (bridged ? `, ${bridged} with gaps bridged` : "") +
        `; corners ${counts((o) => o.corners)}${r.cornersMatch ? "" : " DIFFER"}` +
        `; notches ${counts((o) => o.notches)}${r.notchesMatch ? "" : " DIFFER"}`,
    );
  }
  report.push(`  (${Date.now() - t0} ms)`);
  fs.writeFileSync(`${OVERLAY}/${file.replace(/\.(svg|pdf)$/i, "")}.svg`, overlay(strokes, reports, open));
  return report;
}

describe.runIf(process.env.GRADE_EVAL)("blending sizes, on the pattern corpus", () => {
  it("reports whether each piece's sizes match up", async () => {
    const report: string[] = [];
    fs.mkdirSync(OVERLAY, { recursive: true });
    const files = fs.readdirSync(CORPUS).sort();
    const wanted = (f: string) => !ONLY || f.toLowerCase().includes(ONLY);
    for (const file of files.filter((f) => /\.svg$/i.test(f) && wanted(f))) {
      const svg = fs.readFileSync(`${CORPUS}/${file}`, "utf8");
      const pages = svgPages(svg);
      report.push(...analyse(file, pages.length > 0 ? readStrokes(pages) : savedSvgStrokes(svg)));
    }
    // PDFs only when asked for by name: reading them is slow.
    for (const file of files.filter((f) => ONLY && /\.pdf$/i.test(f) && wanted(f))) {
      report.push(...analyse(file, readStrokes(await pdfPages(`${CORPUS}/${file}`))));
    }
    const t = totals;
    const graded = t.pieces - t.oneSize;
    report.push(
      "",
      `${t.pieces} pieces, ${t.oneSize} with one outline only. Of the other ${graded}:`,
      `  every size closed: ${t.allClosed}`,
      `  a size shares another size's lines: ${t.shared}`,
      `  a gap bridged: ${t.bridged}`,
      `  corners match: ${t.cornersMatch}`,
      `  notches match: ${t.notchesMatch}`,
      `  both match: ${t.both}`,
    );
    console.log(report.join("\n"));
    expect(report.length).toBeGreaterThan(0);
  }, 900000);
});
