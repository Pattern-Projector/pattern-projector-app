/**
 * A princess seam's centre front, altered with the side front in the same view. It's chosen once
 * "Princess seam" is picked, and a copy of it is altered alongside the side front's. Its panel
 * seam runs between two marks, placed on its corners and moved by dragging.
 */
import * as Engine from "@/views/edit/engine";
import { alterState } from "./state";
import { alteredName, joinBoundaryPaths, resetAlteredLayer } from "./utils";
import { halfPlane, isOrHolds, polygon, smoothAt, unite } from "./bust/princess";

/** How far down a point is. */
const depth = (p: paper.Point, down: paper.Point) => p.dot(down);

/** The centre front's copy being altered, as it was, and its outline. */
export function resetCentreFront(): { layer: paper.Layer; outline: paper.Path } | null {
  if (!alterState.cfOriginalLayerName || !alterState.cfAlteredLayerName) return null;
  const { alteredLayer } = resetAlteredLayer(alterState.cfOriginalLayerName, alterState.cfAlteredLayerName);
  const outline = alteredLayer ? joinBoundaryPaths(alteredLayer) : null;
  if (!alteredLayer || !outline || !outline.closed) return null;
  return { layer: alteredLayer, outline };
}

/** Which way is down on the pieces: as on the side front's template (towards its waist). */
export function princessDown(): paper.Point {
  const scope = Engine.paperScope!;
  const t = alterState.bustTemplate;
  if (!t) return new scope.Point(0, 1);
  const side = t.waistSide.subtract(t.waistCenter).normalize();
  const down = new scope.Point(-side.y, side.x);
  return down.dot(t.waistCenter.subtract(t.apex)) < 0 ? down.multiply(-1) : down;
}

/** Takes away the centre front's copy, if there is one (its template stays where it is). */
function removeCentreFrontCopy() {
  const layers = Engine.paperScope?.project.layers ?? [];
  layers.find((l) => l.name === alterState.cfAlteredLayerName)?.remove();
  alterState.cfOriginalLayerName = null;
  alterState.cfAlteredLayerName = null;
}

/**
 * The centre front chosen: a copy of it shown, to alter with the side front. Its panel seam is
 * marked by its template (or where it was before, when reopened).
 */
export function choosePrincessCentreFront(layer: paper.Layer, marks?: { waist: paper.Point; top: paper.Point }) {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  removeCentreFrontCopy();
  const copy = new scope.Layer();
  copy.name = alteredName(layer.name);
  for (const item of layer.children) {
    if (item.data?.isHelper || item.data?.isBustPointMark || item.name === "fabricBoundary") continue;
    const cloned = item.clone({ insert: false, deep: true });
    cloned.selected = false;
    copy.addChild(cloned);
  }
  copy.insertAbove(layer);
  layer.visible = false;
  // Shown again if the alteration's cancelled.
  if (!alterState.hiddenPieceNames.includes(layer.name)) alterState.hiddenPieceNames.push(layer.name);
  alterState.cfOriginalLayerName = layer.name;
  alterState.cfAlteredLayerName = copy.name;
  if (marks) {
    alterState.cfSeamWaist = marks.waist;
    alterState.cfSeamTop = marks.top;
  }
  // The side front's layer stays the one being worked on.
  if (alterState.alteredLayerName) Engine.settings.activeLayerName = alterState.alteredLayerName;
}

/** No centre front any more: its copy and template go, and the piece shows as it was. */
export function clearPrincessCentreFront() {
  const name = alterState.cfOriginalLayerName;
  removeCentreFrontCopy();
  alterState.cfSeamWaist = null;
  alterState.cfSeamTop = null;
  const layer = Engine.paperScope?.project.layers.find((l) => l.name === name);
  if (layer) layer.visible = true;
  alterState.hiddenPieceNames = alterState.hiddenPieceNames.filter((n) => n !== name);
}

/**
 * The piece cut level at `level` (how far down) and everything above moved up by `amount`: opened
 * for more than nought, overlapped for less. The edges are joined smoothly across. What else is
 * above the cut on `layer` moves with it. Returns the new outline, and the cut's ends.
 */
export function shiftAbove(layer: paper.Layer | null, outline: paper.PathItem, level: number, amount: number, down: paper.Point, skip?: paper.Item) {
  const scope = Engine.paperScope!;
  const across = new scope.Point(-down.y, down.x);
  const reach = (outline.bounds.width + outline.bounds.height) * 4;
  const centre = outline.bounds.center;
  const at = centre.add(down.multiply(level - depth(centre, down)));
  const line = new scope.Path.Line({ from: at.subtract(across.multiply(reach)), to: at.add(across.multiply(reach)), insert: false });
  const crossings = outline.getIntersections(line).map((h) => h.point).sort((a, b) => a.dot(across) - b.dot(across));
  if (crossings.length < 2) return { outline, ends: null };
  const [left, right] = [crossings[0], crossings[crossings.length - 1]];
  const above = halfPlane(at, across, at.subtract(down), reach);
  const up = down.multiply(-amount);
  const top = outline.intersect(above, { insert: false });
  const bottom = outline.subtract(above, { insert: false });
  top.translate(up);
  const parts = [bottom, top];
  if (amount > 0) parts.push(polygon([left, right, right.add(up), left.add(up)]));
  const result = unite(parts);
  if (amount < 0) {
    // Overlapped, the edges cross a little way from the cut: straight across from the edge below
    // to the edge above, leaving out the bits the cut made.
    const own = pathsOf(outline).flatMap((path) => path.segments.map((seg) => seg.point));
    const kept = [...own, ...own.map((p) => p.add(up))];
    dropNear(result, [left, right, left.add(up), right.add(up)], -amount + 1, kept);
  } else {
    smoothAt(result, [left, right, left.add(up), right.add(up)]);
  }
  if (layer) {
    for (const item of [...layer.children]) {
      if ((skip && isOrHolds(item, skip)) || item.data?.isHelper || item.name === "fabricBoundary") continue;
      if (above.contains(item.bounds.center)) item.translate(up);
    }
  }
  return { outline: result, ends: [left.add(up.multiply(0.5)), right.add(up.multiply(0.5))] as const };
}

/** A shape's paths: itself, or its children. */
function pathsOf(shape: paper.PathItem): paper.Path[] {
  return shape.className === "CompoundPath" ? (shape.children as paper.Path[]) : [shape as paper.Path];
}

/** Takes out the points within `within` of these (but not the outline's own `kept`), so the edge runs straight past. */
export function dropNear(shape: paper.PathItem, points: paper.Point[], within: number, kept: paper.Point[]) {
  for (const path of pathsOf(shape)) {
    for (const seg of [...path.segments]) {
      if (path.segments.length <= 3) break;
      const near = points.some((p) => seg.point.getDistance(p) < within);
      const own = kept.some((p) => seg.point.getDistance(p) < 0.5);
      if (near && !own) seg.remove();
    }
  }
}

/** How far down the centre front's waist is: its mark, or its lowest point. */
export function centreFrontWaistDepth(outline: paper.Path, down: paper.Point): number {
  if (alterState.cfSeamWaist) return depth(alterState.cfSeamWaist, down);
  let waist = -Infinity;
  for (let i = 0; i <= 200; i++) waist = Math.max(waist, depth(outline.getPointAt((outline.length * i) / 200), down));
  return waist;
}
