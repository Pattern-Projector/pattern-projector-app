/**
 * Waypoints: points a traced curve goes through, between two of its points. Dropped with the
 * pen on a line, they bend it into one smooth curve through them, which follows the printed
 * line under it when the pattern is a photo or scan. The curve is what's kept in the pattern;
 * the waypoints are kept beside it (in the path's data) only so they can be moved or deleted
 * later. Each is stored relative to its line's two ends, so moving or turning the piece keeps
 * them, and with the curve's shape, so a line whose handles are changed by hand drops them.
 */
import { paperScope, settings, EDIT_ANNOTATION_COLOR } from "../state";
import { cubicPoint, fitCubic, fitError, inkAlongCurve, nearestT, type Cubic, type WeightedPt } from "@/lib/curve-fit";
import type { Pt } from "@/lib/line-snap";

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

const toRel = (a: Pt, b: Pt, p: Pt): [number, number] => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const qx = p.x - a.x, qy = p.y - a.y;
  return [(qx * dx + qy * dy) / l2, (qx * -dy + qy * dx) / l2];
};

const fromRel = (a: Pt, b: Pt, [u, v]: [number, number]): Pt => {
  const dx = b.x - a.x, dy = b.y - a.y;
  return { x: a.x + u * dx - v * dy, y: a.y + u * dy + v * dx };
};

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
  const weighted: WeightedPt[] = waypoints.map((p) => ({ x: p.x, y: p.y, w: WAYPOINT_WEIGHT }));
  const byPlace = (c: Cubic, pts: WeightedPt[]) =>
    pts.map((p) => ({ p, t: nearestT(c, p) })).sort((x, y) => x.t - y.t).map((x) => x.p);
  const plain = fitCubic(a, b, byPlace(fitCubic(a, b, weighted), weighted));
  let c = plain;
  for (let k = 0; k < 3; k++) {
    const ink = inkNear(path, c);
    if (!ink.length) return k ? c : plain;
    c = fitCubic(a, b, byPlace(c, [...weighted, ...ink.map((p) => ({ x: p.x, y: p.y, w: 1 }))]));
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

/** Adds a waypoint on a line (a point in the path's coordinates). Returns it. */
export function addWaypoint(path: paper.Path, curveIndex: number, point: Pt): WaypointRef {
  const points: Pt[] = waypointLines(path).get(curveIndex) ?? [];
  setWaypoints(path, curveIndex, [...points, point]);
  return { path, curve: curveIndex, index: points.length };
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

export function waypointPoint(ref: WaypointRef): paper.Point | null {
  return waypointLines(ref.path).get(ref.curve)?.[ref.index] ?? null;
}

/**
 * The path's waypoints where they are now (not relative to the ends), so they stay put while
 * its points are dragged: `refit` bends each line through them again from where its ends are.
 */
export function holdWaypoints(path: paper.Path): { refit: () => void } {
  const held = waypointLines(path);
  return {
    refit: () => {
      for (const [k, points] of held) setWaypoints(path, k, points);
    },
  };
}

// ---- Picking one, and showing them ----

let selectedWaypoint: WaypointRef | null = null;

export function getSelectedWaypoint(): WaypointRef | null {
  // Gone when the pattern's been replaced (undo) or the waypoint deleted.
  if (selectedWaypoint && (!selectedWaypoint.path.isInserted() || !waypointPoint(selectedWaypoint))) selectedWaypoint = null;
  return selectedWaypoint;
}

export function setSelectedWaypoint(ref: WaypointRef | null) {
  selectedWaypoint = ref;
}

let markers: paper.Group | null = null;
/** Which waypoint each diamond is (kept out of the item's data, which goes into the history). */
const markerRefs = new Map<paper.Item, WaypointRef>();

function clearWaypointMarkers() {
  markers?.remove();
  markers = null;
  markerRefs.clear();
}

/** Diamonds on the waypoints, with the pen. The one picked is filled. */
export function updateWaypointMarkers() {
  clearWaypointMarkers();
  if (!paperScope || settings.activeTool !== "trace") return;
  const paths = paperScope.project.getItems({
    match: (i: paper.Item) => i.className === "Path" && Array.isArray(i.data?.waypoints) && i.isInserted() && i.visible && i.layer?.visible !== false,
  }) as paper.Path[];
  if (!paths.length) return;
  const zoom = paperScope.view.zoom || settings.zoom || 1;
  const selected = getSelectedWaypoint();
  const color = new paperScope.Color(EDIT_ANNOTATION_COLOR);
  const white = new paperScope.Color("#ffffff");
  markers = new paperScope.Group();
  markers.data = { isHelper: true };
  for (const path of paths) {
    for (const [curve, points] of waypointLines(path)) {
      points.forEach((p, index) => {
        const isSelected = selected?.path === path && selected.curve === curve && selected.index === index;
        const size = (isSelected ? 11 : 9) / zoom;
        const diamond = new paperScope!.Path.Rectangle({
          center: path.localToGlobal(p),
          size: new paperScope!.Size(size, size),
          fillColor: isSelected ? color : white,
          strokeColor: isSelected ? white : color,
          strokeWidth: 1.5,
          strokeScaling: false,
        });
        diamond.rotate(45);
        diamond.data = { isHelper: true, isWaypoint: true };
        markerRefs.set(diamond, { path, curve, index });
        markers!.addChild(diamond);
      });
    }
  }
  paperScope.project.layers[paperScope.project.layers.length - 1]?.addChild(markers);
  markers.bringToFront();
}

/** The waypoint marker under a point (in screen pixels' reach, given in pattern units), if any. */
export function waypointAt(global: paper.Point, tolerance: number): WaypointRef | null {
  if (!markers) return null;
  const hit = markers.hitTest(global, { fill: true, stroke: true, tolerance, match: (h: paper.HitResult) => !!h.item?.data?.isWaypoint });
  return (hit && markerRefs.get(hit.item)) ?? null;
}
