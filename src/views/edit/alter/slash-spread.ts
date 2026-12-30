import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { AlterNodeBackup, SlashMethod, SlashSettings, SpreadDirection, SpreadType, SpreadUnit } from "./types";
import type { AlterationDef } from "./registry";
import { confirmedGrainline } from "./steps";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { alterState, clearHelpers, getHelperGroup } from "./state";
import { chosenLine, closedOutlines, CORNER_REACH, formatFractionOrDecimal, isGrainPart, isHiddenSize, joinedOutline, OVERLAYS, renderOriginalGhost, resetAlteredLayer, splitPathAtCrossings, useSeamAllowance } from "./utils";
import { dropHiddenFill, moveParts } from "./parts";
import { closeOverlap, middleOfOverlap } from "./close-overlap";
import { outlineOf } from "./dart-geometry";
import { cutOnLineAt, linesAcross, printedCut } from "./printed-lines";
import { planSeveral } from "./slash-several";
import { addHaloText, addHingeMarker, addSpreadWedge, GUIDE_BLUE, GUIDE_WARN, insetHinge, LABEL_INK } from "./draw";
import { cutEdges as edgesOfCut, distanceToCut, extendedCut, hingeFor, partOfPiece, sideOf } from "./cut-path";

/** Whether every corner of the cut is inside the piece as it was: a cut can only bend on the piece. */
export function cornersInside(): boolean {
  const layer = layerNamed(alterState.originalLayerName);
  if (!alterState.slashCorners.length || !layer) return true;
  const outlines = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && !Engine.isSetAside(i) && (i.className === "CompoundPath" || (i.className === "Path" && (i as paper.Path).closed)),
  }) as paper.PathItem[];
  return alterState.slashCorners.every((c) => outlines.some((o) => o.contains(c)));
}

/** A cut's length, in the unit the amount is in. */
function lengthText(px: number): string {
  return alterState.spreadUnit === "cm" ? `${((px / 96) * 2.54).toFixed(1)} cm` : `${(px / 96).toFixed(2)} in`;
}

/** The angle a bent cut turns through at a corner, inside it (90 for a square L). */
function cornerAngle(before: paper.Point, at: paper.Point, after: paper.Point): number {
  const turn = Math.abs(before.subtract(at).getDirectedAngle(after.subtract(at)));
  return Math.round(turn * 10) / 10;
}

/**
 * The cut: a dashed line through its points with a handle at each to drag. With `labelled`, a
 * pivot's ends are named (the pivot, and the end that spreads or overlaps), and the line shows its
 * length and angle; a bent one shows each leg's length and the angle at each corner. A corner
 * outside the piece draws the line in the warning colour: the cut can't bend there.
 */
export function drawSlashHelpers(points: paper.Point[], labelled = false) {
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;
  const zoom = Engine.settings?.zoom || 1;

  clearHelpers();
  const hGroup = getHelperGroup();
  if (labelled) renderOriginalGhost();
  const colour = new scope.Color(cornersInside() ? GUIDE_BLUE : GUIDE_WARN);

  const line = new scope.Path(points);
  line.strokeColor = colour;
  line.dashArray = [4, 4];
  line.strokeWidth = 1.5;
  line.strokeScaling = false;
  line.data = { isHelper: true };
  hGroup.addChild(line);

  const handleRadius = 6.5;
  const last = points.length - 1;
  // A parallel spread moves the whole side, so neither end is special.
  const pivot = alterState.spreadType !== "parallel";
  const openLabel = alterState.spreadDirection === "remove" ? t("Common.overlap") : t("Edit.spread");
  points.forEach((at, i) => {
    const name = i === 0 ? "start" : i === last ? "end" : "corner";
    const handle = new scope.Path.Circle(at, handleRadius / zoom);
    // Clear, so the line under it shows; nearly invisible, not none, so it can still be picked up.
    handle.fillColor = new scope.Color(1, 1, 1, 0.01);
    handle.strokeColor = colour;
    handle.strokeWidth = 2;
    handle.strokeScaling = false;
    handle.data = { isHelper: true, isSlashHandle: name, cornerIndex: name === "corner" ? i - 1 : undefined };
    hGroup.addChild(handle);
    if (!labelled) return;
    if (name === "corner") {
      // Outside the corner, clear of both legs.
      const out = at.subtract(points[i - 1].subtract(at).normalize().add(points[i + 1].subtract(at).normalize()));
      const dir = out.subtract(at).length > 1e-4 ? out.subtract(at).normalize() : new paper.Point(1, 0);
      addHaloText(hGroup, at.add(dir.multiply((handleRadius + 12) / zoom)), `${cornerAngle(points[i - 1], at, points[i + 1])}°`, 9);
    } else if (pivot) {
      labelBeyond(hGroup, at, points[i === 0 ? 1 : last - 1], i === 0 ? t("Edit.pivotShort") : openLabel, handleRadius);
    }
  });

  if (labelled) {
    // On a bent cut, the first leg's length goes across from the hinge's SA mark (it's short, so
    // they'd meet), and the others outside the corners, clear of the gap the spread opens.
    const moves = last > 1 ? movingSide(points) : null;
    for (let i = 1; i <= last; i++) {
      const vec = points[i].subtract(points[i - 1]);
      const middle = points[i - 1].add(points[i]).divide(2);
      let side = new scope.Point(-vec.y, vec.x).normalize(12 / zoom);
      // A straight cut's is on the side that stays, clear of the spread's own label.
      if (moves ? i === 1 || moves(middle.add(side)) < 0 : alterState.slashSwapped) side = side.multiply(-1);
      const text = last === 1 ? `${lengthText(vec.length)} • ${slashAngleText()}` : lengthText(vec.length);
      addHaloText(hGroup, middle.add(side), text, 9);
    }
  }

  hGroup.bringToFront();
}

/** A handle's name, just past the end of the line, clear of the handle. */
function labelBeyond(group: paper.Group, at: paper.Point, other: paper.Point, label: string, handleRadius: number) {
  const zoom = Engine.settings?.zoom || 1;
  const size = 10;
  const out = at.subtract(other);
  const dir = out.length > 1e-4 ? out.normalize() : new paper.Point(1, 0);
  const anchor = at.add(dir.multiply((handleRadius + 6) / zoom));
  if (Math.abs(dir.x) >= 0.5) {
    // Beside the handle, reading away from it, centred on it.
    addHaloText(group, anchor.add(new paper.Point(0, (size * 0.35) / zoom)), label, size, LABEL_INK, dir.x > 0 ? "left" : "right");
  } else {
    // Above or below it.
    addHaloText(group, anchor.add(new paper.Point(0, dir.y > 0 ? (size * 0.8) / zoom : 0)), label, size, LABEL_INK);
  }
}

function getSlashAngle(): number {
  if (!alterState.slashStart || !alterState.slashEnd) return 0;
  const delta = alterState.slashEnd.subtract(alterState.slashStart);
  let deg = delta.angle;
  if (deg < 0) deg += 360;
  return Math.round(deg * 10) / 10;
}

/**
 * The grainline the spread goes along, as the angle of its line, or null. Only an even spread goes
 * along it (a pivot turns about its hinge whichever way the grain runs), and only with Along grain on.
 */
export function spreadGrain(): number | null {
  return alterState.alongGrain && alterState.spreadType === "parallel" ? alterState.grainAngle : null;
}

/** The cut's angle: from the grainline when the spread goes along it ("90° to grain"), otherwise its own. */
function slashAngleText(): string {
  const grain = spreadGrain();
  if (grain === null) return `${getSlashAngle()}°`;
  let diff = Math.abs((((getSlashAngle() - grain) % 180) + 180) % 180);
  if (diff > 90) diff = 180 - diff;
  return t("Edit.angleToGrain").replace("{deg}", String(Math.round(diff * 10) / 10));
}

