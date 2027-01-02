/**
 * A fish-eye dart (The Fitting Book: back waist draglines on a dress, p. 182–187): a diamond,
 * pointed at both ends and widest in the middle, taking in the fabric between its ends.
 *
 * Inside the piece it's drawn as a diamond. Where it crosses the cutting line (a dress's waist
 * seam), the part on this piece is a dart from that seam to its end inside the piece, and the seam
 * across it gets a cap as when a dart is added. The rest of it goes on the piece across the seam,
 * when that's chosen (other-piece.ts): a dart from its seam, as wide there as on this piece so the
 * legs meet when the seam's sewn, and as long as the diamond runs past the seam.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { FishEyeDartSettings } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { renderOriginalGhost } from "./utils";
import { addHaloText, addMark, GUIDE_BLUE, GUIDE_WARN, sayNoCuttingLine } from "./draw";
import { drawLegs } from "./dart-contour";
import { capPoint, freshCopy, layerNamed, originalOutline, outlineOf, PX_PER_IN, replaceSeam, seamEnd, toPoint, toXY } from "./dart-geometry";
import { chooseOtherPiece, clearOtherPiece, finishOtherPiece } from "./other-piece";
import { alterationSteps } from "./steps";

/** Its two ends. Its width is the amount. */
let ends: [paper.Point, paper.Point] | null = null;
let press: 0 | 1 = 0;
let made = false;
let problem: "bothOutside" | "runsOff" | "notAcross" | "otherDoesntFit" | null = null;
/** It crosses the seam, and there's a piece the rest of it could go on that hasn't been chosen. */
let couldCarry = false;
/** The other piece got its part of the dart. Without it, the dart's only on this piece. */
let onOther = false;
/** Where the dart is on the other piece's cutting line, once it's been put there; null to keep it as far along its seam as on this piece. */
let otherPlaced: paper.Point | null = null;
/** Where it is on the other piece, the last time it was worked out: its handle. */
let otherAt: paper.Point | null = null;

function widthPx(): number {
  return alterState.spreadAmount * (alterState.spreadUnit === "cm" ? PX_PER_IN / 2.54 : PX_PER_IN);
}

/** The diamond: one end, the middle out to one side, the other end, the middle out to the other side. */
function diamond(): paper.Point[] | null {
  if (!ends) return null;
  const [a, b] = ends;
  const along = b.subtract(a);
  if (along.length < 1) return null;
  const out = along.rotate(90, new Engine.paperScope!.Point(0, 0)).normalize(widthPx() / 2);
  const mid = a.add(b).divide(2);
  return [a, mid.add(out), b, mid.subtract(out)];
}

/** A dart on a cutting line: its legs where they meet it, and its point inside the piece. */
interface SeamDart {
  tip: paper.Point;
  legs: [paper.Point, paper.Point];
}

const wrapOn = (outline: paper.Path, o: number) => ((o % outline.length) + outline.length) % outline.length;

/**
 * The dart where the diamond crosses the cutting line: its legs where the diamond's sides from the
 * end inside the piece first meet the line, and its point that end. The legs are in the order the
 * cutting line runs between them the short way, as an added dart's are.
 */
function dartAcross(outline: paper.Path, shape: paper.Point[], inside: 0 | 1): SeamDart | null {
  const scope = Engine.paperScope!;
  const tip = inside === 0 ? shape[0] : shape[2];
  const far = inside === 0 ? shape[2] : shape[0];
  const firstHit = (side: paper.Point) => {
    const edge = new scope.Path({ segments: [tip, side, far], insert: false });
    const hits = outline.getIntersections(edge).map((h) => h.point);
    return hits.sort((p, q) => edge.getOffsetOf(p) - edge.getOffsetOf(q))[0] ?? null;
  };
  const l0 = firstHit(shape[1]);
  const l1 = firstHit(shape[3]);
  if (!l0 || !l1 || l0.getDistance(l1) < 1) return null;
  const ahead = wrapOn(outline, outline.getNearestLocation(l1).offset - outline.getNearestLocation(l0).offset);
  return { tip, legs: ahead <= outline.length / 2 ? [l0, l1] : [l1, l0] };
}

/** Draws a dart on its piece, pressed toward leg `toward`: the cutting line gets the cap between its legs, and the legs are drawn. */
function drawDart(layer: paper.Layer, outline: paper.Path, { tip, legs }: SeamDart, toward: 0 | 1): boolean {
  const scope = Engine.paperScope!;
  const at = (o: number) => outline.getPointAt(wrapOn(outline, o));
  const [oa, ob] = legs.map((leg) => outline.getNearestLocation(leg).offset);
  const through = at(oa + wrapOn(outline, ob - oa) / 2);
  const away = toward === 0 ? at(oa - 10).subtract(legs[0]) : at(ob + 10).subtract(legs[1]);
  const cap = capPoint(tip, legs, toward, away);
  const across = new scope.Path({ segments: [legs[0], cap, legs[1]], insert: false });
  if (!replaceSeam(layer, outline, legs[0], through, legs[1], across)) return false;
  drawLegs(layer, outline, legs, tip);
  return true;
}

