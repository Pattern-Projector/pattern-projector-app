/**
 * Waypoints: points a traced curve goes through, between two of its points. Dropped with the
 * points tool on a line, they bend it into one smooth curve through them (Hobby's curve, as
 * METAFONT draws it), which follows the printed line under it when the pattern is a photo or scan.
 *
 * The curve is what's kept in the pattern; the waypoints are kept beside it (in the path's data)
 * only so they can be moved or deleted later. It's as few cubics as stay within WAYPOINT_TOLERANCE
 * of Hobby's curve, so most lines are still one; the points between a line's cubics are made
 * here, not placed by the user, and aren't shown or picked as points. A line and its cubics are a
 * run: the curves from `start`, `count` of them.
 *
 * Each line's waypoints are stored relative to its two ends, so moving or turning the piece keeps
 * them, and with the curve's shape, so a line changed some other way (its handles moved by hand,
 * or edited in another app) drops them and is left as it is. A line of one cubic is stored under
 * `waypoints` as it always has been, so older versions of the app still read it; a line of more
 * is stored under `waypointRuns`, which they leave alone.
 */
import { paperScope } from "../state";
import { fitCubic, fitError, fromLineFrame, hobbyWithin, inkAlongCurve, nearestT, toLineFrame, cubicPoint, type Cubic, type WeightedPt } from "@/lib/curve-fit";
import type { Pt } from "@/lib/line-snap";
import { inkPoint } from "../ink";

/** One line's waypoints, as kept in path.data.waypoints (one cubic) or path.data.waypointRuns. */
interface StoredLine {
  /** Which line of the path it starts at (a hint: points added or deleted before it move it on). */
  i: number;
  /** How many cubics it is (one when it's not given). */
  n?: number;
  /** The curve's handles (and the points between its cubics), relative to its ends: how it's
   * known to be unchanged. */
  h: number[];
  /** The waypoints, relative to its ends. */
  p: [number, number][];
}

/** A line with waypoints: its first curve, how many curves it is, and its waypoints (in the
 * path's coordinates). */
interface Run {
  start: number;
  count: number;
  points: paper.Point[];
}

/** A waypoint: the line it's on (its first curve), and which of that line's waypoints. */
export interface WaypointRef {
  path: paper.Path;
  curve: number;
  index: number;
  /** Not one yet: one of the two shown on a curved line that has none (see ghostWaypoints). */
  ghost?: boolean;
}

/** How far (pattern units, 96 an inch) the curve may be from a waypoint, or from Hobby's curve. */
const WAYPOINT_TOLERANCE = 2;
/** How much a waypoint counts against one place the ink was found. */
const WAYPOINT_WEIGHT = 20;
/** How far either side of the curve to look for the printed line: about 1/10", so it doesn't
 * jump to the next size's line. Pattern units. */
const INK_RADIUS = 10;
const SIGNATURE_TOLERANCE = 1e-3;

// ---- Relative to a line's ends ----

const toRel = toLineFrame;
const fromRel = fromLineFrame;

/** A one-cubic line's handles relative to its ends (as vectors, so with the ends at 0,0). */
function curveSignature(curve: paper.Curve): number[] {
  const a = curve.point1, b = curve.point2;
  const origin = { x: 0, y: 0 };
  const end = { x: b.x - a.x, y: b.y - a.y };
  const h1 = toRel(origin, end, curve.handle1);
  const h2 = toRel(origin, end, curve.handle2);
  return [h1[0], h1[1], h2[0], h2[1]];
}

/** A line's shape relative to its ends: its handles, and the points between its cubics. */
function runSignature(path: paper.Path, start: number, count: number): number[] {
  if (count === 1) return curveSignature(path.curves[start]);
  const curves = path.curves.slice(start, start + count);
  const a = curves[0].point1, b = curves[count - 1].point2;
  const out: number[] = [];
  curves.forEach((c, k) => {
    if (k) out.push(...toRel(a, b, c.point1));
    out.push(...toRel(a, b, c.point1.add(c.handle1)), ...toRel(a, b, c.point2.add(c.handle2)));
  });
  return out;
}

const sameSignature = (x: number[], y: number[]) => x.length === y.length && x.every((v, k) => Math.abs(v - y[k]) < SIGNATURE_TOLERANCE);

const stored = (path: paper.Path): StoredLine[] => [
  ...(Array.isArray(path.data?.waypoints) ? path.data.waypoints : []),
  ...(Array.isArray(path.data?.waypointRuns) ? path.data.waypointRuns : []),
];

