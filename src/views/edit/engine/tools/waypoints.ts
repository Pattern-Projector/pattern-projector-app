/**
 * Waypoints: points a traced curve goes through, between two of its points. Dropped with the
 * points tool on a line, they bend it into one smooth curve through them, which follows the printed
 * line under it when the pattern is a photo or scan. The curve is what's kept in the pattern;
 * the waypoints are kept beside it (in the path's data) only so they can be moved or deleted
 * later. Each is stored relative to its line's two ends, so moving or turning the piece keeps
 * them, and with the curve's shape, so a line whose handles are changed by hand drops them.
 */
import { paperScope } from "../state";
import { cubicPoint, fitCubic, fitError, fromLineFrame, inkAlongCurve, nearestT, toLineFrame, type Cubic, type WeightedPt } from "@/lib/curve-fit";
import type { Pt } from "@/lib/line-snap";
import { inkPoint } from "../ink";

/** One line's waypoints, as kept in path.data.waypoints. */
interface StoredLine {
  /** Which line of the path it was (a hint: points added or deleted before it move it on). */
  i: number;
  /** The curve's two handles, relative to its ends: how it's known to be unchanged. */
  h: [number, number, number, number];
  /** The waypoints, relative to its ends. */
  p: [number, number][];
}

/** A waypoint: the line it's on, and which of that line's waypoints. */
export interface WaypointRef {
  path: paper.Path;
  curve: number;
  index: number;
  /** Not one yet: one of the two shown on a curved line that has none (see ghostWaypoints). */
  ghost?: boolean;
}

/** How much a waypoint counts against one place the ink was found. */
const WAYPOINT_WEIGHT = 20;
/** How far either side of the curve to look for the printed line: about 1/10", so it doesn't
 * jump to the next size's line. Pattern units. */
const INK_RADIUS = 10;
/** How far (pattern units) the curve may go from a waypoint when it follows the ink: further,
 * and the ink's another line, so the waypoints alone shape it. */
const INK_MAX_WAYPOINT_ERROR = 3;
const SIGNATURE_TOLERANCE = 1e-3;

// ---- Relative to a line's ends ----

const toRel = toLineFrame;
const fromRel = fromLineFrame;

/** The curve's handles relative to its ends (as vectors, so with the ends at 0,0). */
function signature(curve: paper.Curve): [number, number, number, number] {
  const a = curve.point1, b = curve.point2;
  const origin = { x: 0, y: 0 };
  const end = { x: b.x - a.x, y: b.y - a.y };
  const h1 = toRel(origin, end, curve.handle1);
  const h2 = toRel(origin, end, curve.handle2);
  return [h1[0], h1[1], h2[0], h2[1]];
}

const sameSignature = (x: number[], y: number[]) => x.every((v, k) => Math.abs(v - y[k]) < SIGNATURE_TOLERANCE);

const stored = (path: paper.Path): StoredLine[] => (Array.isArray(path.data?.waypoints) ? path.data.waypoints : []);

function store(path: paper.Path, lines: StoredLine[]) {
  const data = { ...(path.data || {}) };
  if (lines.length) data.waypoints = lines;
  else delete data.waypoints;
  path.data = data;
}

/**
 * Each of the path's lines that has waypoints, with them (in the path's own coordinates). Lines
 * that have changed since (their handles moved by hand, or the line itself deleted) lose theirs.
 */
