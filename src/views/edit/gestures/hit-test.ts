/** What's under the pointer: lines, the stretch of a line to bend, stamps. */
import * as Engine from "@/views/edit/engine";

export type Bend = { curve: paper.Curve; path: paper.Path };

/** How near a press has to be to count, in the pattern: further for a finger. Both are screen pixels. */
export function reach(e: PointerEvent, finger: number, mouse: number): number {
  return (e.pointerType === "touch" ? finger : mouse) / Engine.settings.zoom;
}

/** How near a press has to be to a line to be on it. */
export const lineTolerance = (e: PointerEvent) => reach(e, 20, 10);

/** How near a press has to be to a waypoint to grab it: wide, so a drag near one moves it rather
 * than adding another just beside it. */
export const waypointTolerance = (e: PointerEvent) => reach(e, 44, 28);

/** The same for picking something. */
export const pickTolerance = (e: PointerEvent) => reach(e, 20, 12);

/** The same for what's grabbed: buttons, points and stamps. */
export const handleTolerance = (e: PointerEvent) => reach(e, 22, 14);

/** How near a dragged point has to be to something to settle on it. */
export const snapTolerance = (e: PointerEvent) => reach(e, 12, 8);

export function isBendable(item: paper.Item | null): boolean {
  if (!item || item.className !== "Path" || item.name === "fabricBoundary") return false;
  const d = item.data || {};
  if (d.isHelper || d.isGrainline || d.isSeamAllowance || d.isArrowHead || d.isCenterLine || d.isMirrorLine) return false;
  if (item === Engine.activeTracePath || Engine.notchOf(item) || Engine.isHeldLine(item)) return false;
  const parent = item.parent;
  if (parent && (parent.data?.isGrainline || parent.data?.isArrowGroup || parent.data?.isStamp)) return false;
  return !Engine.isLayoutCopy(item.layer);
}

/**
 * The path under pt, in any piece that's shown, with its piece made the active
 * one. Of the lines near enough, the nearest: zoomed out, a big pattern has several lines within
 * reach of the pointer, and the one drawn on top isn't always the one meant. A grainline or
 * arrow gives its line. Null when there's none.
 */
export function pathAt(pt: paper.Point, tolerance: number): paper.Path | null {
  const project = Engine.paperScope?.project;
  if (!project) return null;
  // A clean-up's outline being edited, with its darts, is all there is.
  const edited = nearestEdited(pt);
  if (edited) return distanceTo(edited, pt) <= tolerance ? edited : null;
  const layers = project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l));
  let best: { path: paper.Path; layer: paper.Layer; dist: number } | null = null;
  for (let i = layers.length - 1; i >= 0; i--) {
    const ly = layers[i];
    const hits = ly.hitTestAll(pt, {
      stroke: true,
      fill: true,
      tolerance,
      match: (h: paper.HitResult) =>
        (h.item?.className === "Path" || h.item?.className === "PointText") &&
        h.item?.name !== "fabricBoundary" &&
        // Not what's drawn over the pattern: the points shown, the box.
        !h.item?.data?.isHelper &&
        !h.item?.data?.isHandle &&
        !h.item?.parent?.data?.isHelper,
    });
    for (const hit of hits) {
      const item = hit.item;
      let path: paper.Path | null = null;
      if (item.parent && item.parent.className === "Group" && (item.parent.data?.isGrainline || item.parent.data?.isArrowGroup)) {
        path = (item.parent.children.find((c) => c.className === "Path" && !c.data?.isArrowHead && !c.data?.isHelper) as paper.Path) || null;
      } else if (item.className === "Path") {
        path = item as paper.Path;
      }
      if (!path) continue;
      // How far the line is from the pointer (inside a filled shape counts as on it).
      const local = path.globalToLocal(pt);
      const dist = hit.type === "fill" ? tolerance : path.localToGlobal(path.getNearestPoint(local)).getDistance(pt);
      if (!best || dist < best.dist) best = { path, layer: ly, dist };
    }
  }
  if (!best) return null;
  best.layer.activate();
  Engine.settings.activeLayerName = best.layer.name;
  return best.path;
}

/**
 * Of what's shown and near enough to pt, the nearest thing that `match`es: sizes' lines run side by side, and the one
 * drawn on top isn't always the one meant. A line near a text comes first, and what pt is just inside (a filled
 * shape, a photo) last.
 */
