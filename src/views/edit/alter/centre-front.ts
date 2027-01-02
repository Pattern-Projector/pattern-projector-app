/**
 * A princess seam's centre front, altered with the side front in the same view. It's chosen once
 * "Princess seam" is picked, and a copy of it is altered alongside the side front's. Its panel
 * seam runs between two marks, placed on its corners and moved by dragging.
 */
import * as Engine from "@/views/edit/engine";
import { alterState } from "./state";
import { chooseOtherPiece, clearOtherPiece } from "./other-piece";
import { freshPiece } from "./bust/princess-sizes";

/** The centre front's copy being altered, as it was, and its outline. */
export function resetCentreFront(): { layer: paper.Layer; outline: paper.Path } | null {
  if (!alterState.cfOriginalLayerName || !alterState.cfAlteredLayerName) return null;
  return freshPiece(alterState.cfOriginalLayerName, alterState.cfAlteredLayerName);
}

/** Which way is down on the side front: as on its template (towards its waist). */
export function princessDown(): paper.Point {
  const scope = Engine.paperScope!;
  const t = alterState.bustTemplate;
  if (!t) return new scope.Point(0, 1);
  const side = t.waistSide.subtract(t.waistCenter).normalize();
  const down = new scope.Point(-side.y, side.x);
  return down.dot(t.waistCenter.subtract(t.apex)) < 0 ? down.multiply(-1) : down;
}

/** How far off the way the panel seam runs the centre front's own down can be, in degrees. */
const MOST_SLANT = 30;
/** Edges within this many degrees of each other run the same way. */
const SAME_WAY = 0.5;
/** How much of the panel seam's length the centre edge has to be, to go by it. */
const EDGE_SHARE = 0.4;

/**
 * Which way is down on the centre front, which can lie another way than the side front does on the pattern. Its panel
 * seam's marks say about which way, and its straight centre edge (or its grainline) says exactly. With neither, it's
 * as on the side front, or the other way up, if that's about right.
 */
export function centreFrontDown({ layer, outline }: { layer: paper.Layer; outline: paper.Path }): paper.Point {
  const sideDown = princessDown();
  const { cfSeamWaist: waist, cfSeamTop: top } = alterState;
  if (!waist || !top || waist.getDistance(top) < 1) return sideDown;
  const seam = waist.subtract(top);
  /** This way or the opposite, whichever runs down the seam. Null if neither's near enough to it. */
  const downSeam = (way: paper.Point) => {
    const down = (way.dot(seam) < 0 ? way.multiply(-1) : way).normalize();
    return Math.abs(down.getDirectedAngle(seam)) < MOST_SLANT ? down : null;
  };

  // The straight edges that could be the centre, leaving out the panel seam itself.
  const total = outline.length;
  const [from, to] = [waist, top].map((p) => outline.getNearestLocation(p).offset);
  const forward = (to - from + total) % total;
  const [start, span] = forward <= total / 2 ? [from, forward] : [to, total - forward];
  const edges = outline.curves.flatMap((curve) => {
    // A point drawn twice has an edge with no length, which runs no way at all.
    const middle = curve.length > 1 ? curve.getLocationAt(curve.length / 2)?.offset : undefined;
    if (middle === undefined || !curve.isStraight() || (middle - start + total) % total < span) return [];
    const way = downSeam(curve.point2.subtract(curve.point1));
    return way ? [{ way, length: curve.length }] : [];
  });
  let centre = { way: sideDown, length: 0 };
  for (const { way } of edges) {
    const length = edges.reduce((sum, edge) => sum + (Math.abs(edge.way.getDirectedAngle(way)) < SAME_WAY ? edge.length : 0), 0);
    if (length > centre.length) centre = { way, length };
  }
  if (centre.length > seam.length * EDGE_SHARE) return centre.way;

  const grain = Engine.getGrainline(layer);
  return (grain && downSeam(grain.b.subtract(grain.a))) ?? downSeam(sideDown) ?? seam.normalize();
}

/**
 * The centre front chosen: a copy of it shown, to alter with the side front. Its panel seam is
 * marked by its template (or where it was before, when reopened).
 */
export function choosePrincessCentreFront(layer: paper.Layer, marks?: { waist: paper.Point; top: paper.Point }) {
  if (!Engine.paperScope?.project) return;
  chooseOtherPiece(layer);
  if (marks) {
    alterState.cfSeamWaist = marks.waist;
    alterState.cfSeamTop = marks.top;
  }
}

/** No centre front any more: its copy and template go, and the piece shows as it was. */
export function clearPrincessCentreFront() {
  const name = alterState.cfOriginalLayerName;
  clearOtherPiece();
  alterState.cfSeamWaist = null;
  alterState.cfSeamTop = null;
  alterState.cfTemplateSide = null;
  const layer = Engine.paperScope?.project.layers.find((l) => l.name === name);
  if (layer) layer.visible = true;
  alterState.hiddenPieceNames = alterState.hiddenPieceNames.filter((n) => n !== name);
}