/** How far along the cutting line its seam's corners are from `from`, back and ahead; null if it has none. */
function toCorners(outline: paper.Path, from: number): [number, number] | null {
  const before = seamEnd(outline, from, -1);
  const after = seamEnd(outline, from, 1);
  return before && after ? [wrapOn(outline, from - before.location.offset), wrapOn(outline, after.location.offset - from)] : null;
}

/**
 * The dart on the piece across the seam, from the one on this piece (`near`, on `nearOutline`) and
 * the diamond's end past the seam (`far`). It's put together with this piece's dart as the two are
 * sewn: turned so its seam lies along this one's and the pieces are either side of it. Its legs
 * are as far apart as this one's, about `placed`, or as far along its seam as they are on this
 * piece's. Its legs are in the order its own cutting line runs; `swapped` says that's the other way round.
 */
function dartOnOther(outline: paper.Path, nearOutline: paper.Path, near: SeamDart, far: paper.Point, placed: paper.Point | null) {
  const origin = new Engine.paperScope!.Point(0, 0);
  const [a, b] = near.legs;
  const mid = a.add(b).divide(2);
  const along = b.subtract(a).normalize();
  // Out of this piece, across the seam.
  let out = along.rotate(90, origin);
  if (out.dot(near.tip.subtract(mid)) > 0) out = out.multiply(-1);
  const hand = Math.sign(along.cross(out));

  // Which way the other piece's line runs along the seam, the two put together: the same way as
  // this piece's, or against it.
  const facing = (o: number) => {
    const tangent = outline.getTangentAt(o);
    const p = outline.getPointAt(o);
    const normal = tangent.rotate(90, origin);
    const inward = outline.contains(p.add(normal)) ? normal : normal.multiply(-1);
    return { inward, swapped: Math.sign(tangent.cross(inward)) !== hand };
  };

  let at: number;
  if (placed) at = outline.getNearestLocation(placed).offset;
  else {
    // The seam that faces this piece, with the pieces the way they lie on the pattern.
    const centre = outline.bounds.center;
    const ray = new Engine.paperScope!.Path.Line({ from: centre, to: centre.subtract(out.multiply(outline.bounds.width + outline.bounds.height)), insert: false });
    const hit = outline.getIntersections(ray).sort((p, q) => q.point.getDistance(centre) - p.point.getDistance(centre))[0];
    if (!hit) return null;
    at = hit.offset;
    const nearFrom = nearOutline.getNearestLocation(a).offset;
    const nearMid = nearFrom + wrapOn(nearOutline, nearOutline.getNearestLocation(b).offset - nearFrom) / 2;
    const here = toCorners(nearOutline, wrapOn(nearOutline, nearMid));
    const there = toCorners(outline, at);
    if (here && there) {
      const part = here[0] / (here[0] + here[1]);
      at = wrapOn(outline, at - there[0] + (facing(at).swapped ? 1 - part : part) * (there[0] + there[1]));
    }
  }
  const point = outline.getPointAt(at);

  // Its legs, as far apart straight across as this piece's (a curved seam is a little longer between them).
  const width = a.getDistance(b);
  let half = width / 2;
  const ends = (): [paper.Point, paper.Point] => [outline.getPointAt(wrapOn(outline, at - half)), outline.getPointAt(wrapOn(outline, at + half))];
  for (let i = 0; i < 8; i++) half *= width / Math.max(ends()[0].getDistance(ends()[1]), 1e-3);
  const corners = toCorners(outline, at);
  if (!(half < outline.length / 4) || (corners && Math.min(...corners) < half)) return { point, dart: null, swapped: false };
  const legs = ends();
  const { swapped, inward } = facing(at);
  const span = legs[1].subtract(legs[0]).normalize();
  let into = span.rotate(90, origin);
  if (into.dot(inward) < 0) into = into.multiply(-1);
  const reach = far.subtract(mid);
  const tip = legs[0].add(legs[1]).divide(2).add(span.multiply(reach.dot(along) * (swapped ? -1 : 1))).add(into.multiply(reach.dot(out)));
  return { point, dart: reach.dot(out) > 1 && outline.contains(tip) ? { tip, legs } : null, swapped };
}

