/**
 * Lines up the pages of a pattern that were put together a little out of place.
 *
 * A pattern tiled onto pages often draws whole pieces on every page they reach, with all but the
 * page's own part clipped away. The edit view takes the clips off, so the copies have to land on
 * each other to be taken out as repeats. When the pages are out, they don't. Here the copies on
 * neighbouring pages are used to tell how far out each page is, and the page is moved to fit.
 */
import { applyMatrix, multiplyMatrix, parsePathSubpaths, parseSvgTransformAttr } from "@/lib/pattern-geometry/svg-path";
import type { Matrix2D, Point2D } from "@/lib/pattern-geometry/types";

/** A line or label as it's drawn: what it looks like, and its points in the whole drawing. */
export interface DrawnShape {
  key: string;
  numbers: number[];
}

interface LineUpOptions {
  unitsPerInch: number;
  /** How far apart (in the SVG's units) copies can be and still be taken out as repeats. */
  tolerance: number;
  /** A line or label's shape, or null if it can't be compared. */
  shapeOf: (el: Element) => DrawnShape | null;
  /** From an element's own coordinates to the whole drawing's. */
  matrixOf: (el: Element) => Matrix2D;
}

export interface Box { left: number; top: number; right: number; bottom: number }

interface Page {
  box: Box;
  /** The groups (or stitched page) that hold what's on it. */
  roots: Element[];
  shapes: Map<string, number[][]>;
}

/** How far b is out from a, and how many of their copies say so. */
interface Link { a: number; b: number; shift: Point2D; votes: number }

/** The most a page can be out (inches). Further apart, it's more likely a mark each page has. */
const MOST_OUT = 0.5;
/** The least a page measures each way (inches): smaller clips are round a picture or a label. */
const SMALLEST_PAGE = 3;
/** A clip that takes in more of the drawing than this is round all of it, not a page. */
const WHOLE_DRAWING = 0.8;
/** Copies that have to agree on how far out a page is. */
const FEWEST_VOTES = 2;
/** Shapes drawn more often than this on a page (dashes, grid lines) don't say which is a copy of which. */
const MOST_ALIKE = 40;

export const boxOf = (points: Point2D[]): Box => {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { x, y } of points) {
    box.left = Math.min(box.left, x);
    box.top = Math.min(box.top, y);
    box.right = Math.max(box.right, x);
    box.bottom = Math.max(box.bottom, y);
  }
  return box;
};

const cornersOf = (matrix: Matrix2D, x: number, y: number, w: number, h: number) =>
  [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([px, py]) => applyMatrix(matrix, px, py));

const numberOf = (el: Element, name: string) => parseFloat(el.getAttribute(name) || "0") || 0;

/** The box a group's clip or a stitched page leaves showing, or null if it has none. */
export function clipBox(el: Element, doc: Document, matrixOf: LineUpOptions["matrixOf"]): Box | null {
  if (el.localName === "svg") {
    // The matrix has the page's place in it already.
    const w = numberOf(el, "width"), h = numberOf(el, "height");
    return w > 0 && h > 0 ? boxOf(cornersOf(matrixOf(el), 0, 0, w, h)) : null;
  }
  const id = /^url\(\s*["']?#([^"')]+)["']?\s*\)$/.exec((el.getAttribute("clip-path") || "").trim())?.[1];
  const clip = id ? doc.getElementById(id) : null;
  if (!clip || clip.getAttribute("clipPathUnits") === "objectBoundingBox") return null;
  const points = Array.from(clip.children).flatMap((shape) => {
    const matrix = multiplyMatrix(matrixOf(el), parseSvgTransformAttr(shape.getAttribute("transform")));
    if (shape.localName === "rect") {
      return cornersOf(matrix, numberOf(shape, "x"), numberOf(shape, "y"), numberOf(shape, "width"), numberOf(shape, "height"));
    }
    return parsePathSubpaths(shape.getAttribute("d") || "", matrix).flatMap((run) => run.points);
  });
  return points.length ? boxOf(points) : null;
}