function store(path: paper.Path, lines: StoredLine[]) {
  const data = { ...(path.data || {}) };
  const single = lines.filter((l) => (l.n ?? 1) === 1).map(({ i, h, p }) => ({ i, h, p }));
  const runs = lines.filter((l) => (l.n ?? 1) > 1);
  if (single.length) data.waypoints = single;
  else delete data.waypoints;
  if (runs.length) data.waypointRuns = runs;
  else delete data.waypointRuns;
  path.data = data;
}

/**
 * The path's lines that have waypoints, in order, with them (in the path's own coordinates).
 * Lines that have changed since (their handles moved by hand, or the line itself deleted) lose
 * theirs.
 */
function waypointRuns(path: paper.Path): Run[] {
  const lines = stored(path);
  if (!lines.length || !paperScope) return [];
  const curves = path.curves;
  const used = new Set<number>();
  const kept: StoredLine[] = [];
  const out: Run[] = [];
  const fits = (s: number, n: number, h: number[]) => {
    if (s < 0 || s + n > curves.length) return false;
    for (let k = s; k < s + n; k++) if (used.has(k)) return false;
    return sameSignature(runSignature(path, s, n), h);
  };
  // The same line first; failing that, the line now with that shape (points added or deleted
  // before it moved it along).
  const place = (line: StoredLine, n: number): number => {
    if (fits(line.i, n, line.h)) return line.i;
    for (let s = 0; s + n <= curves.length; s++) if (fits(s, n, line.h)) return s;
    return -1;
  };
  for (const line of lines) {
    const n = line.n ?? 1;
    const s = place(line, n);
    if (s < 0 || !line.p.length) continue;
    for (let k = s; k < s + n; k++) used.add(k);
    const a = curves[s].point1, b = curves[s + n - 1].point2;
    out.push({
      start: s,
      count: n,
      points: line.p.map((rel) => {
        const p = fromRel(a, b, rel);
        return new paperScope!.Point(p.x, p.y);
      }),
    });
    kept.push({ ...line, i: s });
  }
  if (kept.length !== lines.length || kept.some((l, k) => l.i !== lines[k].i)) store(path, kept);
  return out.sort((x, y) => x.start - y.start);
}

/** Each of the path's lines that has waypoints (by its first curve), with them. */
export function waypointLines(path: paper.Path): Map<number, paper.Point[]> {
  return new Map(waypointRuns(path).map((r) => [r.start, r.points]));
}

/** The line with waypoints a curve is part of, if it's one. */
function runAt(path: paper.Path, curveIndex: number): Run | null {
  return waypointRuns(path).find((r) => curveIndex >= r.start && curveIndex < r.start + r.count) ?? null;
}

/** The curves of the line a curve is part of: more than one when its waypoints made it so. */
export function lineCurves(path: paper.Path, curve: paper.Curve): paper.Curve[] {
  const run = runAt(path, curve.index);
  return run ? path.curves.slice(run.start, run.start + run.count) : [curve];
}

/** The points made between a line's cubics: not the user's, so not shown or picked. */
function generatedSegments(path: paper.Path): Set<paper.Segment> {
  const out = new Set<paper.Segment>();
  for (const r of waypointRuns(path)) for (let k = r.start + 1; k < r.start + r.count; k++) out.add(path.segments[k]);
  return out;
}

/** The path's points the user placed: all but those made between a line's cubics. */
export function userSegments(path: paper.Path): paper.Segment[] {
  const made = generatedSegments(path);
  return made.size ? path.segments.filter((s) => !made.has(s)) : path.segments;
}

/** How far along a line (from its first point) the nearest place to p is. */
function offsetAlong(path: paper.Path, start: number, count: number, p: Pt): number {
  const point = new paperScope!.Point(p.x, p.y);
  let before = 0, best = Infinity, at = 0;
  for (const c of path.curves.slice(start, start + count)) {
    const loc = c.getNearestLocation(point);
    if (loc && loc.distance < best) {
      best = loc.distance;
      at = before + loc.curveOffset;
    }
    before += c.length;
  }
  return at;
}

// ---- Following the printed line ----

/** The photo or scan under a point, topmost first. */
function rasterUnder(global: paper.Point): paper.Raster | null {
  if (!paperScope) return null;
  const rasters = paperScope.project.getItems({
    match: (i: paper.Item) => i.className === "Raster" && i.isInserted() && i.visible && i.layer?.visible !== false,
  }) as paper.Raster[];
  for (let k = rasters.length - 1; k >= 0; k--) if (rasters[k].bounds.contains(global)) return rasters[k];
  return null;
}