/** A piece's grainline as the angle of its line (0 to 180), or null if it has none. */
function grainAxis(layer: paper.Layer): number | null {
  const grain = Engine.getGrainline(layer);
  if (!grain) return null;
  return (((grain.b.subtract(grain.a).angle % 180) + 180) % 180);
}

/** Notes the piece's grainline, and whether the spread is to go along it. */
function useGrain(layer: paper.Layer, on: boolean) {
  alterState.grainAngle = grainAxis(layer);
  alterState.grainLine = null;
  alterState.alongGrain = on && alterState.grainAngle !== null;
  alterState.pickingGrain = false;
}

/** Selecting a straight line inside the piece makes it the line the spread goes along. */
export function pickGrainAt(pt: paper.Point, tolerance: number): boolean {
  const layer = Engine.paperScope?.project.layers.find((l) => l.name === alterState.alteredLayerName);
  const line = layer && Engine.findLineAt(layer, pt, tolerance, "grain");
  if (!line) return false;
  alterState.grainAngle = (((line.b.subtract(line.a).angle % 180) + 180) % 180);
  alterState.grainLine = { a: { x: line.a.x, y: line.a.y }, b: { x: line.b.x, y: line.b.y } };
  alterState.alongGrain = true;
  alterState.pickingGrain = false;
  applySpread();
  return true;
}

/**
 * Selecting a line printed on the piece puts a lengthen's cut along it. The part of the piece that's
 * been moved is looked at where it's shown, and its lines used where they were.
 */
export function pickCutLineAt(pt: paper.Point, tolerance: number): boolean {
  const piece = layerNamed(alterState.originalLayerName);
  if (!piece || !alterState.lengthen) return false;
  const points = cutPoints();
  const move = alterState.currentSpreadTranslation;
  const places = [pt];
  if (move && points.length > 1) {
    const side = movingSide(points);
    const was = pt.subtract(move);
    places.splice(0, 1, ...(side(pt) >= 0 ? [pt] : []), ...(side(was) < 0 ? [was] : []));
  }
  const cut = places
    .flatMap((p) => cutOnLineAt(piece, p, tolerance) ?? [])
    .sort((a, b) => a.distance - b.distance)[0];
  if (!cut) return false;
  performSlash(cut.start, cut.end, []);
  return true;
}

/** Where a new lengthen's cut goes: on the piece's printed lengthen or shorten line, if it has one that's in view. */
function printedStart(): { start: paper.Point; end: paper.Point } | null {
  const piece = layerNamed(alterState.originalLayerName);
  const cut = piece && printedCut(piece);
  const middle = cut && cut.start.add(cut.end).divide(2);
  if (cut && middle && Engine.paperScope?.view?.bounds.contains(middle)) return cut;
  // Any other line can be selected instead of dragging the cut to it.
  if (piece && linesAcross(piece).length > 0) showToast(t("Edit.lengthenPickLine"));
  return null;
}

/** A cut moved to run square to the grainline (the same middle and length), if the spread goes along it. */
function levelToGrain(line: { start: paper.Point; end: paper.Point }): { start: paper.Point; end: paper.Point } {
  const grain = spreadGrain();
  if (grain === null) return line;
  const middle = line.start.add(line.end).divide(2);
  const across = new paper.Point({ angle: grain + 90, length: line.end.subtract(line.start).length / 2 });
  // From the left, or from the top if it's upright.
  const flip = across.x < -1e-6 || (Math.abs(across.x) <= 1e-6 && across.y < 0);
  const half = flip ? across.multiply(-1) : across;
  return { start: middle.subtract(half), end: middle.add(half) };
}

/** Where an end of the cut goes: dragged near square, level or at 45° (the bias) to the grainline, it settles there. */
export function snapToGrain(fixed: paper.Point, at: paper.Point, tolerance = 3): paper.Point {
  const grain = spreadGrain();
  const vec = at.subtract(fixed);
  if (grain === null || vec.length < 1e-4) return at;
  for (const turn of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const off = ((((vec.angle - (grain + turn)) % 360) + 540) % 360) - 180;
    if (Math.abs(off) <= tolerance) return fixed.add(new paper.Point({ angle: grain + turn, length: vec.length }));
  }
  return at;
}

/** The piece's outlines as it was, before this step: where a relief cut starts. */
function originalOutlines(): paper.Path[] {
  const layer = layerNamed(alterState.originalLayerName);
  if (!layer) return [];
  return layer.getItems({
    match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper && i.name !== "fabricBoundary" && !isHiddenSize(i),
  }) as paper.Path[];
}

/** The nearest point on the piece's edge, where a relief cut's start settles. */
function nearestOnEdge(pt: paper.Point): paper.Point {
  let best: paper.Point | null = null;
  for (const outline of originalOutlines()) {
    const at = outline.getNearestPoint(pt);
    if (at && (!best || at.getDistance(pt) < best.getDistance(pt))) best = at;
  }
  return best ?? pt;
}

/** Whether the cut has a relief cut. */
export function hasRelief(): boolean {
  return alterState.reliefStart !== null && alterState.reliefEnd !== null;
}

/**
 * Adds a relief cut or takes it away. A new one starts at the corner of the piece nearest where the
 * main cut spreads (the shoulder tip, for a shoulder cut from the armhole), and ends a third of the
 * way from there along the main cut's last leg.
 */
export function setRelief(on: boolean) {
  const points = cutPoints();
  if (!points.length) return;
  if (!on) {
    alterState.reliefStart = null;
    alterState.reliefEnd = null;
  } else if (!hasRelief()) {
    alterState.slashSeveral = null;
    const edges = cutEdges(points);
    const from = points.length === 2 ? edges.near : points[points.length - 2];
    alterState.reliefEnd = edges.far.add(from.subtract(edges.far).divide(3));
    let corner: paper.Point | null = null;
    for (const outline of originalOutlines()) {
      for (const seg of outline.segments) {
        const d = seg.point.getDistance(edges.far);
        if (d > 2 && (!corner || d < corner.getDistance(edges.far))) corner = seg.point.clone();
      }
    }
    alterState.reliefStart = corner ?? edges.far.clone();
  }
  performSlash(points[0], points[points.length - 1], points.slice(1, -1));
}

/** Moves an end of the relief cut: its start onto the piece's edge, its end onto the main cut. */
export function moveReliefEnd(which: "start" | "end", to: paper.Point) {
  if (!hasRelief()) return;
  if (which === "start") alterState.reliefStart = nearestOnEdge(to);
  else alterState.reliefEnd = to.clone();
  const points = cutPoints();
  performSlash(points[0], points[points.length - 1], points.slice(1, -1));
}

/**
 * Where a bent cut's corner goes: dragged near square (within `tolerance` degrees of 90), it
 * settles square, on the circle through both ends that every square corner between them is on.
 */
export function snapCorner(before: paper.Point, after: paper.Point, at: paper.Point, tolerance = 3): paper.Point {
  if (before.getDistance(at) < 1e-4 || after.getDistance(at) < 1e-4) return at;
  if (Math.abs(cornerAngle(before, at, after) - 90) > tolerance) return at;
  const centre = before.add(after).divide(2);
  const out = at.subtract(centre);
  return out.length < 1e-4 ? at : centre.add(out.normalize(before.getDistance(after) / 2));
}

export type CutShape = "straight" | "l";

/** Whether the cut is straight or bends once, as an L. */
export function cutShape(): CutShape {
  return alterState.slashCorners.length ? "l" : "straight";
}

/**
 * Makes the cut straight or an L, from the same start. An L bends square at the middle of the
 * straight cut, its second leg half as long, towards the side that moved; straight again, it runs
 * on through that corner as far again, back where it was.
 */
