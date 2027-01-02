/** Which of the bust template's marks have been placed, in any style: they stay where they are while the others are moved. */
import type { BustTemplate } from "../types";

/** The marks dragged so far, by name. */
export const placedMarks = new Set<string>();

/** A dart's centre, which is halfway between its legs until it's placed itself: the centre, then the legs. */
export const DART_CENTRES = [["waistDartCentre", "waistDartLeft", "waistDartRight"], ["sideDartCentre", "sideDartUpper", "sideDartLower"]] as const;

/** Opened again: every mark's been placed, but a dart's centre halfway between its legs still goes with them. */
export function allMarksPlaced({ extraPoints = {}, ...marks }: BustTemplate) {
  for (const name of [...Object.keys(marks), ...Object.keys(extraPoints)]) placedMarks.add(name);
  for (const [centre, one, other] of DART_CENTRES) {
    const [at, a, b] = [extraPoints[centre], extraPoints[one], extraPoints[other]];
    if (at && a && b && at.getDistance(a.add(b).divide(2)) < 0.5) placedMarks.delete(centre);
  }
}
