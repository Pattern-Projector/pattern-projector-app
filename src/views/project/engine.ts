import { state } from "@/state";
import { STORAGE_KEYS } from "@/lib/storage-keys";
export const PDF_TO_CSS_UNITS = 1; // Kept for backwards compatibility if needed, but set to 1.

export * from "@/lib/canvas-utils";
import { Point, Matrix3x3, getPerspectiveMatrix, matTranslate, matScale, matRotate, mmul, toMatrix3dString } from "@/lib/canvas-utils";
import { type CalibrationContext } from "@/lib/calibration-context";
import { getSessionCalibration } from "@/lib/calibration-session";
import { fitCubic, fromLineFrame, nearestT, toLineFrame } from "@/lib/curve-fit";
import { markExtendStateDirty } from "@/lib/extend/controller";

export interface Line {
  points: [Point, Point];
  distance: string;
  angle: string;
  unit: "in" | "cm";
  arrowEndIndex: number;
}

export interface Rectangle {
  x: number;
  y: number;
  w: number;
  h: number;
  unit: "in" | "cm";
}

/**
 * A point on a drafted line, with the handles that shape the curve on either side of it (as in
 * Inkscape or Affinity's pen). No handles: a corner, with straight segments unless the
 * neighbour's handle bends them. `smooth`: the two handles stay in line, so the curve has no
 * kink there.
 */
export interface PenNode {
  x: number;
  y: number;
  /** Shapes the segment coming in from the previous node. */
  in?: Point | null;
  /** Shapes the segment going out to the next node. */
  out?: Point | null;
  smooth?: boolean;
}

/**
 * A drafted line, drawn with the pen: nodes joined in order by straight or curved (cubic Bézier)
 * segments, optionally closed back to the first node. All in pattern units (96 per inch).
 */
export interface DraftingLine {
  nodes: PenNode[];
  closed?: boolean;
  unit: "in" | "cm";
  lineWeight?: number;
  /**
   * Waymarks: points a segment bends through, as in the edit view. Kept per segment (`i`),
   * each relative to the segment's two ends (toLineFrame), so they go with the ends when a node's
   * moved. The curve itself is the handles of the nodes either side.
   */
  waymarks?: { i: number; p: [number, number][] }[];
}

const finitePoint = (p: any): Point | null => (p && isFinite(p.x) && isFinite(p.y) ? { x: p.x, y: p.y } : null);

/**
 * A drafted line as saved, in any of its forms: the pen's nodes; the earlier pen's points with
 * one bend (quadratic control point) per segment; or the line tool's single segment (x1, y1,
 * x2, y2 and an optional control point cx, cy). Bends become the same curve as handles.
 */
function normalizeDraftingLine(raw: any): DraftingLine | null {
  if (!raw || typeof raw !== "object") return null;
  const unit: "in" | "cm" = raw.unit === "cm" ? "cm" : "in";
  const extra = raw.lineWeight !== undefined ? { lineWeight: raw.lineWeight } : {};
  const done = (nodes: PenNode[], closed: boolean): DraftingLine | null => {
    if (nodes.length < 2) return null;
    return { nodes, ...(closed && nodes.length >= 3 ? { closed: true } : {}), unit, ...extra };
  };

  if (Array.isArray(raw.nodes)) {
    const nodes: PenNode[] = raw.nodes.filter((n: any) => finitePoint(n)).map((n: any) => ({
      x: n.x, y: n.y,
      ...(finitePoint(n.in) ? { in: finitePoint(n.in) } : {}),
      ...(finitePoint(n.out) ? { out: finitePoint(n.out) } : {}),
      ...(n.smooth ? { smooth: true } : {}),
    }));
    const line = done(nodes, !!raw.closed);
    const isRel = (q: any) => Array.isArray(q) && q.length === 2 && q.every((v: any) => typeof v === "number" && isFinite(v));
    const waymarks = Array.isArray(raw.waymarks)
      ? raw.waymarks
          .filter((w: any) => w && Number.isInteger(w.i) && Array.isArray(w.p))
          .map((w: any) => ({ i: w.i, p: w.p.filter(isRel).map((q: number[]) => [q[0], q[1]] as [number, number]) }))
          .filter((w: { i: number; p: unknown[] }) => line && w.i >= 0 && w.i < draftingSegmentCount(line) && w.p.length > 0)
      : [];
    if (line && waymarks.length) line.waymarks = waymarks;
    return line;
  }

  // Points joined by quadratic segments: control c between a and b is the cubic with handles
  // a + 2/3(c - a) and b + 2/3(c - b).
  const fromQuadratics = (points: Point[], bends: (Point | null)[], closed: boolean) => {
    const nodes: PenNode[] = points.map((p) => ({ x: p.x, y: p.y }));
    bends.forEach((c, i) => {
      if (!c) return;
      const a = nodes[i], b = nodes[(i + 1) % nodes.length];
      if (!a || !b) return;
      a.out = { x: a.x + (2 / 3) * (c.x - a.x), y: a.y + (2 / 3) * (c.y - a.y) };
      b.in = { x: b.x + (2 / 3) * (c.x - b.x), y: b.y + (2 / 3) * (c.y - b.y) };
    });
    return done(nodes, closed);
  };
  if (Array.isArray(raw.points)) {
    const points = raw.points.map(finitePoint).filter((p: Point | null): p is Point => !!p);
    const bends = Array.isArray(raw.bends) ? raw.bends.map(finitePoint) : [];
    return fromQuadratics(points, bends, !!raw.closed);
  }
  if ([raw.x1, raw.y1, raw.x2, raw.y2].every((v) => typeof v === "number" && isFinite(v))) {
    const bend = typeof raw.cx === "number" && typeof raw.cy === "number" ? { x: raw.cx, y: raw.cy } : null;
    return fromQuadratics([{ x: raw.x1, y: raw.y1 }, { x: raw.x2, y: raw.y2 }], [bend], false);
  }
  return null;
}

export function normalizeDraftingLines(raw: unknown): DraftingLine[] {
  return Array.isArray(raw) ? raw.map(normalizeDraftingLine).filter((l): l is DraftingLine => l !== null) : [];
}

/** How many segments the line has (a closed line has one more, back to the start). */
export function draftingSegmentCount(line: DraftingLine): number {
  const n = line.nodes.length;
  if (n < 2) return 0;
  return line.closed ? n : n - 1;
}