/** Where the printed line runs along the curve (in the path's coordinates), or [] when there's
 * no image under it, or no line near. */
function inkNear(path: paper.Path, c: Cubic): Pt[] {
  if (!paperScope) return [];
  const toGlobal = (p: Pt) => path.localToGlobal(new paperScope!.Point(p.x, p.y));
  const raster = rasterUnder(toGlobal(cubicPoint(c, 0.5)));
  if (!raster || !raster.width || !raster.height) return [];
  // Into the image's pixels: its own coordinates have it centred on 0,0.
  const half = new paperScope.Point(raster.width / 2, raster.height / 2);
  const toPixel = (p: Pt) => raster.globalToLocal(toGlobal(p)).add(half);
  const px = { p0: toPixel(c.p0), c1: toPixel(c.c1), c2: toPixel(c.c2), p3: toPixel(c.p3) };
  const radius = toPixel({ x: c.p0.x + INK_RADIUS, y: c.p0.y }).getDistance(px.p0);
  if (radius < 1) return [];
  const xs = [px.p0.x, px.c1.x, px.c2.x, px.p3.x];
  const ys = [px.p0.y, px.c1.y, px.c2.y, px.p3.y];
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - radius - 2));
  const y0 = Math.max(0, Math.floor(Math.min(...ys) - radius - 2));
  const x1 = Math.min(raster.width, Math.ceil(Math.max(...xs) + radius + 2));
  const y1 = Math.min(raster.height, Math.ceil(Math.max(...ys) + radius + 2));
  if (x1 - x0 < 3 || y1 - y0 < 3) return [];
  let image: ImageData;
  try {
    image = raster.getImageData(new paperScope.Rectangle(x0, y0, x1 - x0, y1 - y0));
  } catch {
    return [];
  }
  const shift = (p: paper.Point) => ({ x: p.x - x0, y: p.y - y0 });
  const crop = { p0: shift(px.p0), c1: shift(px.c1), c2: shift(px.c2), p3: shift(px.p3) };
  let length = 0;
  for (let k = 1; k <= 16; k++) {
    const p = cubicPoint(c, k / 16), q = cubicPoint(c, (k - 1) / 16);
    length += Math.hypot(p.x - q.x, p.y - q.y);
  }
  const samples = Math.max(12, Math.min(60, Math.round(length / 8)));
  const found = inkAlongCurve(image, crop, { radius, samples });
  if (found.length < samples * 0.5) return [];
  return found.map((p) => {
    const g = raster.localToGlobal(new paperScope!.Point(p.x + x0, p.y + y0).subtract(half));
    return path.globalToLocal(g);
  });
}

/** The single cubic that follows the printed line under it, through the waypoints, if there's one. */
function followInk(path: paper.Path, a: Pt, b: Pt, weighted: WeightedPt[]): (Cubic & { ts: number[] }) | null {
  // The waypoints keep their order; the ink found is fitted in among them by where it is along
  // the curve so far.
  let c = fitCubic(a, b, weighted);
  let found = false;
  for (let k = 0; k < 3; k++) {
    const ink = inkNear(path, c);
    if (!ink.length) break;
    found = true;
    const merged = [
      ...weighted.map((p, i) => ({ p, t: c.ts[i], isWaypoint: true })),
      ...ink.map((p) => ({ p: { x: p.x, y: p.y, w: 1 }, t: nearestT(c, p), isWaypoint: false })),
    ].sort((x, y) => x.t - y.t || Number(y.isWaypoint) - Number(x.isWaypoint));
    const fit = fitCubic(a, b, merged.map((m) => m.p));
    c = { ...fit, ts: fit.ts.filter((_, i) => merged[i].isWaypoint) };
  }
  return found ? c : null;
}

/**
 * The curve from a to b through the waypoints: one cubic following the printed line under it,
 * when there's one and it passes close enough to them; otherwise Hobby's curve through them.
 */
function curveThrough(path: paper.Path, a: Pt, b: Pt, waypoints: Pt[]): Cubic[] {
  const ink = followInk(path, a, b, waypoints.map((p) => ({ x: p.x, y: p.y, w: WAYPOINT_WEIGHT })));
  if (ink && fitError(ink, waypoints) <= WAYPOINT_TOLERANCE) return [ink];
  return hobbyWithin([a, ...waypoints, b], WAYPOINT_TOLERANCE).cubics;
}

// ---- Changing them ----