export function setCutShape(shape: CutShape) {
  const start = alterState.slashStart;
  const end = alterState.slashEnd;
  if (!start || !end || shape === cutShape()) return;
  if (shape === "straight") {
    const corner = alterState.slashCorners[0];
    performSlash(start, start.add(corner.subtract(start).multiply(2)), []);
    return;
  }
  const along = end.subtract(start);
  const corner = start.add(along.divide(2));
  alterState.slashSeveral = null;
  // Out into the side that moves, which then moves as the inside of the L.
  const out = new paper.Point(along.y, -along.x).normalize(((alterState.slashSwapped ? -1 : 1) * along.length) / 2);
  alterState.slashSwapped = false;
  performSlash(start, corner.add(out), [corner]);
}

/**
 * Where the cut crosses the piece's outline nearest its start and its end (the cut's own ends
 * where it doesn't cross). Measured on the piece as it was, so spreading doesn't move them.
 */
function cutEdges(points: paper.Point[]): { near: paper.Point; far: paper.Point } {
  const scope = Engine.paperScope!;
  const layer = scope.project.layers.find((l) => l.name === alterState.originalLayerName);
  if (!layer) return { near: points[0].clone(), far: points[points.length - 1].clone() };
  const paths = layer.getItems({
    match: (i: paper.Item) => !i.data?.isHelper && i.name !== "fabricBoundary" && !isHiddenSize(i) && (i instanceof scope.Path || i instanceof scope.CompoundPath),
  }) as paper.PathItem[];
  return edgesOfCut(points, paths);
}

/**
 * The cut's guides with the spread on them: the hinge at the seam line, and the gap the spread
 * opens (or the overlap it takes in) shaded with how much.
 */
function drawSpreadHelpers(edges: { near: paper.Point; far: paper.Point }, hinge: paper.Point) {
  const points = cutPoints();
  if (!points.length) return;
  drawSlashHelpers(points, true);
  const hGroup = getHelperGroup();
  const remove = alterState.spreadDirection === "remove";
  // A bent cut opens along its last leg, from its last corner; a straight one along the whole cut.
  const straight = points.length === 2;
  const opensFrom = straight ? edges.near : points[points.length - 2];
  if (alterState.spreadType === "pivot") {
    addHingeMarker(hGroup, hinge, edges.near, straight ? edges.far : points[1]);
    const angle = alterState.currentSpreadAngle;
    if (angle !== 0) {
      const turned = (pt: paper.Point) => pt.rotate(angle, hinge);
      // With a relief cut, the two sides of a straight cut only swing apart as far as where it ends.
      const relief = reliefMove();
      const to = relief && straight ? alterState.reliefEnd! : edges.far;
      addSpreadWedge(hGroup, straight ? [hinge, to, turned(to)] : [opensFrom, edges.far, turned(edges.far), turned(opensFrom)], remove);
      // A bent cut's first leg turns about the hinge too, so it opens from there to the corner.
      if (!straight) addSpreadWedge(hGroup, [hinge, opensFrom, turned(opensFrom)], remove, false);
      if (relief) drawReliefSpread(hGroup, relief, turned, edges.far);
    }
  } else if (alterState.currentSpreadTranslation && alterState.currentSpreadTranslation.length > 0.5) {
    const move = alterState.currentSpreadTranslation;
    addSpreadWedge(hGroup, [opensFrom, edges.far, edges.far.add(move), opensFrom.add(move)], remove);
  }
  if (hasRelief()) drawReliefHelpers(hGroup);
  // The handles and their names stay on top of the shading.
  for (const item of [...hGroup.children]) {
    if (item.data?.isSlashHandle || item instanceof paper.PointText) item.bringToFront();
  }
  hGroup.bringToFront();
}


/**
 * What the relief cut opens or takes in: the wedge at its end on the main cut, and on past it, the
 * strip left between the part beyond it and the other side of the main cut.
 */
function drawReliefSpread(
  hGroup: paper.Group,
  relief: (pt: paper.Point) => paper.Point,
  turned: (pt: paper.Point) => paper.Point,
  far: paper.Point,
) {
  const { reliefStart, reliefEnd, reliefOnMoving, currentSpreadAngle, currentSpreadPivot } = alterState;
  const hinge = reliefHinge();
  if (!reliefStart || !reliefEnd || !hinge || !currentSpreadPivot || !alterState.reliefNodes.length) return;
  // The side of the main cut the part beyond goes with, and the one across from it.
  const withSide = reliefOnMoving ? turned : (pt: paper.Point) => pt;
  const across = reliefOnMoving ? (pt: paper.Point) => pt : turned;
  // Each is an overlap if the part beyond ends up over the neighbour's side of the cut between them.
  const sideOfRelief = sideOf([reliefStart, reliefEnd]);
  const back = reliefOnMoving ? relief(reliefEnd).rotate(-currentSpreadAngle, currentSpreadPivot) : relief(reliefEnd);
  addSpreadWedge(hGroup, [withSide(hinge), withSide(reliefEnd), relief(reliefEnd)], sideOfRelief(back) * sideOfRelief(far) < 0, false);
  const main = movingSide(cutPoints());
  const inOwnFrame = reliefOnMoving ? relief(far) : relief(far).rotate(-currentSpreadAngle, currentSpreadPivot);
  addSpreadWedge(hGroup, [across(reliefEnd), across(far), relief(far), relief(reliefEnd)], (main(inOwnFrame) < 0) !== reliefOnMoving, false);
}

/** The relief cut: a dashed line with a handle at each end, named at its start, and its hinge. */
function drawReliefHelpers(hGroup: paper.Group) {
  const scope = Engine.paperScope!;
  const zoom = Engine.settings?.zoom || 1;
  const { reliefStart, reliefEnd } = alterState;
  if (!reliefStart || !reliefEnd) return;
  const line = new scope.Path.Line(reliefStart, reliefEnd);
  line.strokeColor = new scope.Color(GUIDE_BLUE);
  line.dashArray = [2, 3];
  line.strokeWidth = 1.5;
  line.strokeScaling = false;
  line.data = { isHelper: true };
  hGroup.addChild(line);
  const handleRadius = 5.5;
  for (const [name, at] of [["reliefStart", reliefStart], ["reliefEnd", reliefEnd]] as const) {
    const handle = new scope.Path.Circle(at, handleRadius / zoom);
    handle.fillColor = new scope.Color(1, 1, 1, 0.01);
    handle.strokeColor = new scope.Color(GUIDE_BLUE);
    handle.strokeWidth = 2;
    handle.strokeScaling = false;
    handle.data = { isHelper: true, isSlashHandle: name };
    hGroup.addChild(handle);
  }
  labelBeyond(hGroup, reliefStart, reliefEnd, t("Edit.reliefShort"), handleRadius);
  const hinge = reliefHinge();
  if (hinge && alterState.spreadType === "pivot") addHingeMarker(hGroup, hinge, cutEdges([reliefStart, reliefEnd]).near, reliefEnd);
}

/**
 * A clear stretch across the canvas, on screen, clear of the rail, the toolbar and the drawer:
 * level with the middle of the piece (or of the canvas) if there's room there, or else the
 * nearest height that has room, or the widest there is.
 */
function clearScreenSpan(canvas: DOMRect, aimY: number): { y: number; left: number; right: number } {
  const overlays = [...document.querySelectorAll<HTMLElement>(OVERLAYS)]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  // A handle's reach above and below the line, with room for the drawer to grow a row (starting
  // the alteration adds the altered piece to its list).
  const reach = 56;
  const spanAt = (y: number) => {
    let left = canvas.left;
    let right = canvas.right;
    for (const r of overlays) {
      if (r.bottom < y - reach || r.top > y + reach) continue;
      // Whatever's on the left pushes the start right; on the right, the end left.
      if (r.left + r.width / 2 < canvas.left + canvas.width / 2) left = Math.max(left, r.right);
      else right = Math.min(right, r.left);
    }
    return { y, left, right };
  };
  const enough = Math.min(canvas.width * 0.5, 360);
  const top = canvas.top + reach * 2;
  const bottom = canvas.bottom - reach;
  const aim = Math.max(top, Math.min(bottom, aimY));
  let widest = spanAt(aim);
  for (let step = 0; step <= 24; step++) {
    for (const y of step === 0 ? [aim] : [aim - step * 20, aim + step * 20]) {
      if (y < top || y > bottom) continue;
      const span = spanAt(y);
      if (span.right - span.left >= enough) return span;
      if (span.right - span.left > widest.right - widest.left) widest = span;
    }
  }
  return widest;
}