/** Segment i, from node i to the next: its ends, its two control points, and if it's straight. */
export function draftingSegment(line: DraftingLine, i: number): { a: Point; c1: Point; c2: Point; b: Point; straight: boolean } {
  const A = line.nodes[i];
  const B = line.nodes[(i + 1) % line.nodes.length];
  const a = { x: A.x, y: A.y }, b = { x: B.x, y: B.y };
  return { a, b, c1: A.out ?? a, c2: B.in ?? b, straight: !A.out && !B.in };
}

function cubicAt(a: Point, c1: Point, c2: Point, b: Point, t: number): Point {
  const u = 1 - t;
  const k0 = u * u * u, k1 = 3 * u * u * t, k2 = 3 * u * t * t, k3 = t * t * t;
  return { x: k0 * a.x + k1 * c1.x + k2 * c2.x + k3 * b.x, y: k0 * a.y + k1 * c1.y + k2 * c2.y + k3 * b.y };
}

function segmentLength(line: DraftingLine, i: number): number {
  const { a, c1, c2, b, straight } = draftingSegment(line, i);
  if (straight) return Math.hypot(b.x - a.x, b.y - a.y);
  // Sum of short chords; 128 per segment is far more than enough for the curves people draw.
  const N = 128;
  let len = 0, prev = a;
  for (let k = 1; k <= N; k++) {
    const p = cubicAt(a, c1, c2, b, k / N);
    len += Math.hypot(p.x - prev.x, p.y - prev.y);
    prev = p;
  }
  return len;
}

/** Length along the line, curves included (a closed line's perimeter), in pattern units. */
export function draftingLineLength(line: DraftingLine): number {
  let len = 0;
  for (let i = 0; i < draftingSegmentCount(line); i++) len += segmentLength(line, i);
  return len;
}

/**
 * Where along the line half its length is, and the direction it runs there (for placing its
 * measurement beside it).
 */
export function draftingLineHalfway(line: DraftingLine): { point: Point; tangent: Point } {
  const count = draftingSegmentCount(line);
  const total = draftingLineLength(line);
  let walked = 0;
  for (let i = 0; i < count; i++) {
    const len = segmentLength(line, i);
    if (walked + len >= total / 2 || i === count - 1) {
      const t = len > 0 ? Math.min(1, Math.max(0, (total / 2 - walked) / len)) : 0.5;
      const { a, c1, c2, b } = draftingSegment(line, i);
      const point = cubicAt(a, c1, c2, b, t);
      const ahead = cubicAt(a, c1, c2, b, Math.min(1, t + 1e-3));
      const behind = cubicAt(a, c1, c2, b, Math.max(0, t - 1e-3));
      return { point, tangent: { x: ahead.x - behind.x, y: ahead.y - behind.y } };
    }
    walked += len;
  }
  const n = line.nodes[0] ?? { x: 0, y: 0 };
  return { point: { x: n.x, y: n.y }, tangent: { x: 1, y: 0 } };
}

/** Applies `f` to every point of the line: its nodes and their handles. */
function mapDraftingLine(line: DraftingLine, f: (p: Point) => Point): void {
  line.nodes = line.nodes.map((n) => {
    const p = f(n);
    return {
      x: p.x, y: p.y,
      ...(n.in ? { in: f(n.in) } : {}),
      ...(n.out ? { out: f(n.out) } : {}),
      ...(n.smooth ? { smooth: true } : {}),
    };
  });
}

/**
 * Makes a drafted line `length` long (pattern units) by scaling it about its first node, so it
 * keeps its shape. A zero-length line becomes a horizontal one.
 */
export function setDraftingLineLength(line: DraftingLine, length: number): void {
  const current = draftingLineLength(line);
  const o = line.nodes[0];
  if (!o) return;
  if (!(current > 0)) {
    line.nodes = [{ x: o.x, y: o.y }, { x: o.x + length, y: o.y }];
    delete line.closed;
    delete line.waymarks;
    return;
  }
  const k = length / current;
  const ox = o.x, oy = o.y;
  mapDraftingLine(line, (p) => ({ x: ox + (p.x - ox) * k, y: oy + (p.y - oy) * k }));
}

/** Moves the whole line. */
export function translateDraftingLine(line: DraftingLine, dx: number, dy: number): void {
  mapDraftingLine(line, (p) => ({ x: p.x + dx, y: p.y + dy }));
}

/** Moves node i to `p`, its handles with it. Segments either side bend through their waymarks again. */
export function moveDraftingNode(line: DraftingLine, i: number, p: Point): void {
  const n = line.nodes[i];
  if (!n) return;
  const dx = p.x - n.x, dy = p.y - n.y;
  n.x = p.x;
  n.y = p.y;
  if (n.in) n.in = { x: n.in.x + dx, y: n.in.y + dy };
  if (n.out) n.out = { x: n.out.x + dx, y: n.out.y + dy };
  const count = line.nodes.length;
  const before = i > 0 ? i - 1 : line.closed ? count - 1 : -1;
  for (const k of [before, i]) {
    if (k >= 0 && k < draftingSegmentCount(line)) {
      const marks = draftingWaymarks(line, k);
      if (marks.length) setDraftingWaymarks(line, k, marks);
    }
  }
}

// ---- Waymarks ----

/** Segment i's waymarks, where they are (pattern units), in order along it. */
export function draftingWaymarks(line: DraftingLine, i: number): Point[] {
  const kept = line.waymarks?.find((w) => w.i === i);
  if (!kept) return [];
  const { a, b } = draftingSegment(line, i);
  return kept.p.map((q) => fromLineFrame(a, b, q));
}

/** Bends segment i through the points given and keeps them with it (straight again with none). */
function setDraftingWaymarks(line: DraftingLine, i: number, points: Point[]): void {
  const A = line.nodes[i];
  const B = line.nodes[(i + 1) % line.nodes.length];
  if (!A || !B) return;
  const others = (line.waymarks ?? []).filter((w) => w.i !== i);
  if (points.length) {
    const a = { x: A.x, y: A.y }, b = { x: B.x, y: B.y };
    const c = fitCubic(a, b, points.map((p) => ({ x: p.x, y: p.y, w: 1 })));
    A.out = c.c1;
    B.in = c.c2;
    others.push({ i, p: points.map((p) => toLineFrame(a, b, p)) });
  } else {
    delete A.out;
    delete B.in;
  }
  if (!A.in && !A.out) delete A.smooth;
  if (!B.in && !B.out) delete B.smooth;
  if (others.length) line.waymarks = others.sort((x, y) => x.i - y.i);
  else delete line.waymarks;
}

/**
 * Adds a waymark on segment i at `p`, in among its others by where the segment was grabbed
 * (`grabbed`; `p` when not given), and bends the segment through them. Returns which one it is.
 */
