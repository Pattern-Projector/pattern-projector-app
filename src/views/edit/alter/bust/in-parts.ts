/**
 * What the bust styles that are cut into parts and moved (parts.ts) share: the cuts every one starts
 * with, and finding the piece's sizes and its own darts. Each style's own cuts are in its own file.
 */
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import type { BustTemplate } from "../types";
import { freshCopy, isCorner, joinOutline, linesOf } from "../dart-geometry";
import type { Cut } from "../parts";
import { replaceStretch } from "../true-up";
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

/** The cuts from the armhole to the bust point (turning at `hinge`) and from there to the centre front, `reach` past the marks, and where things are on the front. */
export function frontCuts({ apex, armholePoint5, ...base }: BustTemplate, reach: number, hinge = apex) {
  const { waistCenter, waistSide } = base;
  const { cfDown, uSide } = bustFrame({ apex, armholePoint5, ...base });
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
    /** How far round the bust point a place is, from the centre front, through the waist and up the side. */
    round: (pt: paper.Point) => {
      const from = pt.subtract(apex);
      return (Math.atan2(from.dot(cfDown), -from.dot(uSide)) + 2 * Math.PI) % (2 * Math.PI);
    },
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

/** Where the side seam is on a line: its corner at the underarm, and where it crosses the waist. */
export function sideSeamOn(line: paper.Path, base: BustTemplate): { underarm: paper.Point; waist: paper.Point } {
  const underarm = nearest(cornersOf(line), base.armholePoint1) ?? line.getNearestPoint(base.armholePoint1);
  const waistLine = new paper.Path.Line({ from: base.waistCenter, to: base.waistSide.add(base.waistSide.subtract(base.waistCenter)), insert: false });
  const waist = nearest(line.getIntersections(waistLine).map((hit) => hit.point), base.waistSide) ?? line.getNearestPoint(base.waistSide);
  return { underarm, waist };
}

/** How far from the centre front the side is at the waist, on the narrowest size and the widest. */
export function sidesAtWaist(sizes: paper.Path[], base: BustTemplate, reach: number): [number, number] {
  const { waistLine, fromCentre } = frontCuts(base, reach);
  const across = new paper.Path({ segments: waistLine, insert: false });
  const sides = sizes.map((line) => fromCentre(nearest(line.getIntersections(across).map((hit) => hit.point), base.waistSide) ?? base.waistSide));
  return [Math.min(...sides), Math.max(...sides)];
}

/** What a seam shaped by hand curves toward on another size, so it's the same shape there: `ends` are the seam's on that size, and `mainEnds` on the cutting line. */
export function curveByOn(by: paper.Point, ends: paper.Point[], mainEnds: paper.Point[]): paper.Point {
  return ends.reduce((at, end, i) => at.add(end.subtract(mainEnds[i]).multiply(0.5)), by);
}

/** Draws the seam from `from` to `to` as one curve toward `by`. */
export function curveSeam(line: paper.Path, from: paper.Point, to: paper.Point, by: paper.Point) {
  const none = new paper.Point(0, 0);
  const curve = new paper.Path({
    segments: [new paper.Segment(from, none, by.subtract(from).multiply(2 / 3)), new paper.Segment(to, by.subtract(to).multiply(2 / 3), none)],
    insert: false,
  });
  replaceStretch(line, from, line.getNearestPoint(from.add(to).multiply(0.5)), to, curve);
}

/** How near the outline (on screen) a template point has to be to snap onto it. */
const SNAP_REACH_PX = 40;

/**
 * Whether a template point has been put on the outline (is near it). The template starts away
 * from the piece, as big as the screen, and the piece isn't changed for points that aren't on it.
 */
export function isOnOutline(outline: paper.Path, pt: paper.Point): boolean {
  const near = outline.getNearestPoint(pt);
  return !!near && near.getDistance(pt) <= SNAP_REACH_PX / (Engine.settings?.zoom || 1);
}

/** How near a line has to be to the marked dart to count as the pattern's own dart. */
const DART_MATCH_REACH = 30;

/**
 * Whether a loose line is the pattern's own dart (or a piece of it): it lies along the dart's
 * legs, running on a little past where they end, since the waist cut can leave the legs' ends
 * as stubs below it.
 */
function liesAlongDart(path: paper.Path, apexPt: paper.Point, legs: paper.Point[]): boolean {
  if (path.segments.length < 2) return false;
  const nearLeg = (pt: paper.Point) =>
    legs.some((leg) => {
      const dir = leg.subtract(apexPt);
      const len = dir.length;
      if (len < 1e-3) return false;
      const along = pt.subtract(apexPt).dot(dir) / len;
      if (along < -DART_MATCH_REACH || along > len * 1.5) return false;
      return Math.abs(pt.subtract(apexPt).cross(dir) / len) <= DART_MATCH_REACH;
    });
  return path.segments.every((s) => nearLeg(s.point)) && nearLeg(path.getPointAt(path.length / 2));
}

/**
 * Whether the waist dart is part of the outline (a notch in a piece that ends at the waist), so
 * the outline already shows it and no loose legs are drawn.
 */
export function outlineHasWaistDart(outline: paper.Path, dartPoint: paper.Point): boolean {
  return outline.segments.some((s) => s.point.getDistance(dartPoint) <= DART_MATCH_REACH);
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