/** Seam allowances set side by side (by curve) follow a line that's become more or fewer cubics. */
function shiftSides(path: paper.Path, start: number, oldCount: number, newCount: number) {
  const overrides = path.data?.segmentOverrides as Record<string, number> | undefined;
  if (!overrides || oldCount === newCount) return;
  const out: Record<number, number> = {};
  let lineValue: number | undefined;
  for (const [key, value] of Object.entries(overrides)) {
    const k = Number(key);
    if (k < start) out[k] = value;
    else if (k < start + oldCount) lineValue ??= value;
    else out[k + newCount - oldCount] = value;
  }
  if (lineValue !== undefined) for (let k = 0; k < newCount; k++) out[start + k] = lineValue;
  path.data = { ...path.data, segmentOverrides: out };
}

/** Waypoints picked on lines after one that's become more or fewer cubics move along with them. */
function shiftSelected(path: paper.Path, after: number, delta: number) {
  if (!delta) return;
  selectedWaypoints = selectedWaypoints.map((ref) => (ref.path === path && ref.curve > after ? { ...ref, curve: ref.curve + delta } : ref));
}

/**
 * Makes a line again through the waypoints given (in the path's coordinates), from where its
 * ends are, and keeps them with it; straight with none. `count`: how many cubics it is now.
 * Returns how many it is after.
 */
function rebuildRun(path: paper.Path, start: number, count: number, points: Pt[]): number {
  const first = path.curves[start], last = path.curves[start + count - 1];
  if (!first || !last || !paperScope) return count;
  const scope = paperScope;
  const startSeg = first.segment1, endSeg = last.segment2;
  const a = first.point1.clone(), b = last.point2.clone();
  const others = stored(path).filter((l) => l.i !== start);
  // The points made for it before go; it's made again from its ends.
  if (count > 1) path.removeSegments(start + 1, start + count);
  const cubics = points.length ? curveThrough(path, a, b, points) : [];
  const made = Math.max(1, cubics.length);
  if (cubics.length > 1) {
    path.insertSegments(start + 1, cubics.slice(1).map((c, k) => new scope.Segment(
      new scope.Point(c.p0.x, c.p0.y),
      new scope.Point(cubics[k].c2.x - c.p0.x, cubics[k].c2.y - c.p0.y),
      new scope.Point(c.c1.x - c.p0.x, c.c1.y - c.p0.y),
    )));
  }
  const firstCubic = cubics[0], lastCubic = cubics[cubics.length - 1];
  startSeg.handleOut = firstCubic ? new scope.Point(firstCubic.c1.x - a.x, firstCubic.c1.y - a.y) : new scope.Point(0, 0);
  endSeg.handleIn = lastCubic ? new scope.Point(lastCubic.c2.x - b.x, lastCubic.c2.y - b.y) : new scope.Point(0, 0);
  const delta = made - count;
  for (const l of others) if (l.i > start) l.i += delta;
  shiftSides(path, start, count, made);
  shiftSelected(path, start, delta);
  if (points.length) others.push({ i: start, n: made, h: runSignature(path, start, made), p: points.map((p) => toRel(a, b, p)) });
  store(path, others);
  return made;
}

/** Bends a line (by any of its curves) through the waypoints given, and keeps them with it. */
function setWaypoints(path: paper.Path, curveIndex: number, points: Pt[]) {
  const run = runAt(path, curveIndex);
  rebuildRun(path, run?.start ?? curveIndex, run?.count ?? 1, points);
}

/**
 * Adds a waypoint on a line (any of its curves; a point in the path's coordinates). It goes in
 * among the line's other waypoints by where the line was grabbed (`grabbed`, on the line; the
 * point itself when it's not given), so a waypoint added between two others is between them.
 * Returns it.
 */
export function addWaypoint(path: paper.Path, curveIndex: number, point: Pt, grabbed: Pt = point): WaypointRef {
  const run = runAt(path, curveIndex);
  const start = run?.start ?? curveIndex, count = run?.count ?? 1;
  const points: Pt[] = run?.points ?? [];
  let index = points.length;
  if (points.length) {
    const at = offsetAlong(path, start, count, grabbed);
    index = points.filter((p) => offsetAlong(path, start, count, p) < at).length;
  }
  rebuildRun(path, start, count, [...points.slice(0, index), point, ...points.slice(index)]);
  return { path, curve: start, index };
}

/** Where a point goes among a line's waypoints (from a to b): by the stretch of the line through
 * them, as straight lines, it's nearest. */