export function addDraftingWaymark(line: DraftingLine, i: number, p: Point, grabbed: Point = p): number {
  const points = draftingWaymarks(line, i);
  const { a, b } = draftingSegment(line, i);
  const { c1, c2 } = draftingSegmentControls(line, i);
  const curve = { p0: a, c1, c2, p3: b };
  const at = nearestT(curve, grabbed);
  const index = points.filter((q) => nearestT(curve, q) < at).length;
  setDraftingWaymarks(line, i, [...points.slice(0, index), p, ...points.slice(index)]);
  return index;
}

export function moveDraftingWaymark(line: DraftingLine, i: number, k: number, p: Point): void {
  const points = draftingWaymarks(line, i);
  if (!points[k]) return;
  points[k] = p;
  setDraftingWaymarks(line, i, points);
}

/** Takes a waymark away; the segment's bent through the rest (straight again with none). */
export function removeDraftingWaymark(line: DraftingLine, i: number, k: number): void {
  setDraftingWaymarks(line, i, draftingWaymarks(line, i).filter((_, j) => j !== k));
}

/** Pulls handles out of node i towards `p` (as the pen does when you drag): a smooth node. */
export function pullDraftingHandles(line: DraftingLine, i: number, p: Point): void {
  const n = line.nodes[i];
  if (!n) return;
  n.out = { x: p.x, y: p.y };
  n.in = { x: 2 * n.x - p.x, y: 2 * n.y - p.y };
  n.smooth = true;
}

/**
 * Corner ↔ smooth (double-tap a node). Smooth: handles along the line between its neighbours,
 * a third of the way to each. Corner: no handles.
 */
export function toggleDraftingNodeSmooth(line: DraftingLine, i: number): void {
  const n = line.nodes[i];
  if (!n) return;
  if (n.in || n.out) {
    delete n.in;
    delete n.out;
    delete n.smooth;
    return;
  }
  const count = line.nodes.length;
  const prev = i > 0 ? line.nodes[i - 1] : line.closed ? line.nodes[count - 1] : null;
  const next = i < count - 1 ? line.nodes[i + 1] : line.closed ? line.nodes[0] : null;
  const from = prev ?? n, to = next ?? n;
  let dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return;
  dx /= len; dy /= len;
  if (prev) {
    const d = Math.hypot(n.x - prev.x, n.y - prev.y) / 3;
    n.in = { x: n.x - dx * d, y: n.y - dy * d };
  }
  if (next) {
    const d = Math.hypot(next.x - n.x, next.y - n.y) / 3;
    n.out = { x: n.x + dx * d, y: n.y + dy * d };
  }
  n.smooth = true;
}

/** The point on the line nearest `p`: which segment, how far along it (t, 0–1), and how far off. */
export function nearestOnDraftingLine(line: DraftingLine, p: Point): { segment: number; t: number; point: Point; distance: number } | null {
  let best: { segment: number; t: number; point: Point; distance: number } | null = null;
  for (let i = 0; i < draftingSegmentCount(line); i++) {
    // Straight segments with their controls a third of the way along, so `t` runs evenly.
    const { a, b } = draftingSegment(line, i);
    const { c1, c2 } = draftingSegmentControls(line, i);
    const N = 64;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const q = cubicAt(a, c1, c2, b, t);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (!best || d < best.distance) best = { segment: i, t, point: q, distance: d };
    }
  }
  return best;
}

/** Segment i's control points as they are, a straight one's a third of the way along it. */
function draftingSegmentControls(line: DraftingLine, i: number): { c1: Point; c2: Point } {
  const { a, b, c1, c2, straight } = draftingSegment(line, i);
  if (!straight) return { c1, c2 };
  return {
    c1: { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 },
    c2: { x: a.x + (2 * (b.x - a.x)) / 3, y: a.y + (2 * (b.y - a.y)) / 3 },
  };
}

/** Makes segment i straight again (removes its waymarks and the handles on its side of each end). */
export function straightenDraftingSegment(line: DraftingLine, i: number): void {
  setDraftingWaymarks(line, i, []);
}

/** Straightens every segment on `line`. */
export function straightenDraftingLine(line: DraftingLine): void {
  for (let i = 0; i < draftingSegmentCount(line); i++) {
    straightenDraftingSegment(line, i);
  }
}

/** Whether any segment on `line` is curved (has handles or waymarks). */
export function draftingLineHasCurves(line: DraftingLine): boolean {
  for (let i = 0; i < draftingSegmentCount(line); i++) {
    if (!draftingSegment(line, i).straight) return true;
  }
  return false;
}

/** Splits segment `i` at `t` (0–1), inserting a new node and returning its index. */
export function addDraftingNodeAt(line: DraftingLine, i: number, t: number): number {
  const count = draftingSegmentCount(line);
  if (i < 0 || i >= count) return -1;
  const A = line.nodes[i];
  const B = line.nodes[(i + 1) % line.nodes.length];
  if (!A || !B) return -1;
  const clamped = Math.max(0.01, Math.min(0.99, t));
  const lerp = (p: Point, q: Point, u: number): Point => ({
    x: p.x + (q.x - p.x) * u,
    y: p.y + (q.y - p.y) * u,
  });
  const seg = draftingSegment(line, i);
  let newNode: DraftingLine["nodes"][number];
  if (seg.straight) {
    newNode = lerp(seg.a, seg.b, clamped);
  } else {
    const q0 = lerp(seg.a, seg.c1, clamped);
    const q1 = lerp(seg.c1, seg.c2, clamped);
    const q2 = lerp(seg.c2, seg.b, clamped);
    const r0 = lerp(q0, q1, clamped);
    const r1 = lerp(q1, q2, clamped);
    const mid = lerp(r0, r1, clamped);
    A.out = q0;
    B.in = q2;
    newNode = { x: mid.x, y: mid.y, in: r0, out: r1, smooth: true };
  }
  if (line.waymarks) {
    const shifted = line.waymarks
      .filter((w) => w.i !== i)
      .map((w) => (w.i > i ? { ...w, i: w.i + 1 } : w));
    if (shifted.length) line.waymarks = shifted;
    else delete line.waymarks;
  }
  line.nodes.splice(i + 1, 0, newNode);
  return i + 1;
}

/** Every point that bounds the line: its nodes and their handles. */
export function draftingLineExtent(line: DraftingLine): Point[] {
  const pts: Point[] = [];
  for (const n of line.nodes) {
    pts.push({ x: n.x, y: n.y });
    if (n.in) pts.push(n.in);
    if (n.out) pts.push(n.out);
  }
  return pts;
}

