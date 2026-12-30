/**
 * A full bicep adjustment, as Cashmerette's tutorial does it:
 *
 * - The centre line runs from the cap's top notch down to the hem. The bicep line runs across the
 *   sleeve's widest part, from underarm to underarm.
 * - The centre line is cut from the hem up to the cap's seam line (the hinge there), and the
 *   bicep line from the middle out to the seam line at each underarm: four parts.
 * - The sleeve below the bicep line is spread apart, evenly, by the amount. Each half of the cap
 *   turns on its underarm hinge to follow, the two halves meeting at the cap hinge, which comes
 *   down a little: the cap is lower, and its halves overlap the sleeve below them.
 * - To keep the cap's height instead (for more than 1 in), the cap as it was is laid over it
 *   (bicep.ts): the same at the top, coming out to the wider underarms.
 */
import paper from "paper";
import type { PartsPlan } from "./parts";
import { turnAndMove } from "./parts";
import { insetHinge } from "./draw";

/** Where the sleeve is marked: the cap's top notch, the hem below it, and each underarm (the bicep line's ends). */
export interface BicepMarks {
  cap: paper.Point;
  hem: paper.Point;
  left: paper.Point;
  right: paper.Point;
}

export type BicepMark = keyof BicepMarks;

/** Three hinges: at the cap's seam line and at each underarm's. */
interface Hinges {
  cap: paper.Point;
  left: paper.Point;
  right: paper.Point;
}

export interface BicepPlan extends PartsPlan {
  hinges: Hinges;
  /** Where the hinges go: the cap's halves' hinges. */
  movedHinges: Hinges;
  /** Where the bicep line crosses the centre line. */
  centre: paper.Point;
  /** Down the sleeve, and out to the left underarm's side. */
  down: paper.Point;
  out: paper.Point;
  /** How much lower the cap's top is. */
  capDrop: number;
}

/**
 * The parts: the cap's two halves and the sleeve below the bicep line each side. The top notch
 * moves with the cap hinge, not with either half.
 */
export const UPPER_LEFT = 0;
export const UPPER_RIGHT = 1;
export const LOWER_LEFT = 2;
export const LOWER_RIGHT = 3;
export const CAP_TOP = 4;

function cross(a: paper.Point, b: paper.Point): number {
  return a.x * b.y - a.y * b.x;
}

/** Where two circles meet, the one nearer `near`; null if they don't. */
function circlesMeet(c1: paper.Point, r1: number, c2: paper.Point, r2: number, near: paper.Point): paper.Point | null {
  const d = c1.getDistance(c2);
  if (d < 1e-9 || d > r1 + r2 || d < Math.abs(r1 - r2)) return null;
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const dir = c2.subtract(c1).divide(d);
  const mid = c1.add(dir.multiply(a));
  const perp = new paper.Point(-dir.y, dir.x).multiply(h);
  const [p, q] = [mid.add(perp), mid.subtract(perp)];
  return p.getDistance(near) <= q.getDistance(near) ? p : q;
}

/**
 * The cuts and moves for spreading the sleeve `amountPx` at the bicep (less than nought
 * overlaps it). Null if the marks don't make a sleeve: the underarms on the same side of the
 * centre line, or the bicep line not crossing it between the cap and the hem.
 */
export function bicepPlan(marks: BicepMarks, amountPx: number, seamAllowancePx: number): BicepPlan | null {
  const { cap, hem, left, right } = marks;
  const axis = hem.subtract(cap);
  if (axis.length < 1) return null;
  const down = axis.normalize();
  const sideL = cross(down, left.subtract(cap));
  const sideR = cross(down, right.subtract(cap));
  if (sideL * sideR >= 0) return null;
  const bicep = right.subtract(left);
  const turn = cross(down, bicep);
  if (Math.abs(turn) < 1e-6) return null;
  const t = cross(left.subtract(cap), bicep) / turn;
  if (t <= 0 || t >= axis.length) return null;
  const centre = cap.add(down.multiply(t));
  let out = new paper.Point(-down.y, down.x);
  if (out.dot(left.subtract(cap)) < 0) out = out.multiply(-1);

  const hinges: Hinges = {
    cap: insetHinge(cap, centre, seamAllowancePx),
    left: insetHinge(left, centre, seamAllowancePx),
    right: insetHinge(right, centre, seamAllowancePx),
  };
  const half = amountPx / 2;
  const lowerLeft = hinges.left.add(out.multiply(half));
  const lowerRight = hinges.right.subtract(out.multiply(half));

  const capHinge = circlesMeet(
    lowerLeft, hinges.cap.getDistance(hinges.left),
    lowerRight, hinges.cap.getDistance(hinges.right),
    hinges.cap.subtract(down.multiply(axis.length)),
  );
  if (!capHinge) return null;
  const movedHinges: Hinges = { cap: capHinge, left: lowerLeft, right: lowerRight };

  const moves: paper.Matrix[] = [];
  moves[UPPER_LEFT] = turnAndMove(hinges.left, hinges.cap, movedHinges.left, movedHinges.cap);
  moves[UPPER_RIGHT] = turnAndMove(hinges.right, hinges.cap, movedHinges.right, movedHinges.cap);
  moves[LOWER_LEFT] = new paper.Matrix().translate(out.multiply(half));
  moves[LOWER_RIGHT] = new paper.Matrix().translate(out.multiply(-half));
  moves[CAP_TOP] = new paper.Matrix().translate(movedHinges.cap.subtract(hinges.cap));

  const capSide = cross(bicep, cap.subtract(left));
  // On the bicep line (an underarm corner, say) goes with the sleeve below.
  const isUpper = (pt: paper.Point) => cross(bicep, pt.subtract(left)) * Math.sign(capSide) > bicep.length * 0.5;
  const partAt = (pt: paper.Point) => {
    const onLeft = cross(down, pt.subtract(cap)) * sideL > 0;
    return isUpper(pt) ? (onLeft ? UPPER_LEFT : UPPER_RIGHT) : onLeft ? LOWER_LEFT : LOWER_RIGHT;
  };
  return {
    hinges,
    movedHinges,
    centre,
    down,
    out,
    capDrop: movedHinges.cap.subtract(hinges.cap).dot(down),
    cuts: [
      // From past the hem up past the cap: its halves overlap a little above the hinge.
      [hem.add(down.multiply(Math.max(48, axis.length / 4))), cap.subtract(down.multiply(24))],
      [hinges.left, hinges.right],
    ],
    moves,
    partAt,
    partOfMark: (pt) => (isUpper(pt) && Math.abs(cross(down, pt.subtract(cap))) < 0.5 ? CAP_TOP : partAt(pt)),
  };
}