function placeAmong(a: Pt, b: Pt, others: Pt[], p: Pt): number {
  const chain = [a, ...others, b];
  let best = Infinity, at = 0;
  for (let k = 0; k < chain.length - 1; k++) {
    const u = chain[k], v = chain[k + 1];
    const dx = v.x - u.x, dy = v.y - u.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - u.x) * dx + (p.y - u.y) * dy) / l2)) : 0;
    const d = Math.hypot(p.x - (u.x + t * dx), p.y - (u.y + t * dy));
    if (d < best) {
      best = d;
      at = k;
    }
  }
  return at;
}

/**
 * Moves a waypoint. Dragged past the one next to it, it changes places with it, so the line never
 * has to double back to go through them in order. Returns where it is now among them.
 */
export function moveWaypoint(ref: WaypointRef, point: Pt): WaypointRef {
  const run = runAt(ref.path, ref.curve);
  if (!run || !run.points[ref.index]) return ref;
  const others = run.points.filter((_, k) => k !== ref.index);
  const a = ref.path.curves[run.start].point1, b = ref.path.curves[run.start + run.count - 1].point2;
  const index = placeAmong(a, b, others, point);
  rebuildRun(ref.path, run.start, run.count, [...others.slice(0, index), point, ...others.slice(index)]);
  if (index !== ref.index) {
    // The waypoints picked on the line are still the same ones.
    const order = run.points.map((_, k) => k).filter((k) => k !== ref.index);
    order.splice(index, 0, ref.index);
    selectedWaypoints = selectedWaypoints.map((r) =>
      r.path === ref.path && r.curve === run.start ? { ...r, index: order.indexOf(r.index) } : r,
    );
  }
  return { path: ref.path, curve: run.start, index };
}

/** Takes a waypoint away; the line's bent through the rest (straight again with none). */
export function removeWaypoint(ref: WaypointRef) {
  const points = (waypointLines(ref.path).get(ref.curve) ?? []).filter((_, k) => k !== ref.index);
  setWaypoints(ref.path, ref.curve, points);
}

/** Keeps a line part of what's been split, as it is, with the waypoints on it (or, with none, the
 * points made between its cubics as its waypoints, so they're not left as points). */
function keepPart(path: paper.Path, start: number, count: number, points: paper.Point[], lines: StoredLine[]) {
  const held = points.length ? points : path.segments.slice(start + 1, start + count).map((s) => s.point.clone());
  if (!held.length) return;
  const a = path.curves[start].point1, b = path.curves[start + count - 1].point2;
  lines.push({ i: start, n: count, h: runSignature(path, start, count), p: held.map((p) => toRel(a, b, p)) });
}

/**
 * Makes a point of the user's on a line at a curve (`time` along it, 0 to 1), the shape as it
 * was. The line's waypoints go to whichever half they're on; `skip` is one that's left out (the
 * one the point's made of). Returns the new point.
 */
function splitAt(path: paper.Path, curveIndex: number, time: number, skip = -1): paper.Segment | null {
  const curve = path.curves[curveIndex];
  if (!curve || !paperScope) return null;
  const run = runAt(path, curveIndex) ?? { start: curveIndex, count: 1, points: [] };
  const { start, count } = run;
  const offset = path.curves.slice(start, curveIndex).reduce((sum, c) => sum + c.length, 0) + curve.getOffsetAtTime(time);
  const kept = run.points.filter((_, k) => k !== skip);
  const before = kept.filter((p) => offsetAlong(path, start, count, p) < offset);
  const after = kept.filter((p) => offsetAlong(path, start, count, p) >= offset);
  const others = stored(path).filter((l) => l.i !== start);
  // On a point made between the line's cubics: it becomes the user's.
  let at: number;
  let added = 0;
  if (time < 1e-6 && curveIndex > start) at = curveIndex;
  else if (time > 1 - 1e-6 && curveIndex < start + count - 1) at = curveIndex + 1;
  else {
    if (!curve.divideAtTime(time)) return null;
    at = curveIndex + 1;
    added = 1;
  }
  if (added) {
    for (const l of others) if (l.i > start) l.i += 1;
    shiftSides(path, curveIndex, 1, 2);
    shiftSelected(path, start, 1);
  }
  keepPart(path, start, at - start, before, others);
  keepPart(path, at, start + count + added - at, after, others);
  store(path, others);
  return path.segments[at] ?? null;
}

/** Adds a point to a path, on one of its curves (`time` along it, 0 to 1). The line's waypoints
 * go to whichever half they're on. Returns the new point. */
export function splitLineAt(path: paper.Path, curveIndex: number, time: number): paper.Segment | null {
  return splitAt(path, curveIndex, time);
}

