/**
 * A fish-eye dart (The Fitting Book: back waist draglines on a dress, p. 182–187): a diamond,
 * pointed at both ends and widest in the middle, taking in the fabric between its ends.
 *
 * Inside the piece it's drawn as a diamond. Where it crosses the cutting line (a dress's waist
 * seam), the part on this piece is a dart from that seam to its end inside the piece, and the seam
 * across it gets a cap as when a dart is added. The piece on the other side of the seam takes its
 * own fish-eye.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import type { FishEyeDartSettings } from "./types";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { renderOriginalGhost, resetAlteredLayer } from "./utils";
import { addHaloText, addMark, GUIDE_BLUE, GUIDE_WARN } from "./draw";
import { capPoint, layerNamed, outlineOf, PX_PER_IN, replaceSeam, toPoint, toXY } from "./dart-geometry";

/** Its two ends. Its width is the amount. */
let ends: [paper.Point, paper.Point] | null = null;
let press: 0 | 1 = 0;
let made = false;
let problem: "bothOutside" | "runsOff" | null = null;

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

/**
 * The dart where the diamond crosses the cutting line: its legs where the diamond's sides from the
 * end inside the piece first meet the line, its point that end, and the cap between the legs.
 */
function dartAcross(layer: paper.Layer, outline: paper.Path, shape: paper.Point[], inside: 0 | 1): boolean {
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
  if (!l0 || !l1 || l0.getDistance(l1) < 1) return false;
  // In the order the cutting line runs between them the short way, as an added dart's legs are.
  const len = outline.length;
  const ahead = (from: number, to: number) => (((to - from) % len) + len) % len;
  const o0 = outline.getNearestLocation(l0).offset;
  const o1 = outline.getNearestLocation(l1).offset;
  const legs: [paper.Point, paper.Point] = ahead(o0, o1) <= len / 2 ? [l0, l1] : [l1, l0];
  const [oa, ob] = ahead(o0, o1) <= len / 2 ? [o0, o1] : [o1, o0];
  const at = (o: number) => outline.getPointAt(((o % len) + len) % len);
  const through = at(oa + ahead(oa, ob) / 2);
  const away = press === 0 ? at(oa - 10).subtract(legs[0]) : at(ob + 10).subtract(legs[1]);
  const cap = capPoint(tip, legs, press, away);
  const across = new scope.Path({ segments: [legs[0], cap, legs[1]], insert: false });
  if (!replaceSeam(layer, outline, legs[0], through, legs[1], across)) return false;
  new scope.Path({ segments: [legs[0], tip, legs[1]], strokeColor: outline.strokeColor, strokeWidth: outline.strokeWidth, strokeScaling: outline.strokeScaling, parent: layer, data: { isDartLegs: true } });
  return true;
}

function refresh() {
  const { alteredLayer } = resetAlteredLayer();
  made = false;
  problem = null;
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
      }
    } else made = dartAcross(alteredLayer, outline, shape, inside[0] ? 0 : 1);
  }
  guides();
}

/** The guides: the piece as it was once it's made, the diamond dashed, its handles, and why it can't be made. */
function guides() {
  clearHelpers();
  if (!ends) return;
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
  if (problem) addHaloText(group, ends[0].add(ends[1]).divide(2).add(new scope.Point(0, 30 / zoom)), t(`Dart.${problem}`), 10, GUIDE_WARN);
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
    ends ? { kind: "fishEye", ends: [toXY(ends[0]), toXY(ends[1])], width: alterState.spreadAmount, unit: alterState.spreadUnit, press } : null,
  reset() {
    ends = null;
    press = 0;
    made = false;
    problem = null;
  },
  handles: () => {
    const shape = diamond();
    if (!ends) return [];
    return [{ key: "end0", point: ends[0] }, { key: "end1", point: ends[1] }, ...(shape && widthPx() > 0 ? [{ key: "width", point: shape[1] }] : [])];
  },
  /** An end goes where it's dragged; the width handle sets the width, twice its distance from the line between the ends. */
  moveHandle(key: string, pt: paper.Point) {
    if (!ends) return;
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
