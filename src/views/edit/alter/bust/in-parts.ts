/**
 * What the bust styles that are cut into parts and moved (parts.ts) share: the cuts every one starts
 * with, and finding the piece's sizes and its own darts. Each style's own cuts are in its own file.
 */
import type { BustTemplate } from "../types";
import { freshCopy, isCorner, joinOutline, linesOf } from "../dart-geometry";
import type { Cut } from "../parts";
import { liesAlongDart } from "./cut";
import { bustFrame } from "./variants";

/** How near a corner of the outline a dart mark goes to that corner: the piece's own dart has one at each leg. */
export const LEG_REACH = 30;
/** The same for another size, where the mark is only worked out. */
export const SIZE_REACH = 48;
/** A line at least this much of the cutting line's size each way is another size, or its stitching line. */
const LIKE_OUTLINE = 0.55;

/** Whether the template's on the piece, which is put back as it was, to be worked out again. */
export function putBackPiece(base: BustTemplate): boolean {
  const { alteredLayer } = freshCopy();
  const outline = alteredLayer && joinOutline(alteredLayer);
  return !!outline && outline.bounds.contains(base.apex);
}

/** How far to one side of the line from `from` to `to` a point is. */
export const across = (from: paper.Point, to: paper.Point, pt: paper.Point) => to.subtract(from).normalize().cross(pt.subtract(from));

/** The cuts from the armhole to the bust point and from there to the centre front, `reach` past the marks, and where things are on the front. */
export function frontCuts({ apex, armholePoint5, ...base }: BustTemplate, hinge: paper.Point, reach: number) {
  const { waistCenter, waistSide } = base;
  const { uSide } = bustFrame({ apex, armholePoint5, ...base });
  const past = (to: paper.Point) => to.add(to.subtract(apex).normalize(reach));
  const waistWay = Math.sign(across(waistCenter, waistSide, apex));
  const alongWaist = waistSide.subtract(waistCenter).normalize(reach);
  return {
    armhole: [past(armholePoint5), hinge, apex] as Cut,
    centre: [apex, apex.subtract(uSide.multiply(reach))] as Cut,
    waistLine: [waistCenter.subtract(alongWaist), waistSide.add(alongWaist)] as Cut,
    /** A cut's far end, past the edge of the piece. */
    past,
    aboveWaist: (pt: paper.Point) => waistWay * across(waistCenter, waistSide, pt),
    fromCentre: (pt: paper.Point) => pt.subtract(waistCenter).dot(uSide),
  };
}

export const nearest = (points: paper.Point[], to: paper.Point): paper.Point | undefined =>
  points.reduce<paper.Point | undefined>((best, p) => (best && best.getDistance(to) <= p.getDistance(to) ? best : p), undefined);

export const cornersOf = (line: paper.Path) => line.segments.filter((seg) => isCorner(line, seg)).map((seg) => seg.point.clone());

/** Where a dart's leg ends on a line, given about where it is: the corner there if there's one within `reach`, or the nearest place. */
export function legOn(line: paper.Path, corners: paper.Point[], at: paper.Point, reach: number): paper.Point {
  const corner = nearest(corners, at);
  return corner && corner.getDistance(at) < reach ? corner : line.getNearestPoint(at);
}

/** The lines round the piece like its cutting line: other sizes, and its stitching line. */
export function linesLikeIt(layer: paper.Layer, outline: paper.Path): paper.Path[] {
  const { width, height } = outline.bounds;
  return linesOf(layer).filter((l) => l !== outline && l.bounds.width >= width * LIKE_OUTLINE && l.bounds.height >= height * LIKE_OUTLINE);
}

/** How near a leg a dash of it is, and how far off its direction, in degrees: nearer than a whole leg has to be, so a button mark beside it isn't taken for one. */
const DASH_REACH = 10;
const DASH_TURN = 15;

/** Whether a short line could be a dash of one of a dart's legs. */
function isDashOf(line: paper.Path, tip: paper.Point, leg: paper.Point): boolean {
  const way = line.lastSegment.point.subtract(line.firstSegment.point);
  const turned = Math.abs(way.getDirectedAngle(leg.subtract(tip)));
  return Math.min(turned, 180 - turned) < DASH_TURN && line.segments.every((seg) => Math.abs(across(tip, leg, seg.point)) < DASH_REACH);
}

/** Takes the lines of the piece's own dart off it: the new one's drawn in its place. */
export function removeOwnDart(layer: paper.Layer, outline: paper.Path, tip: paper.Point, legs: paper.Point[]) {
  for (const line of linesOf(layer)) {
    if (line === outline || line.closed || !liesAlongDart(line, tip, legs)) continue;
    if (legs.some((leg) => line.length > leg.getDistance(tip) / 2 || isDashOf(line, tip, leg))) line.remove();
  }
}