export function waypointLines(path: paper.Path): Map<number, paper.Point[]> {
  const out = new Map<number, paper.Point[]>();
  const lines = stored(path);
  if (!lines.length || !paperScope) return out;
  const curves = path.curves;
  const sigs = curves.map(signature);
  const kept: StoredLine[] = [];
  // The same line first; failing that, the line now with that shape (points added or deleted
  // before it moved it along).
  const place = (line: StoredLine): number => {
    if (curves[line.i] && !out.has(line.i) && sameSignature(sigs[line.i], line.h)) return line.i;
    return sigs.findIndex((s, k) => !out.has(k) && sameSignature(s, line.h));
  };
  for (const line of lines) {
    const k = place(line);
    if (k < 0 || !line.p.length) continue;
    const c = curves[k];
    out.set(k, line.p.map((rel) => {
      const p = fromRel(c.point1, c.point2, rel);
      return new paperScope!.Point(p.x, p.y);
    }));
    kept.push({ ...line, i: k });
  }
  if (kept.length !== lines.length || kept.some((l, k) => l.i !== lines[k].i)) store(path, kept);
  return out;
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

/** The curve from a to b through the waypoints, following the printed line under it if there's one. */
function curveThrough(path: paper.Path, a: Pt, b: Pt, waypoints: Pt[]): Cubic {
  // The waypoints keep their order; the ink found is fitted in among them by where it is along
  // the curve so far.
  const weighted: WeightedPt[] = waypoints.map((p) => ({ x: p.x, y: p.y, w: WAYPOINT_WEIGHT }));
  const plain = fitCubic(a, b, weighted);
  let c = plain;
  for (let k = 0; k < 3; k++) {
    const ink = inkNear(path, c);
    if (!ink.length) return k ? c : plain;
    const merged = [
      ...weighted.map((p, i) => ({ p, t: c.ts[i], isWaypoint: true })),
      ...ink.map((p) => ({ p: { x: p.x, y: p.y, w: 1 }, t: nearestT(c, p), isWaypoint: false })),
    ].sort((x, y) => x.t - y.t || Number(y.isWaypoint) - Number(x.isWaypoint));
    const fit = fitCubic(a, b, merged.map((m) => m.p));
    c = { ...fit, ts: fit.ts.filter((_, i) => merged[i].isWaypoint) };
  }
  return fitError(c, waypoints) <= INK_MAX_WAYPOINT_ERROR ? c : plain;
}

// ---- Changing them ----

/** Bends the line through the waypoints given (in the path's coordinates) and keeps them with it. */
function setWaypoints(path: paper.Path, curveIndex: number, points: Pt[]) {
  const curve = path.curves[curveIndex];
  if (!curve) return;
  const others = stored(path).filter((l) => l.i !== curveIndex);
  const a = curve.point1, b = curve.point2;
  if (points.length) {
    const c = curveThrough(path, a, b, points);
    curve.handle1 = new paperScope!.Point(c.c1.x - a.x, c.c1.y - a.y);
    curve.handle2 = new paperScope!.Point(c.c2.x - b.x, c.c2.y - b.y);
    others.push({ i: curveIndex, h: signature(curve), p: points.map((p) => toRel(a, b, p)) });
  } else {
    curve.handle1 = new paperScope!.Point(0, 0);
    curve.handle2 = new paperScope!.Point(0, 0);
  }
  store(path, others);
}

/**
 * Adds a waypoint on a line (a point in the path's coordinates). It goes in among the line's
 * other waypoints by where the line was grabbed (`grabbed`, on the line; the point itself when
 * it's not given), so a waypoint added between two others is between them. Returns it.
 */
export function addWaypoint(path: paper.Path, curveIndex: number, point: Pt, grabbed: Pt = point): WaypointRef {
  const points: Pt[] = waypointLines(path).get(curveIndex) ?? [];
  const curve = path.curves[curveIndex];
  let index = points.length;
  if (curve && points.length) {
    const c = { p0: curve.point1, c1: curve.point1.add(curve.handle1), c2: curve.point2.add(curve.handle2), p3: curve.point2 };
    const at = nearestT(c, grabbed);
    index = points.filter((p) => nearestT(c, p) < at).length;
  }
  setWaypoints(path, curveIndex, [...points.slice(0, index), point, ...points.slice(index)]);
  return { path, curve: curveIndex, index };
}

export function moveWaypoint(ref: WaypointRef, point: Pt) {
  const points: Pt[] = [...(waypointLines(ref.path).get(ref.curve) ?? [])];
  if (!points[ref.index]) return;
  points[ref.index] = point;
  setWaypoints(ref.path, ref.curve, points);
}

/** Takes a waypoint away; the line's bent through the rest (straight again with none). */
export function removeWaypoint(ref: WaypointRef) {
  const points = (waypointLines(ref.path).get(ref.curve) ?? []).filter((_, k) => k !== ref.index);
  setWaypoints(ref.path, ref.curve, points);
}

/**
 * Adds a point to a path, on one of its lines (`time` along it, 0 to 1). The line's waypoints go
 * to whichever half they're on. Returns the new point.
 */
export function splitLineAt(path: paper.Path, curveIndex: number, time: number): paper.Segment | null {
  const curve = path.curves[curveIndex];
  if (!curve || !paperScope) return null;
  const held = waypointLines(path).get(curveIndex) ?? [];
  const c = { p0: curve.point1, c1: curve.point1.add(curve.handle1), c2: curve.point2.add(curve.handle2), p3: curve.point2 };
  const before = held.filter((p) => nearestT(c, p) < time);
  const after = held.filter((p) => nearestT(c, p) >= time);
  const second = curve.divideAtTime(time);
  if (!second) return null;
  if (before.length) setWaypoints(path, curveIndex, before);
  if (after.length) setWaypoints(path, curveIndex + 1, after);
  return path.segments[curveIndex + 1] ?? null;
}

/**
 * Turns a waypoint into a point of the path: the line is split where the waypoint is, and the
 * other waypoints stay with whichever half they're on. Returns the new point.
 */
export function waypointToPoint(ref: WaypointRef): paper.Segment | null {
  const points = waypointLines(ref.path).get(ref.curve);
  const curve = ref.path.curves[ref.curve];
  const at = points?.[ref.index];
  if (!points || !curve || !at) return null;
  const time = curve.getNearestLocation(at)?.time;
  if (time === undefined || !curve.divideAtTime(time)) return null;
  const before = points.slice(0, ref.index);
  const after = points.slice(ref.index + 1);
  if (before.length) setWaypoints(ref.path, ref.curve, before);
  if (after.length) setWaypoints(ref.path, ref.curve + 1, after);
  return ref.path.segments[ref.curve + 1] ?? null;
}

/**
 * A curved line with no waypoints shows two, faintly, a third and two thirds of the way along it:
 * dragging one makes them the line's waypoints (see seedWaypoints). Lines with waypoints, and
 * straight lines, have none. In the path's coordinates.
 */
function ghostWaypoints(path: paper.Path): Map<number, paper.Point[]> {
  const out = new Map<number, paper.Point[]>();
  const real = waypointLines(path);
  path.curves.forEach((curve, k) => {
    if (real.has(k) || curve.isStraight()) return;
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
 * its points are dragged: `refit` bends each line through them again from where its ends are.
 * The waypoints picked move with the points: `refit` takes how a spot in the path moves.
 */
export function holdWaypoints(path: paper.Path): { refit: (shift?: (p: paper.Point) => paper.Point) => void } {
  const held = waypointLines(path);
  const picked = getSelectedWaypoints().filter((ref) => ref.path === path);
  return {
    refit: (shift) => {
      for (const [k, points] of held) {
        const moved = shift ? points.map((p, i) => (picked.some((ref) => ref.curve === k && ref.index === i) ? shift(p) : p)) : points;
        setWaypoints(path, k, moved);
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

/** Which waypoint each diamond is (kept out of the item's data, which goes into the history). */
const markerRefs = new Map<paper.Item, WaypointRef>();

/**
 * Diamonds on a path's waypoints, for the points tool to draw with its points (smaller than
 * them, as they're not points). The one picked is filled. Curved lines with none show two faint
 * ones, to drag.
 */
export function waypointMarkers(path: paper.Path, zoom: number): paper.Item[] {
  markerRefs.clear();
  const selected = getSelectedWaypoints();
  const out: paper.Item[] = [];
  for (const [curve, points] of ghostWaypoints(path)) {
    points.forEach((p, index) => {
      const diamond = inkPoint(path.localToGlobal(p), 4, zoom, { square: true });
      diamond.rotate(45);
      diamond.opacity = 0.45;
      diamond.data = { isHelper: true, isWaypoint: true };
      markerRefs.set(diamond, { path, curve, index, ghost: true });
      out.push(diamond);
    });
  }
  for (const [curve, points] of waypointLines(path)) {
    points.forEach((p, index) => {
      const isSelected = selected.some((ref) => ref.path === path && ref.curve === curve && ref.index === index);
      const diamond = inkPoint(path.localToGlobal(p), isSelected ? 5 : 4, zoom, { square: true, filled: isSelected });
      diamond.rotate(45);
      diamond.data = { isHelper: true, isWaypoint: true };
      markerRefs.set(diamond, { path, curve, index });
      out.push(diamond);
    });
  }
  return out;
}

/** The waypoint under a point (within `tolerance`, in pattern units), if any. */
export function waypointAt(global: paper.Point, tolerance: number): WaypointRef | null {
  for (const [item, ref] of markerRefs) {
    if (item.isInserted() && item.hitTest(global, { fill: true, stroke: true, tolerance })) return ref;
  }
  return null;
}