/** How far a new cut reaches past the piece at each end, and the least it spans, in screen pixels. */
export const CUT_REACH = 32;
const MIN_SPAN = 80;

/**
 * Across the piece (its left and right edges) with a little to spare at each end to grab, not the
 * whole of `from` to `to`, if that leaves enough of a cut to drag.
 */
function acrossPiece(from: number, to: number, edges: number[] | null, reach: number, minSpan: number): { from: number; to: number } {
  if (!edges || Math.max(...edges) - Math.min(...edges) <= 0) return { from, to };
  const short = { from: Math.max(from, Math.min(...edges) - reach), to: Math.min(to, Math.max(...edges) + reach) };
  return short.to - short.from >= minSpan ? short : { from, to };
}

/**
 * Where a new cut goes: straight across the piece (`piece`, its bounds), reaching a little past
 * it at each end so the ends are easy to drag into place, and not under the drawer. Its start,
 * on the left, is the pivot.
 */
export function defaultSlashLine(piece?: paper.Rectangle | null): { start: paper.Point; end: paper.Point } | null {
  const view = Engine.paperScope?.view;
  if (!view || view.bounds.width < 1 || view.bounds.height < 1) return null;
  const canvas = (view.element as HTMLElement | undefined)?.getBoundingClientRect();
  if (!canvas || canvas.width < 1 || canvas.height < 1) {
    const b = view.bounds;
    const inset = b.width * 0.1;
    const zoom = view.zoom || 1;
    const span = acrossPiece(b.left + inset, b.right - inset, piece ? [piece.left, piece.right] : null, CUT_REACH / zoom, MIN_SPAN / zoom);
    return {
      start: new paper.Point(span.from, b.center.y),
      end: new paper.Point(span.to, b.center.y),
    };
  }
  const pieceMiddle = piece && piece.height > 0 ? view.projectToView(piece.center).y + canvas.top : null;
  const { y, left, right } = clearScreenSpan(canvas, pieceMiddle ?? canvas.top + canvas.height / 2);
  const inset = Math.min(60, (right - left) * 0.15);
  const edges = piece ? [piece.leftCenter, piece.rightCenter].map((p) => view.projectToView(p).x + canvas.left) : null;
  const { from, to } = acrossPiece(left + inset, right - inset, edges, CUT_REACH, MIN_SPAN);
  const toPattern = (x: number) => view.viewToProject(new paper.Point(x - canvas.left, y - canvas.top));
  return { start: toPattern(from), end: toPattern(to) };
}

/**
 * Which side of the cut a point is on: negative on the side that moves. That's the left of a
 * straight cut as drawn and the inside of an L, or the other side when swapped.
 */
function movingSide(points: paper.Point[]): (pt: paper.Point) => number {
  const side = sideOf(points);
  return alterState.slashSwapped ? (pt) => -side(pt) : side;
}

/** How near the edge a cut's start counts as on it: in pattern units, and at least on screen. */
const PIVOT_REACH = 24;
const PIVOT_REACH_PX = 16;

/**
 * The piece's outline as it was. With several sizes or a seam line, the one the cut starts on (or
 * nearest to): the others are told apart by it. Its lines, where only they go round it.
 */
function pieceOutline(pivot: paper.Point): paper.Path | null {
  const layer = layerNamed(alterState.originalLayerName);
  if (!layer) return null;
  const scope = Engine.paperScope!;
  // A compound shape's own closed lines count, each as an outline (an outline often comes in as one).
  const shapes = closedOutlines(layer)
    .flatMap((i) => (i instanceof scope.CompoundPath ? i.children : [i]))
    .filter((i): i is paper.Path => i instanceof scope.Path && i.closed)
    .sort((a, b) => b.bounds.area - a.bounds.area);
  // Not a dart or a mark drawn closed.
  const whole = shapes.filter((p) => p.bounds.area > shapes[0].bounds.area / 2);
  const away = (p: paper.Path) => p.getNearestPoint(pivot).getDistance(pivot);
  const chosen = chosenLine(layer);
  if (chosen && away(chosen) <= CORNER_REACH) return chosen;
  if (whole.length) return whole.reduce((a, b) => (away(b) < away(a) ? b : a));
  return joinedOutline(layer.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !isHiddenSize(i) }) as paper.Path[])?.outline ?? null;
}

/**
 * The cut's start, put on the edge if it was left just short of it or just past it: by eye it's on
 * the edge there, but run on from there the cut can miss that edge and hinge somewhere else.
 */
function pivotOnEdge(start: paper.Point, next: paper.Point): paper.Point {
  // Only a pivot: an even spread's cut goes right across, and keeps the angle it's given.
  const outline = alterState.spreadType === "pivot" ? pieceOutline(start) : null;
  const on = outline?.getNearestPoint(start);
  const reach = Math.max(PIVOT_REACH, PIVOT_REACH_PX / (Engine.settings?.zoom || 1));
  if (!outline || !on || on.getDistance(start) > reach) return start.clone();
  // Where the cut itself crosses the edge close by, that's where it meets it.
  return edgesOfCut([start, next], [outline], true).near.getDistance(start) > reach ? on : start.clone();
}

/**
 * Which part of the piece the cut moves (negative): the one on the moving side as the outline
 * leaves where the cut starts. Null if the cut doesn't cross the outline twice.
 */
function movingPart(outline: paper.Path, points: paper.Point[]): ((pt: paper.Point) => number) | null {
  const { near, far } = edgesOfCut(points, [outline], true);
  // Not one the cut misses, such as a pocket: it can't tell the parts of the piece apart.
  const onOutline = (pt: paper.Point) => outline.getNearestPoint(pt).getDistance(pt) < 1;
  if (near.getDistance(far) < 1 || !onOutline(near) || !onOutline(far)) return null;
  const via = points.slice(1, -1).reverse();
  // A step off the cut's longest leg, to its moving side, tells which way round the outline that
  // part is. (Not where the cut starts: an edge that dips across it there would mislead.)
  const run = [near, ...points.slice(1, -1), far];
  const legs = run.slice(1).map((to, i) => ({ from: run[i], to }));
  const leg = legs.reduce((a, b) => (b.from.getDistance(b.to) > a.from.getDistance(a.to) ? b : a));
  const middle = leg.from.add(leg.to).divide(2);
  const across = leg.to.subtract(leg.from).rotate(90, new paper.Point(0, 0)).normalize(1);
  const side = movingSide(points);
  const probe = side(middle.add(across)) < 0 ? middle.add(across) : middle.subtract(across);
  const forward = partOfPiece(outline, near, far, via, true)(probe);
  const moving = partOfPiece(outline, near, far, via, forward);
  return (pt) => (moving(pt) ? -1 : 1);
}

/** The part beyond the relief cut: between it, the main cut's far end and the edge between them. */
function partBeyondRelief(outline: paper.Path, points: paper.Point[]): ((pt: paper.Point) => boolean) | null {
  const { reliefStart, reliefEnd } = alterState;
  const { near, far } = edgesOfCut(points, [outline]);
  if (!reliefStart || !reliefEnd || far.getDistance(reliefStart) < 1) return null;
  const offset = (pt: paper.Point) => outline.getNearestLocation(pt).offset;
  const from = offset(reliefStart);
  const along = (pt: paper.Point) => (offset(pt) - from + outline.length) % outline.length;
  // Round the way that doesn't pass where the main cut starts.
  return partOfPiece(outline, reliefStart, far, [reliefEnd], along(far) < along(near));
}