/**
 * Turns a waypoint into a point of the path: the line is split where the waypoint is, and the
 * other waypoints stay with whichever half they're on. Returns the new point.
 */
export function waypointToPoint(ref: WaypointRef): paper.Segment | null {
  const run = runAt(ref.path, ref.curve);
  const at = run?.points[ref.index];
  if (!run || !at) return null;
  let best: paper.CurveLocation | null = null;
  for (const c of ref.path.curves.slice(run.start, run.start + run.count)) {
    const loc = c.getNearestLocation(at);
    if (loc && (!best || loc.distance < best.distance)) best = loc;
  }
  if (!best) return null;
  return splitAt(ref.path, best.curve.index, best.time, ref.index);
}

/**
 * Deletes points the user placed. Where one's between two lines, they become one line through
 * both lines' waypoints; lines without waypoints join as they always have.
 */
export function deletePoints(path: paper.Path, doomed: paper.Segment[]) {
  const runs = waypointRuns(path);
  const startOf = new Map(runs.map((r) => [path.segments[r.start], r]));
  // Each line, by the point it starts at, with its waypoints.
  let lines = userSegments(path).map((from) => ({ from, points: startOf.get(from)?.points ?? null }));
  // Down to the user's points, so deleting one leaves only its two lines to join.
  for (const r of [...runs].sort((x, y) => y.start - x.start)) {
    if (r.count > 1) {
      path.removeSegments(r.start + 1, r.start + r.count);
      shiftSides(path, r.start, r.count, 1);
    }
  }
  for (const seg of doomed) {
    const k = lines.findIndex((l) => l.from === seg);
    if (k < 0) continue;
    const prev = k > 0 ? k - 1 : path.closed ? lines.length - 1 : -1;
    if (prev >= 0 && prev !== k) {
      const joined = lines[prev].points || lines[k].points ? [...(lines[prev].points ?? []), ...(lines[k].points ?? [])] : null;
      lines[prev] = { ...lines[prev], points: joined };
    }
    lines = lines.filter((_, j) => j !== k);
    if (seg.path === path) seg.remove();
  }
  store(path, []);
  selectedWaypoints = selectedWaypoints.filter((ref) => ref.path !== path);
  const at = lines.map((l) => path.segments.indexOf(l.from));
  for (const k of lines.map((_, k) => k).sort((x, y) => at[y] - at[x])) {
    const points = lines[k].points;
    if (points?.length && at[k] >= 0) rebuildRun(path, at[k], 1, points);
  }
}

// ---- Breaking a line, and joining two ----

/** What's kept by curve: the lines with waypoints, and the seam allowances set side by side. */
interface CurveNotes {
  runs: Run[];
  sides: [number, number][];
}

function notesOf(path: paper.Path): CurveNotes {
  const sides = Object.entries((path.data?.segmentOverrides ?? {}) as Record<string, number>);
  return { runs: waypointRuns(path), sides: sides.map(([k, width]) => [Number(k), width]) };
}

/** Keeps them with a path whose curves are as they'll stay. */
function keepNotes(path: paper.Path, { runs, sides }: CurveNotes) {
  if (path.data?.segmentOverrides) path.data = { ...path.data, segmentOverrides: Object.fromEntries(sides) };
  store(path, runs.map(({ start, count, points }) => {
    const a = path.curves[start].point1, b = path.curves[start + count - 1].point2;
    return { i: start, n: count, h: runSignature(path, start, count), p: points.map((p) => toRel(a, b, p)) };
  }));
}

/** The notes of the curves `keep` picks, each moved to where `to` says it is now. */
const movedNotes = ({ runs, sides }: CurveNotes, to: (k: number) => number, keep: (k: number) => boolean = () => true): CurveNotes => ({
  runs: runs.filter((r) => keep(r.start)).map((r) => ({ ...r, start: to(r.start) })),
  sides: sides.filter(([k]) => keep(k)).map(([k, width]) => [to(k), width]),
});

/**
 * Breaks a line at one of its points. A closed one is opened there, still one line, starting and
 * ending on that point. An open one is left with what's before the point, and the rest is a new
 * line beside it. Waypoints stay with the part they're on. Returns the line that starts at the
 * point, or null at an end of an open line.
 */
