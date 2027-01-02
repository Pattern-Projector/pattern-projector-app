/**
 * The pattern's own waist dart, which the template's marks go on until one of them is placed by hand. Left
 * where the template has them, its dart would be cut into the piece as well as what the adjustment adds.
 */
import paper from "paper";
import { alterState } from "../state";
import type { BustTemplate } from "../types";
import { dartsOn, type FoundDart, layerNamed, linesOf, outlineOf, toPoint } from "../dart-geometry";
import { cornersOf, frontCuts } from "./in-parts";
import { placedMarks } from "./placed-marks";

/** The waist dart's own marks: its centre goes with them. */
const MARKS = ["waistDartPoint", "waistDartLeft", "waistDartRight"] as const;

/** How near the waist's marks a dart's legs have to end to be a waist dart: an inch and a half. */
const WAIST_REACH = 144;
/** How near the cutting line its legs end, if it's that size's. */
const ON_OUTLINE = 12;
/** Half as wide as a dart is where there's none yet: enough for the waist to open there. */
const NO_WIDTH = 0.25;
/** How near a leg's mark something drawn has to be to be its end: a quarter of an inch. */
const DRAWN_REACH = 24;

/** The waist dart on the piece (put back as it was) under the bust point: on the cutting line, if there's one there. */
function waistDartOn(base: BustTemplate): FoundDart | null {
  const layer = layerNamed(alterState.alteredLayerName);
  const outline = layer && outlineOf(layer);
  if (!layer || !outline) return null;
  const { aboveWaist, fromCentre } = frontCuts(base, 1);
  const bust = aboveWaist(base.apex);
  const isWaistDart = ({ point, legs }: FoundDart) => {
    const tip = aboveWaist(toPoint(point));
    return tip > WAIST_REACH / 2 && tip < bust + WAIST_REACH / 2 && legs.map(toPoint).every((leg) =>
      Math.abs(aboveWaist(leg)) < WAIST_REACH && fromCentre(leg) > 0 && fromCentre(leg) < fromCentre(base.waistSide));
  };
  const darts = dartsOn(layer).filter(isWaistDart);
  const onOutline = darts.filter(({ legs }) => legs.map(toPoint).every((leg) => outline.getNearestPoint(leg).getDistance(leg) < ON_OUTLINE));
  const away = ({ point }: FoundDart) => toPoint(point).getDistance(base.apex);
  return (onOutline.length > 0 ? onOutline : darts).sort((a, b) => away(a) - away(b))[0] ?? null;
}

const withMarks = (base: BustTemplate, tip: paper.Point, legs: [paper.Point, paper.Point]): BustTemplate => {
  const { fromCentre } = frontCuts(base, 1);
  const marks = base.extraPoints!;
  // The template's left and right stay the way round they are.
  const way = Math.sign(fromCentre(marks.waistDartRight) - fromCentre(marks.waistDartLeft)) || 1;
  const [left, right] = [...legs].sort((a, b) => way * (fromCentre(a) - fromCentre(b)));
  return { ...base, extraPoints: { ...marks, waistDartPoint: tip, waistDartLeft: left, waistDartRight: right, waistDartCentre: left.add(right).divide(2) } };
};

/** Whether the waist dart's marks are for one of no width. */
export const hasNoWidth = (marks: BustTemplate["extraPoints"]) =>
  !!marks?.waistDartLeft && !!marks.waistDartRight && marks.waistDartLeft.getDistance(marks.waistDartRight) < NO_WIDTH * 3;

/** The marks with the waist dart's on the pattern's own, if it has one and none of them has been placed. */
export function onOwnDart(base: BustTemplate): BustTemplate {
  if (!base.extraPoints?.waistDartLeft || MARKS.some((name) => placedMarks.has(name))) return base;
  const dart = waistDartOn(base);
  return dart ? withMarks(base, toPoint(dart.point), [toPoint(dart.legs[0]), toPoint(dart.legs[1])]) : base;
}

/** Whether both of the waist dart's legs have been placed by hand. */
const hasPlacedLegs = () => placedMarks.has("waistDartLeft") && placedMarks.has("waistDartRight");

/** Whether there's a dart where the marks are: both legs put there by hand, one that was found, or something drawn at the end of each. */
function isOnDart(base: BustTemplate): boolean {
  const layer = layerNamed(alterState.alteredLayerName);
  const { waistDartLeft, waistDartRight } = base.extraPoints!;
  if (!layer || hasPlacedLegs() || waistDartOn(base)) return true;
  // A photo's darts can't be looked for.
  if (layer.getItem({ class: paper.Raster })) return true;
  const notches = layer.getItems({ match: (i: paper.Item) => !!i.data?.isNotch }).map((notch) => notch.bounds.center);
  const ends = linesOf(layer).flatMap((line) => (line.closed ? cornersOf(line) : [line.firstSegment.point, line.lastSegment.point]));
  return [waistDartLeft, waistDartRight].every((leg) => [...notches, ...ends].some((pt) => pt.getDistance(leg) < DRAWN_REACH));
}

/** What each set of marks was worked out from, to draw it again. */
const workedOutFrom = new WeakMap<BustTemplate, BustTemplate>();

/**
 * The marks the piece (put back as it was) is worked out from. With no dart on the pattern, the waist dart's are for one of no
 * width: where they've been placed, or under the bust point. Cut as wide as the marks, it would take that off the waist.
 */
export function workFrom(base: BustTemplate): BustTemplate {
  const marks = base.extraPoints;
  let from = base;
  if (marks?.waistDartLeft && !isOnDart(base)) {
    const { waistCenter, waistSide, waistPoint, apex } = base;
    const isPlaced = MARKS.some((name) => placedMarks.has(name));
    const middle = isPlaced ? marks.waistDartLeft.add(marks.waistDartRight).divide(2) : waistPoint;
    const along = waistSide.subtract(waistCenter).normalize(NO_WIDTH);
    const down = waistPoint.subtract(apex);
    const tip = isPlaced ? marks.waistDartPoint : apex.add(down.normalize(Math.min(marks.waistDartPoint.getDistance(apex), down.length / 2)));
    from = withMarks(base, tip, [middle.subtract(along), middle.add(along)]);
  }
  workedOutFrom.set(base, from);
  return from;
}

/** The marks it was last worked out from. */
export const workedFrom = (base: BustTemplate) => workedOutFrom.get(base) ?? base;

/** Whether it was last worked out with no dart on the pattern, to save: opened again, its marks aren't ones placed by hand. */
export const addsDart = (base: BustTemplate | null) => !!base && workedFrom(base) !== base;
/** The dart's legs are still to be placed. */
export const forgetLegs = () => { for (const name of ["waistDartLeft", "waistDartRight"]) placedMarks.delete(name); };
