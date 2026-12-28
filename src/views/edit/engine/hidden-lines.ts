/**
 * Takes out the lines a pattern's clips hide completely.
 *
 * PDFs often have more drawn in them than they show, with a clip hiding the rest: another copy of a
 * piece, say. The edit view takes the clips off, so those lines would show, and a piece could look
 * drawn twice. Only lines with no part showing go. One that's partly hidden stays whole, as a line
 * cut at a page's edge wouldn't join up with the next page's. So does one that shows on another page:
 * its copies are taken out as repeats, all but one. When it's not sure, a line stays.
 */
import { parsePathSubpaths } from "@/lib/pattern-geometry/svg-path";
import type { Matrix2D } from "@/lib/pattern-geometry/types";
import { boxOf, clipBox, type Box, type DrawnShape } from "./page-line-up";

interface HiddenLinesOptions {
  /** From an element's own coordinates to the whole drawing's. */
  matrixOf: (el: Element) => Matrix2D;
  /** How wide a line's drawn, in its own coordinates. */
  widthOf: (el: Element) => number;
  /** A line's look and place, to tell its copies by, or null for one whose copies aren't taken out as repeats. */
  shapeOf: (el: Element) => DrawnShape | null;
  /** How far apart (in the SVG's units) copies can be and still be taken out as repeats. */
  tolerance: number;
}

/** Curves are measured at a few points along them: they can reach this much of their size further. */
const CURVE_SLACK = 0.1;

const isCurved = (d: string) => /[csqt]/i.test(d);
const hasArc = (d: string) => /a/i.test(d);

const grown = (box: Box, by: number): Box => ({ left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by });
const slackOf = (box: Box) => CURVE_SLACK * Math.max(box.right - box.left, box.bottom - box.top);

/** The box a group's clip leaves showing, or null if it has none or can't be measured. */
function showingBox(el: Element, doc: Document, matrixOf: HiddenLinesOptions["matrixOf"]): Box | null {
  const id = /#([^"')]+)/.exec(el.getAttribute("clip-path") ?? "")?.[1];
  const clip = id ? doc.getElementById(id) : null;
  if (!clip || clip.hasAttribute("transform")) return null;
  const outlines = Array.from(clip.children).map((shape) => (shape.localName === "path" ? shape.getAttribute("d") ?? "" : shape.localName === "rect" ? "" : null));
  if (outlines.some((d) => d === null || hasArc(d))) return null;
  const box = clipBox(el, doc, matrixOf);
  return box && outlines.some((d) => isCurved(d!)) ? grown(box, slackOf(box)) : box;
}

/** The box a line takes up in the drawing, with its width, or null if it can't be measured. */
function lineBox(path: Element, o: HiddenLinesOptions): Box | null {
  const d = path.getAttribute("d") ?? "";
  if (hasArc(d)) return null;
  const matrix = o.matrixOf(path);
  const runs = parsePathSubpaths(d, matrix);
  // A part that's only a dot isn't in the runs, so where it is isn't known.
  if (runs.length === 0 || runs.length < (d.match(/m/gi) ?? []).length) return null;
  const box = boxOf(runs.flatMap((run) => run.points));
  // Twice its width takes in sharp corners, which reach further than half of it.
  const width = 2 * o.widthOf(path) * Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3]));
  return grown(box, width + (isCurved(d) ? slackOf(box) : 0));
}

/** Takes out the lines no part of which shows on any page. It has to run while the clips are still there. Returns how many went. */
export function removeHiddenLines(doc: Document, o: HiddenLinesOptions): number {
  /** What shows of what's in an element, by its clip and those it's in: null for all of it. */
  const showing = new Map<Element, Box | null>();
  const showingIn = (el: Element | null): Box | null => {
    if (!el) return null;
    const known = showing.get(el);
    if (known !== undefined) return known;
    const around = showingIn(el.parentElement);
    const own = showingBox(el, doc, o.matrixOf);
    const box = around && own
      ? { left: Math.max(around.left, own.left), top: Math.max(around.top, own.top), right: Math.min(around.right, own.right), bottom: Math.min(around.bottom, own.bottom) }
      : own ?? around;
    showing.set(el, box);
    return box;
  };
  const hidden = new Set<Element>();
  const paths = Array.from(doc.querySelectorAll("path")).filter((path) => !path.closest("defs, clipPath, mask, pattern, marker, symbol"));
  for (const path of paths) {
    const shown = showingIn(path);
    const box = shown && lineBox(path, o);
    if (!box) continue;
    if (box.right < shown.left || box.left > shown.right || box.bottom < shown.top || box.top > shown.bottom) hidden.add(path);
  }
  if (hidden.size === 0) return 0;
  // The lines that show, by their look and where they start.
  const shows = new Map<string, number[][]>();
  const place = ({ key, numbers }: DrawnShape, offset = 0) => `${key}|${Math.round(numbers[0] / o.tolerance) + offset}`;
  for (const path of paths) {
    const shape = hidden.has(path) ? null : o.shapeOf(path);
    if (!shape) continue;
    const alike = shows.get(place(shape));
    if (alike) alike.push(shape.numbers);
    else shows.set(place(shape), [shape.numbers]);
  }
  const showsToo = (shape: DrawnShape) =>
    [-1, 0, 1].some((offset) => shows.get(place(shape, offset))?.some((n) => n.length === shape.numbers.length && n.every((v, i) => Math.abs(v - shape.numbers[i]) <= o.tolerance)));
  let removed = 0;
  for (const path of hidden) {
    const shape = o.shapeOf(path);
    if (shape && showsToo(shape)) continue;
    path.remove();
    removed++;
  }
  return removed;
}