/** The diamond's dart where it crosses the seam, on this piece and, when one's chosen and it fits there, on the other. Returns whether it was made. */
function makeAcross(layer: paper.Layer, outline: paper.Path, shape: paper.Point[], inside: 0 | 1): boolean {
  const near = dartAcross(outline, shape, inside);
  if (!near) return false;
  if (alterState.cfAlteredLayerName) {
    const other = layerNamed(alterState.cfAlteredLayerName);
    const otherOutline = other ? outlineOf(other) : null;
    const across = otherOutline && dartOnOther(otherOutline, outline, near, inside === 0 ? shape[2] : shape[0], otherPlaced);
    otherAt = across ? across.point : null;
    const toward = across?.swapped ? (press === 0 ? 1 : 0) : press;
    onOther = !!other && !!otherOutline && !!across?.dart && drawDart(other, otherOutline, across.dart, toward);
    if (!onOther) problem = "otherDoesntFit";
  } else couldCarry = fishEyeOtherPieces().length > 0;
  return drawDart(layer, outline, near, press);
}

function refresh() {
  const { alteredLayer } = freshCopy();
  if (alterState.cfAlteredLayerName) freshCopy(alterState.cfOriginalLayerName, alterState.cfAlteredLayerName);
  made = onOther = couldCarry = false;
  problem = null;
  otherAt = null;
  const outline = alteredLayer ? outlineOf(alteredLayer) : null;
  const shape = diamond();
  if (alteredLayer && outline && shape && ends && widthPx() > 0) {
    const inside = ends.map((e) => outline.contains(e));
    if (!inside[0] && !inside[1]) problem = "bothOutside";
    else if (inside[0] && inside[1]) {
      // Both ends inside: a diamond, if it's all on the piece.
      if (outline.getIntersections(new Engine.paperScope!.Path({ segments: shape, closed: true, insert: false })).length) problem = "runsOff";
      else {
        new Engine.paperScope!.Path({ segments: shape, closed: true, strokeColor: outline.strokeColor, strokeWidth: outline.strokeWidth, strokeScaling: outline.strokeScaling, parent: alteredLayer, data: { isDartLegs: true } });
        made = true;
        if (alterState.cfAlteredLayerName) problem = "notAcross";
      }
    } else made = makeAcross(alteredLayer, outline, shape, inside[0] ? 0 : 1);
  }
  guides();
}

/** The guides: the piece as it was once it's made, the diamond dashed, its handles, and why it can't be made, or isn't on the other piece. */
function guides() {
  clearHelpers();
  if (sayNoCuttingLine(originalOutline()) || !ends) return;
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const group = getHelperGroup();
  if (made) renderOriginalGhost();
  const shape = diamond();
  if (shape) {
    const line = new scope.Path({ segments: shape, closed: true, strokeColor: GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [6 / zoom, 4 / zoom] });
    line.data = { isHelper: true };
    group.addChild(line);
  }
  const along = ends[1].subtract(ends[0]);
  const away = along.length > 1e-6 ? along.normalize(18) : new scope.Point(0, 18);
  addMark(group, ends[0], "end0", t("Dart.end"), problem ? GUIDE_WARN : GUIDE_BLUE, away.multiply(-1).add(new scope.Point(0, 3)));
  addMark(group, ends[1], "end1", t("Dart.end"), problem ? GUIDE_WARN : GUIDE_BLUE, away.add(new scope.Point(0, 3)));
  if (shape && widthPx() > 0) addMark(group, shape[1], "width", t("Dart.width"), GUIDE_BLUE, away.rotate(90, new scope.Point(0, 0)).add(new scope.Point(0, 3)));
  if (otherAt) addMark(group, otherAt, "other", t("Dart.seam"), problem ? GUIDE_WARN : GUIDE_BLUE);
  if (problem) addHaloText(group, ends[0].add(ends[1]).divide(2).add(new scope.Point(0, 30 / zoom)), t(`Dart.${problem}`), 10, GUIDE_WARN);
  else if (couldCarry && made) addHaloText(group, ends[0].add(ends[1]).divide(2).add(new scope.Point(0, 30 / zoom)), t("Dart.chooseOther"), 10);
  group.bringToFront();
}