/** The points the cut runs through: its start (the pivot end), where it bends, and its end. */
export function cutPoints(): paper.Point[] {
  const { slashStart, slashEnd, slashCorners } = alterState;
  return slashStart && slashEnd ? [slashStart, ...slashCorners, slashEnd] : [];
}

/** Which part the cut moves now (negative), as performSlash found it: the turn goes by it too. */
let movingNow: ((pt: paper.Point) => number) | null = null;
/** The two points each line opened into at the cut. */
let openedAt: [paper.Segment, paper.Segment][] = [];
/** An overlap has been taken out of the lines, so they have to be cut again before they're moved differently. */
let isClosed = false;

/** Makes the cut from `p1` to `p2`, bending at `corners` (as it bends now, unless given). */
export function performSlash(p1: paper.Point, p2: paper.Point, corners: paper.Point[] = alterState.slashCorners) {
  if (!Engine.paperScope || !Engine.paperScope.project) return;
  const scope = Engine.paperScope;
  movingNow = null;
  openedAt = [];
  isClosed = false;

  alterState.slashStart = pivotOnEdge(p1, corners[0] ?? p2);
  alterState.slashEnd = p2.clone();
  alterState.slashCorners = corners.map((c) => c.clone());

  const points = cutPoints();
  // Every leg needs some length.
  if (points.some((pt, i) => i > 0 && pt.subtract(points[i - 1]).length < 1e-4)) return;
  const straight = points.length === 2;
  // Several cuts are worked out from the piece as it was each time, with nothing to set up.
  if (alterState.slashSeveral && straight) {
    applySpread();
    return;
  }
  // A relief cut ends on the main cut, wherever that's moved to.
  if (alterState.reliefEnd) alterState.reliefEnd = extendedCut(points).getNearestPoint(alterState.reliefEnd);

  // The cut run on past the piece, for splitting and testing.
  const extendedSlash = extendedCut(points);

  // Reset any previous transformation accumulator state
  alterState.currentSpreadAngle = 0;
  alterState.currentSpreadTranslation = null;
  alterState.movedNodes = [];
  alterState.reliefNodes = [];
  alterState.splitSideA = [];
  alterState.splitSideB = [];

  // Always recreate the preview layer cleanly from the original layer
  const { alteredLayer } = resetAlteredLayer();

  const layer = alteredLayer || Engine.paperScope.project.activeLayer;

  // Flatten any shapes and collect all paths in preview layer
  const pathsToProcess: paper.Path[] = [];
  const rawItems = layer.getItems({
    match: (i: paper.Item) =>
      !i.data?.isHelper &&
      i.name !== "fabricBoundary" &&
      // A size turned off in the Layers tab is left as it was.
      !isHiddenSize(i) &&
      // A compound shape's lines come out of it below: not to be taken (and moved) twice.
      i.parent?.className !== "CompoundPath" &&
      i.className !== "Layer" &&
      (i.className === "Path" || i.className === "Shape" || i.className === "CompoundPath")
  });

  for (const item of rawItems) {
    if (item.className === "Shape") {
      const converted = (item as paper.Shape).toPath(false);
      item.remove();
      layer.addChild(converted);
      pathsToProcess.push(converted);
    } else if (item.className === "CompoundPath") {
      const children = [...(item as paper.CompoundPath).children];
      item.remove();
      for (const ch of children) {
        if (ch.className === "Path") {
          layer.addChild(ch);
          // It was drawn with the compound shape's look (only once out of it does it keep one), and belongs where it did.
          ch.style = item.style;
          ch.data = { ...item.data, ...ch.data };
          pathsToProcess.push(ch as paper.Path);
        }
      }
    } else if (item.className === "Path") {
      pathsToProcess.push(item as paper.Path);
    }
  }

  pathsToProcess.forEach(dropHiddenFill);

  // Which part of the piece moves (negative). Found from its outline, before anything on it moves.
  const outline = alterState.slashMethod === "move_nodes" ? pieceOutline(points[0]) : null;
  const getSide = (outline && movingPart(outline, points)) || movingSide(points);
  movingNow = getSide;

  const sideA: paper.Item[] = [];
  const sideB: paper.Item[] = [];
  const movedNodes: AlterNodeBackup[] = [];

  // A printed line along the cut (a lengthen or shorten line) is kept on both edges of the gap:
  // the line stays, and a copy goes with the far side.
  // Only a line of some length that's right on it: not a notch or a mark that happens to be near.
  const reach = Math.min(6, Math.max(1.5, 4 / (Engine.settings?.zoom || 1)));
  const lieOnCut = (path: paper.Path) =>
    straight && !path.closed && path.segments.length >= 2 && path.length >= 48 && !isGrainPart(path) &&
    path.segments.every((seg) => distanceToCut(points, seg.point) <= reach);

  /**
   * Where a cut (the main one, or a relief cut) crosses a line, two points: one stays, and the one
   * on the side that moves (where `side` is negative) moves with it, so the edge opens at the cut
   * instead of slanting from the corners either side of it. Only where `where` says, if given.
   */
  const openAtCut = (
    path: paper.Path,
    cutPath: paper.Path = extendedSlash,
    side: (pt: paper.Point) => number = getSide,
    where?: (pt: paper.Point) => boolean,
  ): { stay: Set<paper.Segment>; move: Set<paper.Segment> } => {
    const stay = new Set<paper.Segment>();
    const move = new Set<paper.Segment>();
    const offsets = path.getIntersections(cutPath).filter((loc) => !where || where(loc.point)).map((loc) => loc.offset).sort((x, y) => y - x);
    for (const offset of offsets) {
      const len = path.length;
      const near = (d: number) => path.getPointAt(path.closed ? (offset + d + len) % len : Math.min(len, Math.max(0, offset + d)));
      // Not at an open line's own end, and only where it crosses (not where it just touches).
      if (!path.closed && (offset < 0.5 || offset > len - 0.5)) continue;
      const beforeOnB = side(near(-0.5)) < 0;
      if (beforeOnB === side(near(0.5)) < 0) continue;
      const at = path.getPointAt(offset);
      const seg = path.divideAt(offset) ?? path.segments.find((sg) => sg.point.getDistance(at) < 1e-6);
      if (!seg) continue;
      // `seg` ends what comes before the crossing, `twin` starts what comes after it.
      const twin = new scope.Segment(seg.point.clone(), new scope.Point(0, 0), seg.handleOut.clone());
      seg.handleOut = new scope.Point(0, 0);
      path.insert(seg.index + 1, twin);
      (beforeOnB ? move : stay).add(seg);
      (beforeOnB ? stay : move).add(twin);
      if (cutPath === extendedSlash) openedAt.push([seg, twin]);
    }
    return { stay, move };
  };

  // A relief cut, on either side of the main cut: the part beyond it (away from the main cut's
  // hinge, where `reliefSide` is negative) turns about its own hinge. Only when moving nodes.
  const { reliefStart, reliefEnd } = alterState;
  const relief = alterState.slashMethod === "move_nodes" && reliefStart && reliefEnd && reliefStart.getDistance(reliefEnd) > 1e-3
    ? { path: extendedCut([reliefStart, reliefEnd]), side: sideOf([reliefStart, reliefEnd]) }
    : null;
  let reliefSide: (pt: paper.Point) => number = () => 1;
  if (relief) {
    alterState.reliefOnMoving = getSide(reliefStart!.add(reliefEnd!).divide(2)) < 0;
    // The main cut's end is beyond it, its start (the hinge) isn't.
    const flip = relief.side(points[points.length - 1]) < 0 ? 1 : -1;
    reliefSide = (pt) => flip * relief.side(pt);
    const beyond = outline && partBeyondRelief(outline, points);
    if (beyond) reliefSide = (pt) => (beyond(pt) ? -1 : 1);
  }
  const reliefNodes: AlterNodeBackup[] = [];
  const onReliefSide = (pt: paper.Point) => (getSide(pt) < 0) === alterState.reliefOnMoving;
  const backup = (seg: paper.Segment): AlterNodeBackup => ({ segment: seg, point: seg.point.clone(), handleIn: seg.handleIn.clone(), handleOut: seg.handleOut.clone() });

  if (alterState.slashMethod === "move_nodes") {
    // In move_nodes mode, keep pieces intact and collect all segments on Side B (< 0)
    for (const p of pathsToProcess) {
      if (lieOnCut(p)) {
        const copy = p.clone();
        for (const seg of copy.segments) {
          movedNodes.push({ segment: seg, point: seg.point.clone(), handleIn: seg.handleIn.clone(), handleOut: seg.handleOut.clone() });
        }
        sideA.push(p);
        sideB.push(copy);
        continue;
      }
      // A grainline is moved whole with the side it's on, not bent.
      const none = { stay: new Set<paper.Segment>(), move: new Set<paper.Segment>() };
      const crossing = isGrainPart(p) ? none : openAtCut(p);
      const reliefCrossing = relief && !isGrainPart(p) ? openAtCut(p, relief.path, reliefSide, onReliefSide) : none;
      let hasSideBNode = false;
      for (const seg of p.segments) {
        const moving = crossing.move.has(seg) || (!crossing.stay.has(seg) && getSide(seg.point) < 0);
        const beyondRelief = !!relief && moving === alterState.reliefOnMoving &&
          (reliefCrossing.move.has(seg) || (!reliefCrossing.stay.has(seg) && reliefSide(seg.point) < 0));
        if (moving) hasSideBNode = true;
        if (beyondRelief) reliefNodes.push(backup(seg));
        else if (moving) movedNodes.push(backup(seg));
      }
      if (hasSideBNode) {
        sideB.push(p);
      } else {
        sideA.push(p);
      }
    }
  } else {
    // Cut mode: physically split paths at slash line
    const processPath = (path: paper.Path) => {
      if (lieOnCut(path)) {
        sideA.push(path);
        sideB.push(path.clone());
        return;
      }
      let intersections = path.getIntersections(extendedSlash);

      if (intersections.length === 0) {
        if (getSide(path.bounds.center) >= 0) sideA.push(path);
        else sideB.push(path);
        return;
      }

      if (path.closed) {
        path.splitAt(intersections[0].offset);
        intersections = path.getIntersections(extendedSlash);
      }

      for (const piece of splitPathAtCrossings(path, intersections)) {
        // Along the piece, not its box's middle: with a bent cut, that can be round the corner.
        if (getSide((!straight && piece.getPointAt(piece.length / 2)) || piece.bounds.center) >= 0) sideA.push(piece);
        else sideB.push(piece);
      }
    };

    for (const p of pathsToProcess) {
      processPath(p);
    }
  }

  alterState.splitSideA = sideA;
  alterState.splitSideB = sideB;
  alterState.movedNodes = movedNodes;
  alterState.reliefNodes = reliefNodes;

  applySpread();
}