/** The line as SVG path data, each point mapped by `map` (e.g. to the screen). */
export function draftingLinePathD(line: DraftingLine, map: (p: Point) => Point | null = (p) => p): string | null {
  if (line.nodes.length === 0) return null;
  const f = (p: Point) => {
    const q = map(p);
    return q ? `${q.x} ${q.y}` : null;
  };
  const start = f(line.nodes[0]);
  if (!start) return null;
  let d = `M ${start}`;
  for (let i = 0; i < draftingSegmentCount(line); i++) {
    const { c1, c2, b, straight } = draftingSegment(line, i);
    const end = f(b);
    if (!end) return null;
    if (straight) {
      d += ` L ${end}`;
    } else {
      const k1 = f(c1), k2 = f(c2);
      if (!k1 || !k2) return null;
      d += ` C ${k1} ${k2} ${end}`;
    }
  }
  if (line.closed) d += " Z";
  return d;
}

export interface DraftingText {
  id: string;
  /** Where the text sits: the middle of its first line, in pattern units. */
  x: number; y: number;
  text: string;
  /** In pattern units (96 per inch). */
  fontSize: number;
  unit: "in" | "cm";
  /** Clockwise, in degrees, around (x, y). */
  rotation?: number;
}

export const DRAFTING_TEXT_FONT = "sans-serif";
export const DRAFTING_TEXT_LINE_HEIGHT = 1.2;

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Width of one line of drafted text at `fontSize`; an estimate where there's no canvas (tests). */
function measureDraftingTextLine(text: string, fontSize: number): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    measureCtx.font = `100px ${DRAFTING_TEXT_FONT}`;
    return (measureCtx.measureText(text).width / 100) * fontSize;
  }
  return text.length * fontSize * 0.55;
}

/**
 * The box around a drafted text in its own frame: origin at (x, y), before rotation, in
 * pattern units. Lines are centred; the first line's middle is at y = 0 and each next line
 * is DRAFTING_TEXT_LINE_HEIGHT lower (as the text is drawn and exported).
 */
export function draftingTextBox(t: DraftingText): { x0: number; y0: number; x1: number; y1: number; lines: string[] } {
  const lines = (t.text || "").split("\n");
  const fs = t.fontSize;
  const w = Math.max(fs * 0.6, ...lines.map((l) => measureDraftingTextLine(l, fs)));
  const pad = fs * 0.15;
  const half = (DRAFTING_TEXT_LINE_HEIGHT * fs) / 2;
  return {
    x0: -w / 2 - pad,
    x1: w / 2 + pad,
    y0: -half - pad,
    y1: (lines.length - 1) * DRAFTING_TEXT_LINE_HEIGHT * fs + half + pad,
    lines,
  };
}