/** The fish-eye's part of the dart alteration (dart.ts picks it). */
export const fishEye = {
  start(saved?: FishEyeDartSettings) {
    if (saved) {
      ends = [toPoint(saved.ends[0]), toPoint(saved.ends[1])];
      press = saved.press;
      alterState.spreadAmount = saved.width;
      alterState.spreadUnit = saved.unit;
      const other = saved.other && layerNamed(saved.other.originalLayerName);
      if (saved.other && other) {
        chooseOtherPiece(other);
        otherPlaced = toPoint(saved.other.at);
      }
    } else {
      press = 0;
      alterState.spreadAmount = 0;
      alterState.spreadDirection = "add";
      // Up and down the middle of the piece, half its height long.
      const original = layerNamed(alterState.originalLayerName);
      const outline = original ? outlineOf(original) : null;
      const box = outline?.bounds;
      ends = box ? [box.center.subtract(new Engine.paperScope!.Point(0, box.height / 4)), box.center.add(new Engine.paperScope!.Point(0, box.height / 4))] : null;
    }
    refresh();
  },
  refresh,
  guides,
  ready: () => made,
  settings: (): FishEyeDartSettings | null =>
    ends
      ? {
          kind: "fishEye",
          ends: [toXY(ends[0]), toXY(ends[1])],
          width: alterState.spreadAmount,
          unit: alterState.spreadUnit,
          press,
          ...(alterState.cfOriginalLayerName && otherAt ? { other: { originalLayerName: alterState.cfOriginalLayerName, at: toXY(otherAt) } } : {}),
        }
      : null,
  /** Before it's finished: a piece across the seam that has none of the dart is left as it was. */
  leaveOther() {
    if (!made || onOther) return;
    clearOtherPiece();
    otherAt = null;
  },
  /** Both pieces made: the other goes with this one, and each keeps how it's cut. */
  finished(piece: paper.Layer) {
    const other = layerNamed(alterState.cfAlteredLayerName);
    if (!other) return;
    for (const [made, from] of [[piece, alterState.originalLayerName], [other, alterState.cfOriginalLayerName]] as const) {
      made.data = { ...Engine.withoutAlteration(layerNamed(from)?.data), ...made.data };
    }
    finishOtherPiece(piece);
  },
  reset() {
    ends = null;
    press = 0;
    made = onOther = couldCarry = false;
    problem = null;
    otherPlaced = null;
    otherAt = null;
    alterState.cfOriginalLayerName = null;
    alterState.cfAlteredLayerName = null;
  },
  handles: () => {
    const shape = diamond();
    if (!ends) return [];
    return [{ key: "end0", point: ends[0] }, { key: "end1", point: ends[1] }, ...(shape && widthPx() > 0 ? [{ key: "width", point: shape[1] }] : []), ...(otherAt ? [{ key: "other", point: otherAt }] : [])];
  },
  /** An end goes where it's dragged; the width handle sets the width, twice its distance from the line between the ends. */
  moveHandle(key: string, pt: paper.Point) {
    if (!ends) return;
    if (key === "other") {
      const other = layerNamed(alterState.cfOriginalLayerName);
      otherPlaced = (other && outlineOf(other)?.getNearestPoint(pt)) ?? null;
    }
    if (key === "end0") ends = [pt, ends[1]];
    else if (key === "end1") ends = [ends[0], pt];
    else if (key === "width") {
      const line = new Engine.paperScope!.Path.Line({ from: ends[0], to: ends[1], insert: false });
      const inches = (2 * line.getNearestPoint(pt).getDistance(pt)) / PX_PER_IN;
      alterState.spreadAmount = alterState.spreadUnit === "cm" ? inches * 2.54 : inches;
    }
    refresh();
  },
  press: () => press,
  pressOtherWay() {
    press = press === 0 ? 1 : 0;
    refresh();
  },
};

/**
 * The pieces a fish-eye can be carried onto, across the seam: not one altered along with another,
 * as those are changed together. None while an earlier step of a piece is changed, since the
 * steps after it are done again on the one piece.
 */
export function fishEyeOtherPieces(): paper.Layer[] {
  const changing = alterState.stepPieceName !== null && alterState.stepPieceName !== alterState.originalLayerName;
  if (changing && alterState.stepsBefore.length + alterState.stepsAfter.length > 0) return [];
  const mine = [alterState.originalLayerName, alterState.alteredLayerName, alterState.cfAlteredLayerName, alterState.stepPieceName];
  return Engine.getLayoutPieces().filter((l) => !mine.includes(l.name) && (!l.data?.alterationRecord || alterationSteps(l).length > 0));
}

/** Whether the fish-eye crosses the seam, so a piece can be chosen for the rest of it, or has been. */
export const fishEyeCrosses = () => made && (couldCarry || !!alterState.cfAlteredLayerName);

/** The piece the fish-eye is carried onto, as it was; null for none. */
export const fishEyeOtherPiece = (): string | null => alterState.cfOriginalLayerName;

/** Carries the fish-eye onto a piece across the seam, or with null, onto none. */
export function setFishEyeOtherPiece(layer: paper.Layer | null) {
  if (layer) chooseOtherPiece(layer);
  else clearOtherPiece();
  otherPlaced = null;
  fishEye.refresh();
}