/** The pages in a drawing: the stitched pages, or the page-sized clips in a PDF saved with its pages together. */
function readPages(doc: Document, whole: Box, o: LineUpOptions): Page[] {
  const pages = new Map<string, Page>();
  const smallest = SMALLEST_PAGE * o.unitsPerInch;
  const wholeArea = (whole.right - whole.left) * (whole.bottom - whole.top);
  const taken = new Set<Element>();
  // In the order they're drawn, so a page comes before the clips inside it.
  for (const el of Array.from(doc.querySelectorAll("svg svg, [clip-path]"))) {
    let within = el.parentElement;
    while (within && !taken.has(within)) within = within.parentElement;
    if (within || el.closest("defs, clipPath, mask, pattern, marker, symbol")) continue;
    const box = clipBox(el, doc, o.matrixOf);
    if (!box) continue;
    const width = Math.min(box.right, whole.right) - Math.max(box.left, whole.left);
    const height = Math.min(box.bottom, whole.bottom) - Math.max(box.top, whole.top);
    if (width < smallest || height < smallest || width * height > WHOLE_DRAWING * wholeArea) continue;
    taken.add(el);
    // A page can be written as many groups with the same clip.
    const key = [box.left, box.top, box.right, box.bottom].map((n) => Math.round(n * 10)).join();
    const page = pages.get(key);
    if (page) page.roots.push(el);
    else pages.set(key, { box, roots: [el], shapes: new Map() });
  }
  return [...pages.values()];
}

function readShapes(page: Page, shapeOf: LineUpOptions["shapeOf"]) {
  for (const root of page.roots) {
    const drawn = Array.from(root.querySelectorAll("path, text"));
    if (root.matches("path, text")) drawn.push(root);
    for (const el of drawn) {
      const shape = shapeOf(el);
      if (!shape?.numbers.length) continue;
      const alike = page.shapes.get(shape.key);
      if (alike) alike.push(shape.numbers);
      else page.shapes.set(shape.key, [shape.numbers]);
    }
  }
}

/** How far one copy is from another, or null if they aren't the same shape or are too far apart. */
function shiftBetween(a: number[], b: number[], tolerance: number, most: number): Point2D | null {
  if (a.length !== b.length) return null;
  const x = b[0] - a[0], y = b[1] - a[1];
  if (Math.abs(x) > most || Math.abs(y) > most) return null;
  return b.every((n, i) => Math.abs(n - a[i] - (i % 2 ? y : x)) <= tolerance) ? { x, y } : null;
}

/** Whether a shape goes past its page's edge, so part of it's clipped away. */
function goesPast(numbers: number[], box: Box, by: number): boolean {
  return numbers.some((n, i) => (i % 2 ? n < box.top - by || n > box.bottom + by : n < box.left - by || n > box.right + by));
}

const median = (values: number[]) => values.sort((p, q) => p - q)[values.length >> 1];

/** How far page b is out from page a, by the lines and labels drawn on both, or null if they don't say. */
function linkBetween(pages: Page[], a: number, b: number, tolerance: number, most: number): Link | null {
  const shifts: Point2D[] = [];
  for (const [key, onB] of pages[b].shapes) {
    const onA = pages[a].shapes.get(key);
    if (!onA || onA.length > MOST_ALIKE || onB.length > MOST_ALIKE) continue;
    for (const copy of onB) {
      // One with another like it close by could be a copy of either.
      if (onB.some((other) => other !== copy && shiftBetween(copy, other, tolerance, most * 2))) continue;
      const matches = onA.flatMap((other) => {
        const shift = shiftBetween(other, copy, tolerance, most);
        return shift ? [{ other, shift }] : [];
      });
      if (matches.length !== 1) continue;
      // A mark printed on every page is whole on each: only what's cut off at an edge carries on to the next page.
      const edge = tolerance * 2;
      if (goesPast(copy, pages[b].box, edge) || goesPast(matches[0].other, pages[a].box, edge)) shifts.push(matches[0].shift);
    }
  }
  // The shift most of them agree on.
  let agreed: Point2D[] = [];
  const byShift = new Map<string, Point2D[]>();
  const cell = (n: number) => Math.round(n / tolerance);
  for (const s of shifts) {
    const key = `${cell(s.x)},${cell(s.y)}`;
    if (byShift.has(key)) byShift.get(key)!.push(s);
    else byShift.set(key, [s]);
  }
  for (const [first] of byShift.values()) {
    const near: Point2D[] = [];
    for (const dx of [-1, 0, 1]) {
      for (const dy of [-1, 0, 1]) {
        for (const s of byShift.get(`${cell(first.x) + dx},${cell(first.y) + dy}`) ?? []) {
          if (Math.hypot(s.x - first.x, s.y - first.y) <= tolerance) near.push(s);
        }
      }
    }
    if (near.length > agreed.length) agreed = near;
  }
  if (agreed.length < FEWEST_VOTES || agreed.length * 2 <= shifts.length) return null;
  const shift = { x: median(agreed.map((s) => s.x)), y: median(agreed.map((s) => s.y)) };
  return { a, b, shift, votes: agreed.length };
}

