// Copied from pattern-svg-converter (src/pdfjs-svg). Change it there, test it against the
// corpus with `npm run compare`, then copy it here.
/**
 * Grids drawn as boxes. A 1 inch grid over a big pattern is often thousands of `re` rectangles,
 * one per cell, so every line inside is drawn twice and each box is a path to read, pick and
 * save. This turns a run of plain boxes that look alike into one path of the lines they draw.
 *
 * It works on a frame's output entries (elements and group tags, in drawing order) after the
 * page is drawn, so it only sees what the converter itself wrote.
 */

/** How many boxes that look alike, one after another, it takes to be a grid and not a drawn box. */
export const MIN_BOXES_IN_GRID = 20;

/** How far apart (in points) two lines can be and still be one line, and a gap that's closed up. */
const TOLERANCE = 0.1;

const NUMBER = /-?(?:\d+\.?\d*|\.\d+)/g;

/** `<path ...attributes d="..."/>` as the converter writes it: the shape's data is last. */
const PATH = /^<path(.*) d="([^"]*)"\/>$/;

export interface Box { x1: number; y1: number; x2: number; y2: number }

interface Run {
  attrs: string;
  first: number;
  indices: number[];
  boxes: Box[];
}

/** Whether boxes drawn with these attributes can become lines: plain, flat-coloured, unfilled strokes. */
function isPlainOutline(attrs: string): boolean {
  if (!attrs.includes(' fill="none"') || !/ stroke="#[0-9a-fA-F]{3,8}"/.test(attrs)) return false;
  if (/stroke-dasharray|opacity|style=|stroke-linejoin|stroke-linecap|url\(/.test(attrs)) return false;
  // A box's corners are mitred; a low limit would bevel them, which lines don't do.
  const limit = / stroke-miterlimit="([^"]*)"/.exec(attrs)?.[1];
  return limit === undefined || parseFloat(limit) >= 1.5;
}

/** How far out a box's sides can be and still be upright (in points). */
const UPRIGHT = 0.01;

/** The box that path data draws (a closed, upright rectangle), or null if it's anything else. */
export function boxOfData(d: string): Box | null {
  const data = d.trim();
  // Only absolute moves and lines, and nothing else.
  if (!/^M[^A-Za-z]*(?:L[^A-Za-z]*)*[Zz]?$/.test(data)) return null;
  const n = (data.match(NUMBER) || []).map(Number);
  const same = (a: number, b: number) => Math.abs(a - b) <= UPRIGHT;
  const closed = /[Zz]$/.test(data);
  if (!(n.length === 8 && closed) && !(n.length === 10 && same(n[8], n[0]) && same(n[9], n[1]))) return null;
  const flat = same(n[1], n[3]) && same(n[2], n[4]) && same(n[5], n[7]) && same(n[6], n[0]);
  const upright = same(n[0], n[2]) && same(n[3], n[5]) && same(n[4], n[6]) && same(n[7], n[1]);
  if (!flat && !upright) return null;
  const xs = [n[0], n[2], n[4], n[6]];
  const ys = [n[1], n[3], n[5], n[7]];
  const box = { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
  return box.x2 - box.x1 > TOLERANCE && box.y2 - box.y1 > TOLERANCE ? box : null;
}

/** The box a path element draws, with how it looks, or null if it's anything else. */
function boxOf(element: string): { attrs: string; box: Box } | null {
  const match = PATH.exec(element);
  if (!match || !isPlainOutline(match[1])) return null;
  const box = boxOfData(match[2]);
  return box ? { attrs: match[1], box } : null;
}

/** Spans along one line as the fewest that cover them: ones that touch, overlap or are a hair apart become one. */
function mergedSpans(spans: [number, number][]): [number, number][] {
  const merged: [number, number][] = [];
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + TOLERANCE) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** A number as short as the converter writes them. */
function num(n: number): string {
  let s = n.toFixed(3);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  if (s === "-0") return "0";
  if (s.startsWith("0.")) return s.slice(1);
  if (s.startsWith("-0.")) return "-" + s.slice(2);
  return s;
}

/** The lines of a run of boxes as path data, each drawn once. */
export function gridLinesData(boxes: Box[]): string {
  type Lines = Map<number, { at: number; spans: [number, number][] }>;
  const across = (n: number) => Math.round(n / TOLERANCE);
  const add = (lines: Lines, at: number, from: number, to: number) => {
    const line = lines.get(across(at));
    if (line) line.spans.push([from, to]);
    else lines.set(across(at), { at, spans: [[from, to]] });
  };
  const horizontal: Lines = new Map();
  const vertical: Lines = new Map();
  for (const b of boxes) {
    add(horizontal, b.y1, b.x1, b.x2);
    add(horizontal, b.y2, b.x1, b.x2);
    add(vertical, b.x1, b.y1, b.y2);
    add(vertical, b.x2, b.y1, b.y2);
  }
  let d = "";
  for (const { at, spans } of horizontal.values()) for (const [a, b] of mergedSpans(spans)) d += `M${num(a)} ${num(at)}L${num(b)} ${num(at)}`;
  for (const { at, spans } of vertical.values()) for (const [a, b] of mergedSpans(spans)) d += `M${num(at)} ${num(a)}L${num(at)} ${num(b)}`;
  return d;
}

/** The path element for a run of boxes. Square ends reach the corners the boxes' mitred joins filled in. */
function gridPath(run: Run): string {
  return `<path${run.attrs} stroke-linecap="square" d="${gridLinesData(run.boxes)}"/>`;
}

const isOpen = (e: string) => e.startsWith("<g") && !e.endsWith("/>");

/**
 * The entries with each run of grid boxes made into one path, in the place of the first box.
 * Boxes are kept apart by the groups they're in (a clip, say), but a PDF can switch between
 * groups from one box to the next, so a run goes on through group tags and boxes in several
 * groups are gathered at once. It ends at anything else drawn, or at a box that looks different,
 * so nothing is moved past something drawn between.
 */
export function mergeGridBoxes(body: string[]): string[] {
  const out: (string | null)[] = body.slice();
  const groups: string[] = [];
  let runs = new Map<string, Run>();
  const end = () => {
    for (const run of runs.values()) {
      if (run.boxes.length < MIN_BOXES_IN_GRID) continue;
      out[run.first] = gridPath(run);
      for (const i of run.indices.slice(1)) out[i] = null;
    }
    runs = new Map();
  };
  let attrs = "";
  body.forEach((entry, i) => {
    if (entry.startsWith("</g>")) groups.pop();
    else if (isOpen(entry)) groups.push(entry);
    else {
      const found = boxOf(entry);
      if (!found) return end();
      if (found.attrs !== attrs) end();
      attrs = found.attrs;
      const where = groups.join("");
      let run = runs.get(where);
      if (!run) runs.set(where, (run = { attrs, first: i, indices: [], boxes: [] }));
      run.indices.push(i);
      run.boxes.push(found.box);
    }
  });
  end();
  // Groups left with nothing in them go too.
  const kept: string[] = [];
  for (const entry of out) {
    if (entry === null) continue;
    if (entry.startsWith("</g>") && kept.length && isOpen(kept[kept.length - 1])) kept.pop();
    else kept.push(entry);
  }
  return kept;
}