export function applySpread(
  amount: number = alterState.spreadAmount,
  unit: SpreadUnit = alterState.spreadUnit,
  direction: SpreadDirection = alterState.spreadDirection,
  type: SpreadType = alterState.spreadType,
  method: SlashMethod = alterState.slashMethod
) {
  if (!alterState.slashStart || !alterState.slashEnd) return;

  alterState.spreadAmount = amount;
  alterState.spreadUnit = unit;
  alterState.spreadDirection = direction;
  alterState.spreadType = type;
  alterState.slashMethod = method;

  const points = cutPoints();
  const amountPx = unit === "cm" ? (amount / 2.54) * 96 : amount * 96;
  if (alterState.slashSeveral && points.length === 2) {
    spreadSeveral([points[0], points[1]], amountPx);
    return;
  }
  if (isClosed) {
    performSlash(points[0], points[points.length - 1]);
    return;
  }
  // The piece turns about the seam line where the cut starts, not its cut edge.
  const edges = cutEdges(points);
  const hinge = hingeFor(points, edges);
  moveSideB(points[0], evenMove(points, amountPx, direction), amountPx, direction, type, edges, hinge, spreadTurn(points, edges.far, hinge, movingNow ?? undefined));
  if (direction === "remove" && amountPx > 0) closeOverlaps(points);
  drawSpreadHelpers(edges, hinge);
}

/** Takes the overlap at the cut out of each line that crosses it, and trues it there. */
function closeOverlaps(points: paper.Point[]) {
  if (alterState.slashMethod !== "move_nodes") return;
  const { currentSpreadTranslation: by, currentSpreadAngle: angle, currentSpreadPivot: pivot } = alterState;
  const move = (pt: paper.Point) => (alterState.spreadType === "pivot" ? (pivot ? pt.rotate(angle, pivot) : pt) : by ? pt.add(by) : pt);
  // The far end of the cut, where the overlap is, goes with the part beyond a relief cut.
  const beyond = alterState.reliefNodes.length > 0 ? reliefMove() : null;
  const onMoving = alterState.reliefOnMoving;
  const middle = middleOfOverlap(points, beyond && onMoving ? beyond : move, beyond && !onMoving ? beyond : (pt) => pt);
  for (const [end, start] of openedAt) closeOverlap(end, start, middle, true);
  isClosed = openedAt.length > 0;
}

/** Square to a straight cut, into the side that moves. */
function outFrom(points: paper.Point[]): paper.Point {
  const along = points[1].subtract(points[0]);
  return new paper.Point(along.y, -along.x).normalize(alterState.slashSwapped ? -1 : 1);
}

/** How far it is from the cut to the far edge of the side that moves. */
function reachPastCut(points: paper.Point[]): number {
  const out = outFrom(points);
  const pts = originalOutlines().flatMap((o) => o.segments.map((s) => s.point));
  const layer = layerNamed(alterState.originalLayerName);
  const box = layer && !pts.length ? Engine.getLayerContentBounds(layer) : null;
  if (box) pts.push(box.topLeft, box.topRight, box.bottomLeft, box.bottomRight);
  return Math.max(0, ...pts.map((p) => p.subtract(points[0]).dot(out)));
}

/**
 * Repeats the cut, or goes back to one. New ones are spaced evenly over the side that moves (to the
 * nearest quarter inch). Only a straight cut with no relief cut can be repeated.
 */
export function setSeveralCuts(on: boolean) {
  const start = alterState.slashStart;
  if (!start || !alterState.slashEnd) return;
  if (on) {
    setCutShape("straight");
    alterState.reliefStart = null;
    alterState.reliefEnd = null;
  }
  const cuts = 3;
  const quarter = 24;
  alterState.slashSeveral = on ? { cuts, apart: Math.max(2, Math.round(reachPastCut(cutPoints()) / cuts / quarter)) * quarter } : null;
  performSlash(start, alterState.slashEnd, alterState.slashCorners);
}

/** Cuts the piece as it was at each of several cuts and moves the parts, sharing the amount. */
function spreadSeveral(points: [paper.Point, paper.Point], amountPx: number) {
  const { origLayer, alteredLayer } = resetAlteredLayer();
  const several = alterState.slashSeveral;
  if (!origLayer || !alteredLayer || !several) return;
  const remove = alterState.spreadDirection === "remove";
  const pivot = alterState.spreadType === "pivot";
  const plan = planSeveral(points, several, outFrom(points), outlineOf(origLayer), cutEdges, hingeFor, (cut, far, hinge, sharedBy) => {
    const share = amountPx / sharedBy;
    if (!pivot) return new paper.Matrix().translate(evenMove(cut, share, alterState.spreadDirection));
    const arm = far.getDistance(hinge);
    if (arm < 1) return new paper.Matrix();
    const turn = (share / arm) * (180 / Math.PI) * spreadTurn(cut, far, hinge);
    return new paper.Matrix().rotate(remove ? turn : -turn, hinge);
  });
  plan.overlaps = plan.trues = remove;
  if (amountPx > 0) moveParts(alteredLayer, plan);
  drawSeveralHelpers(points, plan.each, pivot, remove);
}