const gapBetween = (a: Box, b: Box) =>
  Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);

const centreDistance = (a: Box, b: Box) =>
  Math.hypot(a.left + a.right - b.left - b.right, a.top + a.bottom - b.top - b.bottom);

/**
 * How far to move each page, working out from the page with the most to go by, over the surest
 * links first. A page with nothing to go by moves with the nearest one.
 */
function movesFor(pages: Page[], links: Link[]): Point2D[] {
  const votes = pages.map((_, i) => links.reduce((sum, l) => sum + (l.a === i || l.b === i ? l.votes : 0), 0));
  const moves = new Map<number, Point2D>([[votes.indexOf(Math.max(...votes)), { x: 0, y: 0 }]]);
  const surest = [...links].sort((p, q) => q.votes - p.votes);
  while (moves.size < pages.length) {
    const link = surest.find((l) => moves.has(l.a) !== moves.has(l.b));
    if (link) {
      const known = moves.get(link.a) ?? moves.get(link.b)!;
      const sign = moves.has(link.a) ? -1 : 1;
      moves.set(moves.has(link.a) ? link.b : link.a, { x: known.x + sign * link.shift.x, y: known.y + sign * link.shift.y });
      continue;
    }
    let nearest = { page: -1, move: { x: 0, y: 0 }, distance: Infinity };
    pages.forEach((page, i) => {
      if (moves.has(i)) return;
      for (const [j, move] of moves) {
        const distance = centreDistance(page.box, pages[j].box);
        if (distance < nearest.distance) nearest = { page: i, move, distance };
      }
    });
    moves.set(nearest.page, nearest.move);
  }
  return pages.map((_, i) => moves.get(i)!);
}

/** Moves a page's group by an amount in the whole drawing. */
function moveRoot(root: Element, by: Point2D, matrixOf: LineUpOptions["matrixOf"]) {
  const [a, b, c, d] = root.parentElement ? matrixOf(root.parentElement) : [1, 0, 0, 1];
  const det = a * d - b * c;
  if (!det) return;
  const x = (d * by.x - c * by.y) / det;
  const y = (a * by.y - b * by.x) / det;
  if (root.localName === "svg") {
    for (const [name, amount] of [["x", x], ["y", y]] as const) {
      const at = parseFloat(root.getAttribute(`data-${name}`) || root.getAttribute(name) || "0") || 0;
      root.setAttribute(name, String(at + amount));
      root.setAttribute(`data-${name}`, String(at + amount));
    }
    return;
  }
  root.setAttribute("transform", `translate(${x} ${y}) ${root.getAttribute("transform") || ""}`.trim());
}

/**
 * Moves pages that are out of place so what's drawn on more than one of them lines up. It has to
 * run while the pages still have their clips. Returns how many pages were moved.
 */
export function lineUpPages(doc: Document, o: LineUpOptions): number {
  const [x, y, w, h] = (doc.documentElement.getAttribute("viewBox") || "").trim().split(/[\s,]+/).map(Number);
  if (!(w > 0 && h > 0)) return 0;
  const pages = readPages(doc, { left: x, top: y, right: x + w, bottom: y + h }, o);
  if (pages.length < 2) return 0;
  pages.forEach((page) => readShapes(page, o.shapeOf));
  const most = MOST_OUT * o.unitsPerInch;
  const links: Link[] = [];
  for (let a = 0; a < pages.length; a++) {
    for (let b = a + 1; b < pages.length; b++) {
      if (gapBetween(pages[a].box, pages[b].box) > most) continue;
      const link = linkBetween(pages, a, b, o.tolerance, most);
      if (link) links.push(link);
    }
  }
  // Already close enough for the repeats to be found: left exactly where they are.
  if (!links.some((l) => Math.max(Math.abs(l.shift.x), Math.abs(l.shift.y)) > o.tolerance / 2)) return 0;
  let moved = 0;
  movesFor(pages, links).forEach((move, i) => {
    if (!move.x && !move.y) return;
    pages[i].roots.forEach((root) => moveRoot(root, move, o.matrixOf));
    moved++;
  });
  return moved;
}