/** Maps a point in a text's own frame (see draftingTextBox) to pattern units. */
export function draftingTextToPattern(t: DraftingText, p: { x: number; y: number }): { x: number; y: number } {
  const r = ((t.rotation || 0) * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return { x: t.x + p.x * c - p.y * s, y: t.y + p.x * s + p.y * c };
}

/** The middle of a text's box, in pattern units: what it rotates and scales around. */
export function draftingTextCenter(t: DraftingText): { x: number; y: number } {
  const b = draftingTextBox(t);
  return draftingTextToPattern(t, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
}

/** Sets a text's rotation or font size while keeping its box's middle where it is. */
export function transformDraftingTextAboutCenter(t: DraftingText, change: { rotation?: number; fontSize?: number }) {
  const c = draftingTextCenter(t);
  if (change.rotation !== undefined) t.rotation = ((change.rotation % 360) + 360) % 360;
  if (change.fontSize !== undefined) t.fontSize = change.fontSize;
  const b = draftingTextBox(t);
  const off = draftingTextToPattern({ ...t, x: 0, y: 0 }, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
  t.x = c.x - off.x;
  t.y = c.y - off.y;
}

export interface CalibrateSettings {
  points: Point[];
  width: number;
  height: number;
  unit: "in" | "cm";
  calibrationMode: "2in" | "5cm" | "custom_marker" | "custom_grid";
  handleUnitsX: number;
  handleUnitsY: number;
  showMovement?: boolean;
  moveAmount?: string;
  moveUnit?: "in" | "cm";
}

export interface ProjectSettings extends CalibrateSettings {
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  zoom: number;
  panX: number;
  panY: number;
  lineWeight: number;
  isCalibrating: boolean;
  isMagnifying: boolean;
  showLayers: boolean;
  /** The page shown, for a pattern with pages (fabrics laid out beside it): its id, "pattern" when unset. */
  page?: string;
  /**
   * Where that page is in the pattern, in pattern pixels (set as it's drawn, see rendering.ts):
   * the view is centred on it, not on the whole pattern. Unset for a pattern without pages.
   */
  pageRect?: { x: number; y: number; w: number; h: number } | null;
  activePointIndex: number | null;
  showGrid: boolean;
  showWrongSide: boolean;
  isZoomedOut: boolean;

  // Saved view for zoom-out mode
  savedZoom: number;
  savedPanX: number;
  savedPanY: number;

  // Guidelines properties
  showGuideline: boolean;
  lines: Line[];
  selectedLineIndex: number;
  isDrawing: boolean;
  isWaitingToDrawNewLine: boolean;
  isMirroring?: boolean;
  mirrorSide?: "left" | "right";
  mirroredLineIndex?: number;

  patternScale: number;
  savedCalibrationContext: CalibrationContext | null;
  showScaleMenu: boolean;
  /** The rotation toolbar is open. */
  showRotateMenu: boolean;
  /** The line width toolbar is open. */
  showLineWeightMenu: boolean;

  // Drafting properties
  showDraftingToolbar: boolean;
  draftingMode: "none" | "rectangle" | "line" | "text";
  rectangles: Rectangle[];
  selectedRectangleIndex: number;
  isWaitingToDrawNewRectangle: boolean;
  draftingLines: DraftingLine[];
  draftingTexts: DraftingText[];
  selectedDraftingLineIndex: number;
  /** The drafted line the pen is adding points to, or -1. */
  penLineIndex: number;
  selectedDraftingTextIndex: number;
  textModalState: {
    isOpen: boolean;
    text: string;
    x: number;
    y: number;
    textId?: string;
  };
}

export const session = {
  isScaleWarningDismissed: false
};

export function isTouchScreenDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "ontouchstart" in window ||
    (navigator.maxTouchPoints != null && navigator.maxTouchPoints > 0) ||
    (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches)
  );
}

export const settings: ProjectSettings = {
  // Calibration Defaults
  width: 24,
  height: 18,
  points: [],
  unit: "in",
  calibrationMode: "custom_grid",
  handleUnitsX: 2,
  handleUnitsY: 2,
  showMovement: isTouchScreenDevice(),
  moveAmount: "1/8",

  // Projection Defaults
  rotation: 0,
  flipH: false,
  flipV: false,
  zoom: 1,
  panX: 0,
  panY: 0,
  lineWeight: 1,
  isCalibrating: true,
  isMagnifying: false,
  showLayers: false,
  activePointIndex: null,
  showGrid: false,
  showWrongSide: true,
  isZoomedOut: false,

  savedZoom: 1,
  savedPanX: 0,
  savedPanY: 0,

  // Guidelines Defaults
  showGuideline: false,
  lines: [],
  selectedLineIndex: -1,
  isDrawing: false,
  isWaitingToDrawNewLine: false,
  isMirroring: false,
  mirrorSide: "left",
  mirroredLineIndex: -1,

  patternScale: 100,
  savedCalibrationContext: null,
  showScaleMenu: false,
  showRotateMenu: false,
  showLineWeightMenu: false,

  showDraftingToolbar: false,
  draftingMode: "none",
  rectangles: [],
  selectedRectangleIndex: -1,
  isWaitingToDrawNewRectangle: false,
  draftingLines: [],
  draftingTexts: [],
  selectedDraftingLineIndex: -1,
  penLineIndex: -1,
  selectedDraftingTextIndex: -1,
  textModalState: { isOpen: false, text: "", x: 0, y: 0 },
};

/**
 * One thing is selected at a time: a guideline, a drafted line, a rectangle or a text. Selecting
 * one (an index of 0 or more) deselects the other three, wherever in the code that happens.
 */
export const SELECTION_KEYS = [
  "selectedLineIndex",
  "selectedRectangleIndex",
  "selectedDraftingLineIndex",
  "selectedDraftingTextIndex",
] as const;

(function makeSelectionExclusive() {
  const values = {} as Record<(typeof SELECTION_KEYS)[number], number>;
  for (const key of SELECTION_KEYS) {
    values[key] = settings[key];
    Object.defineProperty(settings, key, {
      enumerable: true,
      configurable: true,
      get: () => values[key],
      set: (value: number) => {
        values[key] = value;
        if (value >= 0) {
          for (const other of SELECTION_KEYS) if (other !== key) values[other] = -1;
        }
      },
    });
  }
})();

function stripPatternSpecificFields(obj: any) {
  if (!obj || typeof obj !== "object") return;
  delete obj.isCalibrating;
  delete obj.patternScale;
  delete obj.savedCalibrationContext;
  delete obj.isZoomedOut;
  delete obj.lineWeight;
  delete obj.lines;
  delete obj.rectangles;
  delete obj.draftingLines;
  delete obj.draftingTexts;
  delete obj.rotation;
  delete obj.flipH;
  delete obj.flipV;
  delete obj.zoom;
  delete obj.panX;
  delete obj.panY;
  delete obj.page;
  delete obj.pageRect;
  delete obj.selectedLineIndex;
  delete obj.selectedRectangleIndex;
  delete obj.selectedDraftingLineIndex;
  delete obj.penLineIndex;
  delete obj.selectedDraftingTextIndex;
  delete obj.showDraftingToolbar;
  delete obj.draftingMode;
  delete obj.isWaitingToDrawNewRectangle;
  delete obj.isWaitingToDrawNewLine;
  delete obj.isDrawing;
  delete obj.textModalState;
}

const initialLocal = localStorage.getItem(STORAGE_KEYS.PROJECT_SETTINGS);
if (initialLocal) {
  try { 
    const parsed = JSON.parse(initialLocal);
    stripPatternSpecificFields(parsed);
    if (parsed.showMovement === undefined) {
      parsed.showMovement = isTouchScreenDevice();
    }
    Object.assign(settings, parsed);
  } catch (e) {}
}

/**
 * In extended mode the corners in `settings.points` are the controller's view of the projector's
 * (src/lib/extend): what's saved is the one-window calibration, kept apart from them.
 */
let persistPointsOverride: (() => Point[]) | null = null;
export function setPersistPointsOverride(fn: (() => Point[]) | null) {
  persistPointsOverride = fn;
}

/**
 * Persists the current projection and calibration settings to localStorage and IndexedDB.
 */
/** Drops what belongs to one pattern and fills in settings added since they were saved. */
function normalizeSavedSettings(saved: any) {
  stripPatternSpecificFields(saved);
  // Overlays that were taken out: the border is part of the grid now.
  delete saved.showBorder;
  delete saved.showPaper;
  delete saved.showFlipLines;
  if (saved.showMovement === undefined) {
    saved.showMovement = isTouchScreenDevice();
  }
}

export async function saveSettings() {
  markExtendStateDirty();
  // Create a copy to avoid side effects on the live settings object
  const toSave = JSON.parse(JSON.stringify(settings));
  if (persistPointsOverride) toSave.points = JSON.parse(JSON.stringify(persistPointsOverride()));
  // Remove ephemeral and pattern-specific states we don't want to persist globally
  delete toSave.showGuideline;
  delete toSave.isMagnifying;
  delete toSave.showScaleMenu;
  delete toSave.showRotateMenu;
  delete toSave.showLineWeightMenu;
  stripPatternSpecificFields(toSave);

  localStorage.setItem(STORAGE_KEYS.PROJECT_SETTINGS, JSON.stringify(toSave));
  const { setConfig, updateProjectView } = await import("@/lib/storage");
  await setConfig("projector-settings", toSave);

  if (state.currentProjectId) {
    await updateProjectView(state.currentProjectId, {
      rotation: settings.rotation,
      flipH: settings.flipH,
      flipV: settings.flipV,
      zoom: 1,
      panX: settings.panX,
      panY: settings.panY,
      page: settings.page,
    });
    if (state.currentSvg) {
      const { writePatternBlock } = await import("@/lib/pattern-block");
      const { syncMarkingsInSvg } = await import("./edits");
      const withBlock = writePatternBlock(state.currentSvg, {
        id: state.currentProjectId,
        project: {
          lines: settings.lines,
          lineWeight: settings.lineWeight,
        },
      });
      const updatedSvg = syncMarkingsInSvg(withBlock, {
        rectangles: settings.rectangles,
        draftingLines: settings.draftingLines,
        draftingTexts: settings.draftingTexts,
      });
      if (updatedSvg !== state.currentSvg) {
        // Guidelines and drawings are changes to save; the line weight and the block aren't.
        const drawings = drawingsKey();
        const settingsOnly = drawings === savedDrawings;
        savedDrawings = drawings;
        state.currentSvg = updatedSvg;
        const { savePattern } = await import("@/lib/save");
        await savePattern({
          projectId: state.currentProjectId,
          svg: updatedSvg,
          name: state.currentFileName || "pattern.svg",
          silent: true,
          workingCopyOnly: true,
          settingsOnly,
        });
      }
    }
  }
}

/** What's drawn on the pattern in Project, as it was last read or saved. */
let savedDrawings = "";

function drawingsKey(): string {
  return JSON.stringify([settings.lines, settings.rectangles, settings.draftingLines, settings.draftingTexts]);
}

export function resetPatternState() {
  settings.rotation = 0;
  settings.flipH = false;
  settings.flipV = false;
  settings.zoom = 1;
  settings.panX = 0;
  settings.panY = 0;
  settings.lineWeight = 1;
  settings.lines = [];
  settings.rectangles = [];
  settings.draftingLines = [];
  settings.draftingTexts = [];
  settings.patternScale = 100;
  settings.savedCalibrationContext = getSessionCalibration();
  settings.selectedLineIndex = -1;
  settings.selectedRectangleIndex = -1;
  settings.selectedDraftingLineIndex = -1;
  settings.penLineIndex = -1;
  settings.selectedDraftingTextIndex = -1;
  settings.showDraftingToolbar = false;
  settings.draftingMode = "none";
  settings.isWaitingToDrawNewRectangle = false;
  settings.isWaitingToDrawNewLine = false;
  settings.isDrawing = false;
  settings.textModalState = { isOpen: false, text: "", x: 0, y: 0 };
  savedDrawings = drawingsKey();
}

export async function loadPatternSettings(_fileName: string) {
  session.isScaleWarningDismissed = false;
  
  const defaultLineWeight = 1;

  const { getProject } = await import("@/lib/storage");
  const { readPatternBlock } = await import("@/lib/pattern-block");
  const { mayHaveMarkings, readMarkingsFromSvgEl } = await import("./edits");
  const project = state.currentProjectId ? await getProject(state.currentProjectId) : undefined;
  const view = project?.view;
  const blockProject = state.currentSvg ? readPatternBlock(state.currentSvg)?.project : undefined;
  let markings: ReturnType<typeof readMarkingsFromSvgEl> = null;
  if (state.currentSvg && typeof DOMParser !== "undefined" && mayHaveMarkings(state.currentSvg)) {
    const doc = new DOMParser().parseFromString(state.currentSvg, "image/svg+xml");
    const svgEl = doc.documentElement as unknown as SVGSVGElement | null;
    if (svgEl && svgEl.tagName.toLowerCase() === "svg") {
      markings = readMarkingsFromSvgEl(svgEl, state.unit);
    }
  }

  const hasLegacyEditCamera = view?.zoom !== undefined && view.zoom !== 1;
  settings.rotation = view?.rotation ?? 0;
  settings.flipH = view?.flipH ?? false;
  settings.flipV = view?.flipV ?? false;
  settings.zoom = 1;
  settings.panX = hasLegacyEditCamera ? 0 : (view?.panX ?? 0);
  settings.panY = hasLegacyEditCamera ? 0 : (view?.panY ?? 0);
  settings.page = view?.page;
  settings.lineWeight = blockProject?.lineWeight ?? defaultLineWeight;
  settings.lines = (blockProject?.lines as any[]) ?? [];
  settings.rectangles = markings?.rectangles ?? (blockProject?.rectangles as any[]) ?? [];
  settings.draftingLines = normalizeDraftingLines(markings?.draftingLines ?? blockProject?.draftingLines);
  settings.draftingTexts = markings?.draftingTexts ?? (blockProject?.draftingTexts as any[]) ?? [];
  settings.patternScale = 100;
  settings.savedCalibrationContext = getSessionCalibration();
  settings.selectedLineIndex = -1;
  settings.selectedRectangleIndex = -1;
  settings.selectedDraftingLineIndex = -1;
  settings.penLineIndex = -1;
  settings.selectedDraftingTextIndex = -1;
  settings.showDraftingToolbar = false;
  settings.draftingMode = "none";
  settings.isWaitingToDrawNewRectangle = false;
  settings.isWaitingToDrawNewLine = false;
  settings.isDrawing = false;
  settings.textModalState = { isOpen: false, text: "", x: 0, y: 0 };
  savedDrawings = drawingsKey();
}

export let settingsLoaded = false;
let loadSettingsPromise: Promise<void> | null = null;
export async function loadSettings() {
  if (settingsLoaded) return;
  if (loadSettingsPromise) return loadSettingsPromise;

  loadSettingsPromise = (async () => {
    const local = localStorage.getItem(STORAGE_KEYS.PROJECT_SETTINGS);
    if (local) {
      try { 
        const parsed = JSON.parse(local);
        normalizeSavedSettings(parsed);
        Object.assign(settings, parsed);
      } catch (e) {}
    }

    try {
      const { getConfig } = await import("@/lib/storage");
      const res = await getConfig<any>("projector-settings");
      if (res) {
        normalizeSavedSettings(res);
        delete res.isMirroring;
        delete res.mirrorSide;
        delete res.mirroredLineIndex;
        Object.assign(settings, res);
      }
      settingsLoaded = true;
    } catch {
      // No saved settings to load.
    }
  })();
  return loadSettingsPromise;
}

/**
 * Resets the projection view to default (centered, no rotation).
 */
export function resetSession() {
  session.isScaleWarningDismissed = false;
  settings.rotation = 0;
  settings.flipH = false;
  settings.flipV = false;
  settings.zoom = 1;
  settings.panX = 0;
  settings.panY = 0;
  settings.points = [];
  settings.isMirroring = false;
  settings.mirrorSide = "left";
  settings.mirroredLineIndex = -1;
  saveSettings();
}

/**
 * Nudges the pattern in a given direction by an amount specified in moveUnit/unit.
 * Automatically converts step delta into calibration units.
 */
export function nudgePattern(
  s: ProjectSettings,
  direction: "up" | "down" | "left" | "right",
  amount: number,
  moveUnit: "in" | "cm" = state.unit || s.unit || "in"
) {
  let stepInCalUnits = amount;
  if (moveUnit === "cm" && s.unit === "in") {
    stepInCalUnits = amount / 2.54;
  } else if (moveUnit === "in" && s.unit === "cm") {
    stepInCalUnits = amount * 2.54;
  }

  if (direction === "up") s.panY = (s.panY ?? 0) - stepInCalUnits;
  else if (direction === "down") s.panY = (s.panY ?? 0) + stepInCalUnits;
  else if (direction === "left") s.panX = (s.panX ?? 0) - stepInCalUnits;
  else if (direction === "right") s.panX = (s.panX ?? 0) + stepInCalUnits;
}

export function getProjectorMatrix3x3(s: ProjectSettings, pdfW: number, pdfH: number, includePerspective = true, extraTransform?: Matrix3x3): Matrix3x3 {
  const calMatrix: Matrix3x3 = includePerspective ? getPerspectiveMatrix(s.points, s.width, s.height) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return mmul(calMatrix, getPatternToMatMatrix(s, pdfW, pdfH, extraTransform));
}

export function getProjectorMatrix(s: ProjectSettings, pdfW: number, pdfH: number, includePerspective = true, extraTransform?: Matrix3x3): string {
  return toMatrix3dString(getProjectorMatrix3x3(s, pdfW, pdfH, includePerspective, extraTransform));
}

/**
 * Generates the CSS filter string for image erosion.
 * This now simply points to a single, dynamically updated SVG filter.
 */
export function getQualityFilter(weight: number, isMagnifying: boolean): string {
  if (isMagnifying || weight <= 0) return "none";
  return "url(#image-erode)";
}

/**
 * Generates a CSS filter string for theme-based thickening and coloring.
 */
export function getThemeFilter(recolourHex?: string): string {
  const result = ["url(#push-darks)", "contrast(1.5)"]; // These are always applied for theme
  if (recolourHex) result.push("url(#recolor)");
  return result.join(" ");
}

/** Calculates feColorMatrix values to map black to target hex and white to black */
export function getRecolourMatrix(hex: string): string {
  const v = hex.replace("#", "");
  const n = v.length === 3 ? `${v[0]}${v[0]}${v[1]}${v[1]}${v[2]}${v[2]}` : v;
  const p = parseInt(n, 16);
  const r = ((p >> 16) & 255) / 255, g = ((p >> 8) & 255) / 255, b = (p & 255) / 255;

  return [
    `${(-r * 0.2126).toFixed(4)} ${(-r * 0.7152).toFixed(4)} ${(-r * 0.0722).toFixed(4)} 0 ${r.toFixed(4)}`,
    `${(-g * 0.2126).toFixed(4)} ${(-g * 0.7152).toFixed(4)} ${(-g * 0.0722).toFixed(4)} 0 ${g.toFixed(4)}`,
    `${(-b * 0.2126).toFixed(4)} ${(-b * 0.7152).toFixed(4)} ${(-b * 0.0722).toFixed(4)} 0 ${b.toFixed(4)}`,
    "0 0 0 1 0",
  ].join("\n");
}


export function resetPoints(width: number, height: number, customSettings = settings) {
  const tw = customSettings.width;
  const th = customSettings.height;
  const scale = Math.min((width * 0.8) / tw, (height * 0.8) / th);
  const w = tw * scale;
  const h = th * scale;
  const ox = (width - w) / 2, oy = (height - h) / 2;

  customSettings.points = [
    { x: ox, y: oy },
    { x: ox + w, y: oy },
    { x: ox + w, y: oy + h },
    { x: ox, y: oy + h },
  ];
}

/**
 * The zoomed-out overview: the whole pattern fitted to the workspace, rotated and flipped the
 * way it is projected on the mat. `matrix` maps pattern px to workspace px; `center` is where
 * the pattern's centre lands, and offsets from it are in mat-aligned px times `fitScale`.
 */
interface Insets { top: number; right: number; bottom: number; left: number }

/**
 * Room (px) the overview leaves clear for the rail and toolbars in their usual places, so none
 * of the pattern is hidden behind them: toolbars along the top, and the rail down the left (or
 * along the bottom when it's turned sideways).
 */
export function getZoomOutInsets(): Insets {
  let sideways = false;
  try {
    sideways = localStorage.getItem(STORAGE_KEYS.RAIL_ORIENTATION) === "horizontal";
  } catch {
    // Storage can be off: the rail is upright then.
  }
  return sideways
    ? { top: 76, right: 24, bottom: 84, left: 24 }
    : { top: 76, right: 24, bottom: 24, left: 84 };
}

export function getZoomedOutView(
  s: ProjectSettings,
  rect: { width: number; height: number },
  totalW: number,
  totalH: number,
  insets: Insets = getZoomOutInsets()
): { matrix: Matrix3x3; fitScale: number; center: Point } {
  // Fits what's shown: the page, for a pattern with pages.
  const area = shownArea(s, totalW, totalH);
  const w = area.w * PDF_TO_CSS_UNITS;
  const h = area.h * PDF_TO_CSS_UNITS;
  const rad = (s.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
  // Fit the rotated pattern's bounding box.
  const boxW = cos * w + sin * h;
  const boxH = sin * w + cos * h;
  // Fit and centre in the area the rail and toolbars leave clear.
  const areaW = Math.max(1, rect.width - insets.left - insets.right);
  const areaH = Math.max(1, rect.height - insets.top - insets.bottom);
  const fitScale = Math.min(areaW / boxW, areaH / boxH);
  const center = { x: insets.left + areaW / 2, y: insets.top + areaH / 2 };
  const matrix = mmul(
    matTranslate(center.x, center.y),
    mmul(matScale(fitScale, fitScale),
      mmul(matRotate(s.rotation),
        mmul(matScale(s.flipH ? -1 : 1, s.flipV ? -1 : 1), matTranslate(-(area.x * PDF_TO_CSS_UNITS + w / 2), -(area.y * PDF_TO_CSS_UNITS + h / 2)))))
  );
  return { matrix, fitScale, center };
}

export function getPatternToMatMatrix(s: ProjectSettings, pdfW: number, pdfH: number, extraTransform?: Matrix3x3): Matrix3x3 {
  const unitFactor = s.unit === "in" ? 1 : 2.54, matDPI = 96;
  const mcx = s.width / 2, mcy = s.height / 2;
  const pxToUnits = unitFactor / matDPI;

  const T_pan = matTranslate(s.panX, s.panY);
  const T_mat_center = matTranslate(mcx, mcy);
  const S_to_units = matScale(pxToUnits, pxToUnits);
  const scale = (s.patternScale || 100) / 100;
  const S_patternScale = matScale(scale, scale);
  const S_zoom = matScale(s.zoom, s.zoom);
  const R = matRotate(s.rotation);
  const F = matScale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  const middle = shownCenter(s, pdfW, pdfH);
  const T_origin = matTranslate(-middle.x * pxToUnits, -middle.y * pxToUnits);

  const patternTransform = extraTransform ? mmul(S_to_units, extraTransform) : S_to_units;
  return mmul(T_pan, mmul(T_mat_center, mmul(S_zoom, mmul(R, mmul(F, mmul(S_patternScale, mmul(T_origin, patternTransform)))))));
}

/**
 * The part of the pattern the view is centred on (in pattern pixels): the page shown, or all of
 * it. With no pan, its middle is in the middle of the mat.
 */
export function shownArea(s: ProjectSettings, pdfW: number, pdfH: number): { x: number; y: number; w: number; h: number } {
  const page = s.pageRect;
  return page && page.w > 0 && page.h > 0 ? page : { x: 0, y: 0, w: pdfW, h: pdfH };
}

/** The middle of what's shown, in pattern pixels (see shownArea). */
function shownCenter(s: ProjectSettings, pdfW: number, pdfH: number): Point {
  const a = shownArea(s, pdfW, pdfH);
  return { x: a.x + a.w / 2, y: a.y + a.h / 2 };
}

export function getMatToPatternMatrix(s: ProjectSettings, pdfW: number, pdfH: number, extraTransform?: Matrix3x3): Matrix3x3 {
  const unitFactor = s.unit === "in" ? 1 : 2.54, matDPI = 96;
  const mcx = s.width / 2, mcy = s.height / 2;
  const pxToUnits = unitFactor / matDPI;

  const invT_pan = matTranslate(-s.panX, -s.panY);
  const invT_mat_center = matTranslate(-mcx, -mcy);
  const invS_zoom = matScale(1 / s.zoom, 1 / s.zoom);
  const invR = matRotate(-s.rotation);
  const invF = matScale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  const scale = (s.patternScale || 100) / 100;
  const invS_patternScale = matScale(1 / scale, 1 / scale);
  const middle = shownCenter(s, pdfW, pdfH);
  const invT_origin = matTranslate(middle.x * pxToUnits, middle.y * pxToUnits);
  const invS_to_units = matScale(1 / pxToUnits, 1 / pxToUnits);

  let baseMatToPattern = mmul(invS_to_units, mmul(invT_origin, mmul(invS_patternScale, mmul(invF, mmul(invR, mmul(invS_zoom, mmul(invT_mat_center, invT_pan)))))));
  if (extraTransform) {
    baseMatToPattern = mmul(extraTransform, baseMatToPattern);
  }
  return baseMatToPattern;
}

export function decomposeUserMatrix(s: ProjectSettings, U: Matrix3x3, pdfW: number, pdfH: number) {
  const unitFactor = s.unit === "in" ? 1 : 2.54, matDPI = 96;
  const mcx = s.width / 2, mcy = s.height / 2;
  const pxToUnits = unitFactor / matDPI;

  const invS_to_units = matScale(1 / pxToUnits, 1 / pxToUnits);
  const middle = shownCenter(s, pdfW, pdfH);
  const invT_origin = matTranslate(middle.x * pxToUnits, middle.y * pxToUnits);
  const scale = (s.patternScale || 100) / 100;
  const invS_patternScale = matScale(1 / scale, 1 / scale);
  const invC = mmul(invS_to_units, mmul(invT_origin, invS_patternScale));

  const H = mmul(U, invC);
  const invT_mat_center = matTranslate(-mcx, -mcy);
  const V = mmul(invT_mat_center, H);

  s.panX = V[2];
  s.panY = V[5];

  const L00 = V[0], L01 = V[1];
  const L10 = V[3], L11 = V[4];

  let zoom = Math.sqrt(L00 * L00 + L10 * L10);
  if (zoom < 1e-6) zoom = 1;
  s.zoom = zoom;

  const det = L00 * L11 - L01 * L10;
  const R00 = L00 / zoom;
  const R10 = L10 / zoom;

  let rad = 0;
  if (det >= 0) {
    s.flipH = false;
    s.flipV = false;
    rad = Math.atan2(R10, R00);
  } else {
    s.flipH = true;
    s.flipV = false;
    rad = Math.atan2(-R10, -R00);
  }

  let rotation = (rad * 180) / Math.PI;
  s.rotation = (rotation % 360 + 360) % 360;
}

/**
 * The mirror in effect: the guideline it reflects across (the one it was turned on with, not
 * whichever guideline is selected now) and the side that's kept. Null when not mirroring.
 */
export function getActiveMirror(s: Pick<ProjectSettings, "isMirroring" | "isCalibrating" | "lines" | "mirroredLineIndex" | "mirrorSide">):
  { index: number; line: Line; side: "left" | "right" } | null {
  if (!s.isMirroring || s.isCalibrating) return null;
  const index = s.mirroredLineIndex ?? -1;
  if (index < 0 || index >= s.lines.length) return null;
  return { index, line: s.lines[index], side: s.mirrorSide || "left" };
}

export function getFlipAlongLineMatrix(line: [Point, Point]): Matrix3x3 {
  const [p0, p1] = line;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const rad = Math.atan2(dy, dx);
  const deg = (rad * 180) / Math.PI;

  const T_p0 = matTranslate(p0.x, p0.y);
  const R_deg = matRotate(deg);
  const S_flip = matScale(1, -1);
  const R_neg_deg = matRotate(-deg);
  const T_neg_p0 = matTranslate(-p0.x, -p0.y);

  return mmul(T_p0, mmul(R_deg, mmul(S_flip, mmul(R_neg_deg, T_neg_p0))));
}

export function calculateLineDistance(line: Line): number {
  const [p0, p1] = line.points;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const distInPixels = Math.sqrt(dx * dx + dy * dy);
  let d = distInPixels / 96;
  if (line.unit === "cm") {
    d *= 2.54;
  }
  return d;
}

function calculateLineAngle(line: Line, isConstrained = false): number {
  const [p0, p1] = line.points;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  let a = (Math.atan2(-dy, dx) * 180) / Math.PI;
  if (a < 0) a += 360;
  if (isConstrained) {
    a = Math.round(a / 45) * 45;
  }
  if (a === 360) a = 0;
  return a;
}

export function updateLineMeasurements(line: Line, isConstrained = false): Line {
  const distance = calculateLineDistance(line).toFixed(3);
  const angle = calculateLineAngle(line, isConstrained).toFixed(0);
  return { ...line, distance, angle };
}

export function createLine(p0: Point, p1: Point, unit: "in" | "cm" = state.unit): Line {
  const line: Line = {
    points: [p0, p1],
    distance: "0",
    angle: "0",
    unit,
    arrowEndIndex: 1,
  };
  return updateLineMeasurements(line);
}