export function breakPath(path: paper.Path, segment: paper.Segment): paper.Path | null {
  const at = segment.index;
  const wasClosed = path.closed;
  const count = path.curves.length;
  if (segment.path !== path || (!wasClosed && (at === 0 || at === count))) return null;
  const notes = notesOf(path);
  const rest = path.splitAt(path.curves[at].getLocationAtTime(0));
  if (!rest) return null;
  // The ends have nothing to bend toward: a handle left there would bend the line that closes them.
  for (const line of [path, rest]) {
    line.firstSegment.handleIn = new paperScope!.Point(0, 0);
    line.lastSegment.handleOut = new paperScope!.Point(0, 0);
  }
  if (wasClosed) {
    keepNotes(path, movedNotes(notes, (k) => (k - at + count) % count));
  } else {
    keepNotes(path, movedNotes(notes, (k) => k, (k) => k < at));
    keepNotes(rest, movedNotes(notes, (k) => k - at, (k) => k >= at));
  }
  return rest;
}

/**
 * Joins an open line onto another, at the end of each given, where they become one point (where
 * the other line's is). `line` goes: what was drawn is part of `onto` now, which keeps its look.
 * Both lines' waypoints are kept. Returns the point they join at.
 */
export function joinPaths(onto: paper.Path, ontoEnd: paper.Segment, line: paper.Path, lineEnd: paper.Segment): paper.Segment {
  const atEnd = ontoEnd === onto.lastSegment;
  const own = onto.curves.length, added = line.curves.length;
  let notes = notesOf(line);
  // Turned to run the same way as the other.
  if ((lineEnd === line.firstSegment) !== atEnd) {
    notes = {
      runs: notes.runs.map((r) => ({ start: added - r.start - r.count, count: r.count, points: [...r.points].reverse() })),
      sides: notes.sides.map(([k, width]) => [added - 1 - k, width]),
    };
    line.reverse();
  }
  const place = (p: paper.Point) => onto.globalToLocal(line.localToGlobal(p));
  const segments = line.segments.map((s) => {
    const p = place(s.point);
    return new paperScope!.Segment(p, place(s.point.add(s.handleIn)).subtract(p), place(s.point.add(s.handleOut)).subtract(p));
  });
  notes.runs = notes.runs.map((r) => ({ ...r, points: r.points.map(place) }));
  const ownNotes = notesOf(onto);
  const parts = atEnd
    ? [ownNotes, movedNotes(notes, (k) => k + own)]
    : [notes, movedNotes(ownNotes, (k) => k + added)];
  if (atEnd) {
    ontoEnd.handleOut = segments[0].handleOut;
    onto.addSegments(segments.slice(1));
  } else {
    ontoEnd.handleIn = segments[added].handleIn;
    onto.insertSegments(0, segments.slice(0, added));
  }
  line.remove();
  keepNotes(onto, { runs: parts.flatMap((n) => n.runs), sides: parts.flatMap((n) => n.sides) });
  return ontoEnd;
}

/**
 * A curved line with no waypoints shows two, faintly, a third and two thirds of the way along it:
 * dragging one makes them the line's waypoints (see seedWaypoints). Lines with waypoints, and
 * straight lines, have none. In the path's coordinates.
 */
function ghostWaypoints(path: paper.Path): Map<number, paper.Point[]> {
  const out = new Map<number, paper.Point[]>();
  const covered = new Set<number>();
  for (const r of waypointRuns(path)) for (let k = r.start; k < r.start + r.count; k++) covered.add(k);
  path.curves.forEach((curve, k) => {
    if (covered.has(k) || curve.isStraight()) return;
    out.set(k, [curve.getPointAtTime(1 / 3), curve.getPointAtTime(2 / 3)]);
  });
  return out;
}

/** Makes a curved line's two faint waypoints real, so they can be moved. */
export function seedWaypoints(path: paper.Path, curveIndex: number) {
  const points = ghostWaypoints(path).get(curveIndex);
  if (points) setWaypoints(path, curveIndex, points);
}

export function waypointPoint(ref: WaypointRef): paper.Point | null {
  return waypointLines(ref.path).get(ref.curve)?.[ref.index] ?? null;
}

/**
 * The path's waypoints where they are now (not relative to the ends), so they stay put while
 * its points are dragged: `refit` makes each line again through them from where its ends are.
 * The waypoints picked move with the points: `refit` takes how a spot in the path moves.
 */