/** The first cut with its handles, the others dashed, and the gap (or overlap) at each. */
function drawSeveralHelpers(points: paper.Point[], each: ReturnType<typeof planSeveral>["each"], pivot: boolean, remove: boolean) {
  const scope = Engine.paperScope!;
  drawSlashHelpers(points, true);
  const group = getHelperGroup();
  const opened = alterState.spreadAmount > 0;
  for (const { near, far, hinge, before, after } of each) {
    const at = (pt: paper.Point) => before.transform(pt);
    if (opened) {
      const from = pivot ? hinge : near;
      addSpreadWedge(group, [at(from), at(far), after.transform(far), after.transform(from)], remove, false);
    } else {
      const line = new scope.Path.Line({ from: near, to: far, strokeColor: GUIDE_BLUE, strokeWidth: 1.5, strokeScaling: false, dashArray: [4, 4] });
      line.data = { isHelper: true };
      group.addChild(line);
    }
    if (pivot) addHingeMarker(group, at(hinge), at(near), at(far));
  }
  for (const item of [...group.children]) {
    if (item.data?.isSlashHandle || item instanceof paper.PointText) item.bringToFront();
  }
  group.bringToFront();
}

/**
 * How far an even spread moves the far side. It goes along the grainline when asked to (so a
 * level cut lengthens the piece along its grain, and a slanted one still does), and otherwise
 * straight out from the cut. A cut that runs close to the grain has no way to spread along it.
 */
function parallelMove(normal: paper.Point, amountPx: number, direction: SpreadDirection): paper.Point {
  const sign = direction === "add" ? 1 : -1;
  const grain = spreadGrain();
  if (grain !== null) {
    let along = new paper.Point({ angle: grain, length: 1 });
    if (along.dot(normal) < 0) along = along.multiply(-1);
    if (along.dot(normal) > 0.2) return along.multiply(sign * amountPx);
  }
  return normal.multiply(sign * amountPx);
}

/**
 * Which way a pivot turns to spread: the far end of the cut swings out into the part that moves
 * (where `side` is negative), away from the part that stays. 1 for the way a straight cut turns; -1
 * the other way, as for an L whose corner part is on the other side of its hinge. `side` is the one
 * that picked what moves, so the two can't disagree.
 */
function spreadTurn(points: paper.Point[], far: paper.Point, hinge: paper.Point, side = movingSide(points)): 1 | -1 {
  // A little back along the last leg from the far edge, so it's on the piece whichever way it swings.
  const leg = points[points.length - 2].subtract(far);
  const at = leg.length > 1e-6 ? far.add(leg.normalize(Math.min(leg.length / 10, 24))) : far;
  return side(at.rotate(-1, hinge)) < 0 ? 1 : -1;
}

/**
 * How far an even spread moves the side that moves. Out from a straight cut (or along the
 * grainline). A bent cut's corner part slides back along its first leg, away from its last leg:
 * the first leg slides along itself and the last one opens.
 */
function evenMove(points: paper.Point[], amountPx: number, direction: SpreadDirection): paper.Point {
  // The other side moves the other way.
  const swap = alterState.slashSwapped ? -1 : 1;
  if (points.length === 2) {
    const vLine = points[1].subtract(points[0]);
    // Out into the side that moves (where movingSide is negative).
    return parallelMove(new paper.Point(vLine.y, -vLine.x).normalize(swap), amountPx, direction);
  }
  return points[0].subtract(points[1]).normalize(swap * (direction === "add" ? 1 : -1) * amountPx);
}

/** Where a relief cut hinges: on the seam line, in from where it starts on the edge. */
function reliefHinge(): paper.Point | null {
  const { reliefStart, reliefEnd } = alterState;
  if (!reliefStart || !reliefEnd) return null;
  return insetHinge(cutEdges([reliefStart, reliefEnd]).near, reliefEnd);
}

/**
 * Moves the part beyond the relief cut. It goes with the side of the main cut it's on, then turns
 * about the relief cut's hinge by as much as the main cut turned the other side, so the seam it's
 * on keeps running the way the other side's does (the shoulder seam lines up again across the cut).
 * An even spread turns nothing, so it just goes with its side.
 */
function moveRelief(type: SpreadType) {
  const nodes = alterState.reliefNodes;
  for (const b of nodes) {
    b.segment.point = b.point.clone();
    b.segment.handleIn = b.handleIn.clone();
    b.segment.handleOut = b.handleOut.clone();
  }
  const move = reliefMove();
  if (!nodes.length || !move) return;
  // Its handles only turn by what's left over after the two turns.
  const net = type === "pivot" && !alterState.reliefOnMoving ? alterState.currentSpreadAngle : 0;
  for (const b of nodes) {
    const seg = b.segment;
    seg.point = move(seg.point);
    if (!seg.handleIn.isZero()) seg.handleIn = seg.handleIn.rotate(net);
    if (!seg.handleOut.isZero()) seg.handleOut = seg.handleOut.rotate(net);
  }
}

/** Where the relief cut's movement takes a point of the part beyond it, or null if it has none. */
function reliefMove(): ((pt: paper.Point) => paper.Point) | null {
  const hinge = reliefHinge();
  if (!hinge || alterState.slashMethod !== "move_nodes") return null;
  const onMoving = alterState.reliefOnMoving;
  if (alterState.spreadType !== "pivot") {
    const move = alterState.currentSpreadTranslation;
    return onMoving && move ? (pt) => pt.add(move) : null;
  }
  const angle = alterState.currentSpreadAngle;
  const mainHinge = alterState.currentSpreadPivot;
  if (!angle || !mainHinge) return null;
  // Its own side's turn, then the other side's turn less that, about where its hinge went.
  const withSide = (pt: paper.Point) => (onMoving ? pt.rotate(angle, mainHinge) : pt);
  const about = withSide(hinge);
  const turn = onMoving ? -angle : angle;
  return (pt) => withSide(pt).rotate(turn, about);
}

/** Moves the far side of the cut: turned about the hinge, or by `translation` for an even spread. */
function moveSideB(
  p1: paper.Point,
  translation: paper.Point,
  amountPx: number,
  direction: SpreadDirection,
  type: SpreadType,
  edges: { near: paper.Point; far: paper.Point },
  hinge: paper.Point,
  turn: 1 | -1,
) {
  if (alterState.slashMethod === "move_nodes") {
    // 1. Restore baseline node positions & handles
    for (const backup of alterState.movedNodes) {
      backup.segment.point = backup.point.clone();
      backup.segment.handleIn = backup.handleIn.clone();
      backup.segment.handleOut = backup.handleOut.clone();
    }

    // 2. Transform nodes
    if (type === "pivot") {
      const armLength = edges.far.getDistance(hinge);
      if (armLength < 1) return;

      const angleRad = (direction === "add" ? amountPx : -amountPx) / armLength;
      const angleDeg = (-angleRad * 180 * turn) / Math.PI;

      alterState.currentSpreadAngle = angleDeg;
      alterState.currentSpreadPivot = hinge.clone();
      for (const backup of alterState.movedNodes) {
        const seg = backup.segment;
        seg.point = seg.point.rotate(angleDeg, hinge);
        if (!seg.handleIn.isZero()) seg.handleIn = seg.handleIn.rotate(angleDeg);
        if (!seg.handleOut.isZero()) seg.handleOut = seg.handleOut.rotate(angleDeg);
      }
    } else {
      // Parallel
      alterState.currentSpreadTranslation = translation;
      for (const backup of alterState.movedNodes) {
        backup.segment.point = backup.segment.point.add(translation);
      }
    }
    moveRelief(type);
  } else {
    // Cut mode
    if (alterState.splitSideB.length === 0) return;

    // 1. Revert previous spread
    if (alterState.currentSpreadAngle !== 0) {
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.rotate(-alterState.currentSpreadAngle, alterState.currentSpreadPivot ?? p1);
        }
      }
      alterState.currentSpreadAngle = 0;
    }
    if (alterState.currentSpreadTranslation) {
      const inv = alterState.currentSpreadTranslation.multiply(-1);
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.translate(inv);
        }
      }
      alterState.currentSpreadTranslation = null;
    }

    // 2. Apply new spread
    if (type === "pivot") {
      const armLength = edges.far.getDistance(hinge);
      if (armLength < 1) return;

      const angleRad = (direction === "add" ? amountPx : -amountPx) / armLength;
      const angleDeg = (-angleRad * 180 * turn) / Math.PI;

      alterState.currentSpreadAngle = angleDeg;
      alterState.currentSpreadPivot = hinge.clone();
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.rotate(angleDeg, hinge);
        }
      }
    } else {
      // Parallel spread
      alterState.currentSpreadTranslation = translation;
      for (const item of alterState.splitSideB) {
        if (item && item.project) {
          item.translate(translation);
        }
      }
    }
  }
}