export function nearestItemAt(pt: paper.Point, tolerance: number, match: (item: paper.Item) => boolean): paper.Item | null {
  const layers = Engine.paperScope?.project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l)) ?? [];
  let best: { item: paper.Item; dist: number } | null = null;
  for (const layer of [...layers].reverse()) {
    const hits = layer.hitTestAll(pt, { fill: true, stroke: true, tolerance, match: (h: paper.HitResult) => !!h.item && match(h.item) });
    for (const { item } of hits) {
      const isLine = item.className === "Path" || item.className === "CompoundPath";
      const dist = isLine ? Math.min(tolerance, distanceTo(item as paper.PathItem, pt)) : item.className === "PointText" ? tolerance / 2 : tolerance;
      if (!best || dist < best.dist) best = { item, dist };
    }
  }
  return best?.item ?? null;
}

/** How far a line is from pt (inside a filled shape isn't on its line). */
export function distanceTo(path: paper.PathItem, pt: paper.Point): number {
  return path.localToGlobal(path.getNearestPoint(path.globalToLocal(pt))).getDistance(pt);
}

/** Of the clean-up's outline being edited and its darts, the line nearest pt. Null when none is. */
const nearestEdited = (pt: paper.Point): paper.Path | null =>
  (Engine.editedOutline()?.lines ?? []).reduce<paper.Path | null>((best, line) => (best && distanceTo(best, pt) <= distanceTo(line, pt) ? best : line), null);

/** Collects bendable paths whose cached bounds come within `pad` of `pt`, recursing into
 * visible unlocked containers whose bounds also pass so transformed groups work too. */
function collectBendablePaths(
  container: paper.Item,
  localPt: paper.Point,
  localTol: number,
  localPad: number,
  out: { path: paper.Path; hitPt: paper.Point; hitTol: number; parent: paper.Item }[],
) {
  const children = container.children;
  if (!children) return;
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i];
    if (!child.visible || child.locked) continue;
    if (child.name === "fabricBoundary" || child.data?.isHelper) continue;
    if (child.data?.isGrainline || child.data?.isArrowGroup || child.data?.isStamp) continue;
    const b = child.bounds;
    if (
      !b ||
      localPt.x < b.left - localPad ||
      localPt.x > b.right + localPad ||
      localPt.y < b.top - localPad ||
      localPt.y > b.bottom + localPad
    ) {
      continue;
    }
    if (child.className === "Group" || child.className === "CompoundPath") {
      const m = child.matrix;
      let childPt = localPt;
      let childTol = localTol;
      let childPad = localPad;
      if (!m.isIdentity()) {
        childPt = m.inverseTransform(localPt);
        const det = Math.abs(m.a * m.d - m.b * m.c);
        if (det > 1e-9) {
          const invScale = Math.max(Math.hypot(m.d, -m.b), Math.hypot(-m.c, m.a)) / det;
          childTol *= invScale;
          childPad *= invScale;
        }
      }
      collectBendablePaths(child, childPt, childTol, childPad, out);
    } else if (child.className === "Path" && isBendable(child)) {
      out.push({ path: child as paper.Path, hitPt: localPt, hitTol: localTol, parent: container });
    }
  }
}

/**
 * Whether paper.js's hit test of the path's stroke could find pt: false only when it surely
 * can't. paper.js looks along the whole path for its nearest point, slow for a long outline,
 * and with the pointer inside a piece every one of its outlines is near by its bounds. But a
 * curve is inside the box of its points and handles, so pt has to be near one of those boxes:
 * within the reach and half the stroke (with room to spare). Only at the path's points (its
 * corners and ends) can a mitred or square stroke reach further.
 */
export function mayReach(path: paper.Path, pt: paper.Point, tolerance: number): boolean {
  if (!path.matrix.isIdentity()) return true;
  const segs = path.segments;
  const n = segs.length;
  if (n === 0) return false;
  let radius = 0;
  let corner = 0;
  if (path.strokeColor && path.strokeWidth > 0) {
    const half = path.strokeWidth / 2;
    let local = half;
    if (!path.strokeScaling) {
      // Its width is on screen: in the path's own coordinates, as wide as the least scale makes it.
      const m = path.globalMatrix;
      const sum = m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d;
      const det = m.a * m.d - m.b * m.c;
      const least = Math.sqrt(Math.max(0, (sum - Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2)) * (path.view?.zoom ?? 1);
      if (!(least > 1e-9)) return true;
      local = half / least;
    }
    radius = local;
    corner = Math.max(path.miterLimit, Math.SQRT2) * Math.max(half, local);
  }
  const along = (tolerance + radius) * 1.5;
  const atPoints = (tolerance + Math.max(radius, corner)) * 1.5;
  const x = pt.x;
  const y = pt.y;
  for (let i = 0; i < n; i++) {
    const p = segs[i].point;
    if (Math.abs(p.x - x) <= atPoints && Math.abs(p.y - y) <= atPoints) return true;
  }
  const count = path.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = segs[i];
    const b = segs[(i + 1) % n];
    const p1 = a.point;
    const p2 = b.point;
    const h1x = p1.x + a.handleOut.x;
    const h1y = p1.y + a.handleOut.y;
    const h2x = p2.x + b.handleIn.x;
    const h2y = p2.y + b.handleIn.y;
    if (x < Math.min(p1.x, p2.x, h1x, h2x) - along || x > Math.max(p1.x, p2.x, h1x, h2x) + along) continue;
    if (y < Math.min(p1.y, p2.y, h1y, h2y) - along || y > Math.max(p1.y, p2.y, h1y, h2y) + along) continue;
    return true;
  }
  return false;
}