export function holdWaypoints(path: paper.Path): { refit: (shift?: (p: paper.Point) => paper.Point) => void } {
  // Where each line is now; kept up to date, as a line made again can be more or fewer cubics.
  const runs = waypointRuns(path).map((r) => ({ ...r, key: r.start }));
  const picked = new Set(getSelectedWaypoints().filter((ref) => ref.path === path).map((ref) => `${ref.curve}:${ref.index}`));
  return {
    refit: (shift) => {
      // Last first, so making one again doesn't move those still to do.
      for (const run of [...runs].sort((x, y) => y.start - x.start)) {
        const points = shift ? run.points.map((p, i) => (picked.has(`${run.key}:${i}`) ? shift(p) : p)) : run.points;
        const made = rebuildRun(path, run.start, run.count, points);
        const delta = made - run.count;
        run.count = made;
        for (const other of runs) if (other !== run && other.start > run.start) other.start += delta;
      }
    },
  };
}

// ---- Picking one, and showing them ----

let selectedWaypoints: WaypointRef[] = [];

export const isSameWaypoint = (a: WaypointRef, b: WaypointRef) => a.path === b.path && a.curve === b.curve && a.index === b.index;

/** The waypoints picked, the ones that are still there. */
export function getSelectedWaypoints(): WaypointRef[] {
  // Gone when the pattern's been replaced (undo) or the waypoint deleted.
  if (selectedWaypoints.some((ref) => !ref.path.isInserted() || !waypointPoint(ref))) {
    selectedWaypoints = selectedWaypoints.filter((ref) => ref.path.isInserted() && waypointPoint(ref));
  }
  return selectedWaypoints;
}

/** The waypoint picked, when it's the only one. */
export function getSelectedWaypoint(): WaypointRef | null {
  const picked = getSelectedWaypoints();
  return picked.length === 1 ? picked[0] : null;
}

export function setSelectedWaypoints(refs: WaypointRef[]) {
  selectedWaypoints = refs.filter((ref) => !ref.ghost);
}

export function setSelectedWaypoint(ref: WaypointRef | null) {
  setSelectedWaypoints(ref ? [ref] : []);
}

/** Picks a waypoint too, or lets go of it if it's picked. */
export function toggleSelectedWaypoint(ref: WaypointRef) {
  const picked = getSelectedWaypoints();
  setSelectedWaypoints(picked.some((r) => isSameWaypoint(r, ref)) ? picked.filter((r) => !isSameWaypoint(r, ref)) : [...picked, ref]);
}

/** Where each waypoint picked is (in its path's coordinates). */
export function selectedWaypointPoints(): paper.Point[] {
  return getSelectedWaypoints().flatMap((ref) => waypointPoint(ref) ?? []);
}

/** Which waypoint each circle is (kept out of the item's data, which goes into the history). */
const markerRefs = new Map<paper.Item, WaypointRef>();

/**
 * Circles on a path's waypoints, for the points tool to draw with its points (which are squares,
 * and bigger, as waypoints aren't points). The ones picked are filled. Curved lines with none
 * show two faint ones, to drag.
 */
export function waypointMarkers(path: paper.Path, zoom: number): paper.Item[] {
  markerRefs.clear();
  const selected = getSelectedWaypoints();
  const out: paper.Item[] = [];
  for (const [curve, points] of ghostWaypoints(path)) {
    points.forEach((p, index) => {
      const circle = inkPoint(path.localToGlobal(p), 4, zoom);
      circle.opacity = 0.45;
      circle.data = { isHelper: true, isWaypoint: true };
      markerRefs.set(circle, { path, curve, index, ghost: true });
      out.push(circle);
    });
  }
  for (const [curve, points] of waypointLines(path)) {
    points.forEach((p, index) => {
      const isSelected = selected.some((ref) => ref.path === path && ref.curve === curve && ref.index === index);
      const circle = inkPoint(path.localToGlobal(p), isSelected ? 5 : 4, zoom, { filled: isSelected });
      circle.data = { isHelper: true, isWaypoint: true };
      markerRefs.set(circle, { path, curve, index });
      out.push(circle);
    });
  }
  return out;
}

/** The waypoint nearest a point, within `tolerance` (pattern units), if any, and where it is. */
export function waypointAt(global: paper.Point, tolerance: number): (WaypointRef & { at: paper.Point }) | null {
  let best: (WaypointRef & { at: paper.Point }) | null = null;
  let bestDistance = Infinity;
  for (const [item, ref] of markerRefs) {
    // Only those drawn now, in the pattern open.
    if (!item.isInserted() || item.project !== paperScope?.project) continue;
    // Within reach of its circle.
    const d = item.position.getDistance(global);
    if (d < bestDistance && d <= item.bounds.width / 2 + tolerance) {
      bestDistance = d;
      best = { ...ref, at: item.position.clone() };
    }
  }
  return best;
}