function layerNamed(name: string | null): paper.Layer | null {
  return (name && Engine.paperScope?.project.layers.find((l) => l.name === name)) || null;
}

const toXY = (p: paper.Point | null) => (p ? { x: p.x, y: p.y } : null);

/** The slash and spread being made, as it would be saved. */
function slashSettings(): SlashSettings {
  return {
    spreadAmount: alterState.spreadAmount,
    spreadUnit: alterState.spreadUnit,
    spreadDirection: alterState.spreadDirection,
    spreadType: alterState.spreadType,
    slashMethod: alterState.slashMethod,
    slashStart: toXY(alterState.slashStart),
    slashEnd: toXY(alterState.slashEnd),
    ...(alterState.slashCorners.length ? { slashCorners: alterState.slashCorners.map((c) => ({ x: c.x, y: c.y })) } : {}),
    ...(alterState.slashSwapped ? { swapSide: true } : {}),
    ...(alterState.slashSeveral ? { several: { ...alterState.slashSeveral } } : {}),
    ...(alterState.reliefStart && alterState.reliefEnd ? { relief: { start: toXY(alterState.reliefStart)!, end: toXY(alterState.reliefEnd)! } } : {}),
    seamAllowanceStr: alterState.seamAllowanceStr,
    seamAllowanceUnit: alterState.seamAllowanceUnit,
    grainAngle: spreadGrain(),
    lengthen: alterState.lengthen,
  };
}

/** Which name a step goes by: what it was started as, and for a lengthen, which way it went. */
export function slashKind(s: Pick<SlashSettings, "lengthen" | "spreadDirection">): "lengthen" | "shorten" | "slashSpread" {
  if (!s.lengthen) return "slashSpread";
  return s.spreadDirection === "remove" ? "shorten" : "lengthen";
}

/** Starts the cut on a piece: a new one straight across it (square to the grainline for a lengthen), or one as it was saved. */
function startSlash(saved?: SlashSettings, preset?: string) {
  const scope = Engine.paperScope!;
  const working = layerNamed(alterState.alteredLayerName);
  if (!working) return;
  if (!saved) {
    // No setup steps: a cut is placed straight away, not opened yet, with its ends to drag.
    alterState.spreadAmount = 0;
    alterState.spreadDirection = "add";
    alterState.spreadType = preset ? "parallel" : "pivot";
    alterState.lengthen = preset === "lengthen";
    alterState.slashMethod = "move_nodes";
    alterState.reliefStart = null;
    alterState.reliefEnd = null;
    alterState.slashSwapped = false;
    alterState.slashSeveral = null;
    useGrain(working, true);
    const printed = alterState.lengthen ? printedStart() : null;
    const line = printed ? null : defaultSlashLine(Engine.getLayerContentBounds(working));
    if (printed) performSlash(printed.start, printed.end, []);
    // Otherwise a lengthen starts square to the grainline.
    if (line) {
      const square = preset ? levelToGrain(line) : line;
      performSlash(square.start, square.end, []);
    }
    return;
  }
  useGrain(working, saved.grainAngle != null);
  // A grainline set on the piece stays the grainline: the working copy is made from the piece as it was.
  const piece = layerNamed(alterState.stepPieceName);
  const chosen = piece ? confirmedGrainline(piece) : null;
  if (chosen) {
    alterState.grainLine = { a: { x: chosen.a.x, y: chosen.a.y }, b: { x: chosen.b.x, y: chosen.b.y } };
    alterState.grainAngle = saved.grainAngle ?? ((chosen.b.subtract(chosen.a).angle % 180) + 180) % 180;
    alterState.alongGrain = saved.grainAngle != null;
  }
  alterState.spreadAmount = saved.spreadAmount;
  alterState.spreadUnit = saved.spreadUnit;
  alterState.spreadDirection = saved.spreadDirection;
  alterState.spreadType = saved.spreadType;
  alterState.slashMethod = saved.slashMethod;
  alterState.lengthen = !!saved.lengthen;
  if (saved.seamAllowanceStr) useSeamAllowance(saved.seamAllowanceStr, saved.seamAllowanceUnit === "cm" ? "cm" : "in");
  if (saved.slashStart && saved.slashEnd) {
    const corners = (saved.slashCorners ?? []).map((c) => new scope.Point(c.x, c.y));
    alterState.slashSwapped = !!saved.swapSide;
    alterState.slashSeveral = saved.several ? { ...saved.several } : null;
    alterState.reliefStart = saved.relief ? new scope.Point(saved.relief.start.x, saved.relief.start.y) : null;
    alterState.reliefEnd = saved.relief ? new scope.Point(saved.relief.end.x, saved.relief.end.y) : null;
    performSlash(new scope.Point(saved.slashStart.x, saved.slashStart.y), new scope.Point(saved.slashEnd.x, saved.slashEnd.y), corners);
  } else {
    // A step kept without its cut: a new one, to place again.
    const line = defaultSlashLine(Engine.getLayerContentBounds(working));
    if (line) performSlash(line.start, line.end, []);
  }
}

const slashReady = () => alterState.slashStart !== null && alterState.slashEnd !== null && alterState.spreadAmount > 0 && cornersInside();

export const slashSpread: AlterationDef<SlashSettings> = {
  version: 1,
  // A lengthen or shorten has to match on the piece it's sewn to; other cuts are particular to their piece.
  repeats: (s) => !!s.lengthen,
  start: startSlash,
  // Saved before the registry: the same fields, beside the step's type.
  upgrade: (old) => {
    const settings = { ...old };
    delete settings.type;
    delete settings.originalLayerName;
    return settings as unknown as SlashSettings;
  },
  refresh: () => applySpread(),
  // A slash and spread of 0 changes nothing, so it isn't a step.
  isReady: slashReady,
  current: slashSettings,
  finish() {
    const piece = layerNamed(alterState.alteredLayerName);
    return piece && slashReady() ? { pieces: [piece], settings: slashSettings() } : null;
  },
  finished(piece) {
    // The line picked as the grainline while altering is the piece's grainline now.
    const picked = alterState.grainLine;
    const scope = Engine.paperScope;
    if (picked && scope) Engine.setGrainlineAt(piece, new scope.Point(picked.a.x, picked.a.y), new scope.Point(picked.b.x, picked.b.y));
  },
  reset() {
    alterState.lengthen = false;
    alterState.pickingGrain = false;
    alterState.grainLine = null;
  },
  summary: (s) => `${formatFractionOrDecimal(s.spreadAmount, s.spreadUnit, 16)} ${s.spreadUnit}`,
};