/** The line (between two points of a path) under pt, or null; near a point, the point is what's grabbed. */
export function bendableCurveAt(pt: paper.Point, tolerance: number): Bend | null {
  const bend = nearestCurve(pt, tolerance);
  // Near one of its points (the user's, not those made between a line's cubics), it's the point that's pressed.
  if (!bend || Engine.userSegments(bend.path).some((seg) => bend.path.localToGlobal(seg.point).getDistance(pt) <= tolerance * 1.5)) return null;
  return bend;
}

/** The nearest curve within reach, of the lines that can be bent. */
function nearestCurve(pt: paper.Point, tolerance: number): Bend | null {
  // A clean-up's outline being edited, with its darts, is all there is. It's hidden, so paper.js doesn't find it.
  const edited = nearestEdited(pt);
  if (edited) return distanceTo(edited, pt) <= tolerance ? { path: edited, curve: edited.getNearestLocation(edited.globalToLocal(pt)).curve } : null;
  const project = Engine.paperScope?.project;
  if (!project) return null;
  const layers = project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l));
  const pad = tolerance * 1.5 + 4;
  const candidates: { path: paper.Path; hitPt: paper.Point; hitTol: number; parent: paper.Item }[] = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const ly = layers[i];
    const lyM = ly.matrix;
    if (lyM.isIdentity()) {
      collectBendablePaths(ly, pt, tolerance, pad, candidates);
    } else {
      const det = Math.abs(lyM.a * lyM.d - lyM.b * lyM.c);
      const invScale = det > 1e-9 ? Math.max(Math.hypot(lyM.d, -lyM.b), Math.hypot(-lyM.c, lyM.a)) / det : 1;
      collectBendablePaths(ly, lyM.inverseTransform(pt), tolerance * invScale, pad * invScale, candidates);
    }
  }
  // The nearest line within reach, not the one drawn on top (see pathAt).
  let best: { bend: Bend; dist: number } | null = null;
  for (const c of candidates) {
    if (!mayReach(c.path, c.hitPt, c.hitTol)) continue;
    const parentIdentity = c.parent.className === "Layer" && c.parent.matrix.isIdentity();
    for (const hit of c.path.hitTestAll(c.hitPt, { stroke: true, tolerance: c.hitTol })) {
      const curve = hit.location?.curve;
      if (!curve) continue;
      const globalPt = parentIdentity ? hit.point : c.parent.localToGlobal(hit.point);
      const dist = globalPt.getDistance(pt);
      if (dist <= tolerance && (!best || dist < best.dist)) best = { bend: { curve, path: c.path }, dist };
    }
  }
  return best?.bend ?? null;
}

export function findStampAtPoint(pt: paper.Point, tolerance: number): paper.Item | null {
  if (!Engine.paperScope || !Engine.paperScope.project) return null;

  // Check currently active stamp first
  const activeStamp = Engine.getSelectedStampItem();
  if (activeStamp && activeStamp.bounds && activeStamp.project === Engine.paperScope.project) {
    const hitArea = activeStamp.bounds.expand(Math.max(tolerance * 2, 16));
    if (hitArea.contains(pt)) {
      return activeStamp;
    }
  }

  const stamps = Engine.paperScope.project.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && !!i.data?.isStamp && i.visible !== false,
  });
  if (stamps.length === 0) return null;

  let closestStamp: paper.Item | null = null;
  let minDist = Infinity;
  for (let i = stamps.length - 1; i >= 0; i--) {
    const stamp = stamps[i];
    if (!stamp.bounds) continue;
    const hitArea = stamp.bounds.expand(Math.max(tolerance * 2, 16));
    if (hitArea.contains(pt)) {
      const dist = pt.getDistance(stamp.bounds.center);
      if (dist < minDist) {
        minDist = dist;
        closestStamp = stamp;
      }
    }
  }
  return closestStamp;
}

/** The outermost group an item's in (a pattern piece's, say), so what's added beside it goes in too. */
export function outermostGroupOf(item: paper.Item | undefined): paper.Item | null {
  let group: paper.Item | null = null;
  let parent = item?.parent;
  while (parent && parent.className === "Group" && parent.name !== "Background") {
    group = parent;
    parent = parent.parent;
  }
  return group;
}
