/**
 * A full tummy or seat (The Fitting Book, p. 202–204), as cuts and moves:
 *
 * - A level cut runs in from the centre seam to the side seam's seam line (the hinge there), and one
 *   or two upright cuts run from the waist down to it.
 * - The part by the centre moves straight up its seam by the amount, so the centre gets longer and
 *   stays straight. The part by the side turns about its hinge to follow.
 * - Their difference in turn opens the upright cuts at the waist, into darts. With two, the part
 *   between them turns half as much, so they open by the same angle.
 * - A flat tummy or seat (an amount less than nought) does the reverse: the centre comes down and
 *   the darts get narrower.
 */
import paper from "paper";
import { insetHinge } from "./draw";
import type { PartsPlan } from "./parts";

/** Where an upright cut starts on the waist, and the point of the dart it runs through, if there is one. */
interface DartCut {
  waist: paper.Point;
  tip: paper.Point | null;
}

/** An upright cut made: which it was, where it ends on the level cut, and how each side of it moves. */
interface PlannedCut {
  index: number;
  foot: paper.Point;
  bySide: paper.Matrix;
  byCentre: paper.Matrix;
}

export interface TummyPlan extends PartsPlan {
  hinge: paper.Point;
  /** The upright cuts, from the side to the centre. */
  uprights: PlannedCut[];
  /** How the part by the centre moves. */
  centreMove: paper.Matrix;
}

/** The part below the level cut, which stays. */
export const BELOW = 0;
/** The most the part by the side can turn, in degrees. */
const MOST_TURN = 45;
/** How far the cuts run on past the edge, so they open it. */
const PAST = 24;

const cross = (a: paper.Point, b: paper.Point) => a.x * b.y - a.y * b.x;

/**
 * The plan for an amount, or null when the marks don't make one: a dart that isn't above the level
 * cut between the hinge and the centre, or more than the piece can turn. `up` is the way the centre
 * seam runs, towards the waist.
 */
export function tummyPlan(centre: paper.Point, side: paper.Point, darts: DartCut[], up: paper.Point, amountPx: number, seamAllowancePx: number): TummyPlan | null {
  const level = centre.subtract(side);
  if (level.length < 1 || darts.length === 0) return null;
  const along = level.normalize();
  let normal = new paper.Point(-along.y, along.x);
  if (normal.dot(up) < 0) normal = normal.multiply(-1);
  const rise = up.normalize().dot(normal);
  // The centre seam has to run up from the cut, not along it.
  if (rise < 0.5) return null;
  const hinge = insetHinge(side, centre, seamAllowancePx);
  const height = (pt: paper.Point) => pt.subtract(side).dot(normal);
  const reach = (pt: paper.Point) => pt.subtract(hinge).dot(along);

  const cuts = darts
    .map((dart, index) => {
      // Down through the dart's point, or straight down where there's no dart.
      const down = dart.tip ? dart.tip.subtract(dart.waist) : normal.multiply(-1);
      const drop = -down.dot(normal);
      const h = height(dart.waist);
      const foot = drop > 1e-6 ? dart.waist.add(down.multiply(h / drop)) : dart.waist;
      return { index, waist: dart.waist, foot, fits: h > 1 && drop > 1e-6 };
    })
    .sort((a, b) => reach(a.foot) - reach(b.foot));
  if (cuts.some((c) => !c.fits || reach(c.foot) < 1 || reach(c.foot) > reach(centre) - 1)) return null;
  // Two that cross on the way down can't each open.
  if (cuts.some((c, i) => i > 0 && (reach(c.foot) - reach(cuts[i - 1].foot) < 1 || reach(c.waist) <= reach(cuts[i - 1].waist)))) return null;

  // Turning this way about the hinge lifts the centre's end.
  const way = new paper.Point(-along.y, along.x).dot(normal) > 0 ? 1 : -1;
  const count = cuts.length;
  /** How each part by the side moves when the first turns by `turn` degrees. */
  const turned = (turn: number) => {
    const out: paper.Matrix[] = [];
    let from = hinge;
    let to = hinge;
    cuts.forEach((cut, i) => {
      const m = new paper.Matrix().translate(to.subtract(from)).rotate(way * turn * (1 - i / count), from);
      out.push(m);
      from = cut.foot;
      to = m.transform(cut.foot);
    });
    return out;
  };
  const lifted = (turn: number) => {
    const foot = cuts[count - 1].foot;
    return turned(turn)[count - 1].transform(foot).subtract(foot).dot(normal);
  };
  // The turn that lifts the last cut's foot as far as the centre goes.
  const wanted = amountPx * rise;
  let [low, high] = [-MOST_TURN, MOST_TURN];
  if (lifted(low) > wanted || lifted(high) < wanted) return null;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (lifted(mid) < wanted) low = mid;
    else high = mid;
  }
  const centreMove = new paper.Matrix().translate(up.normalize(amountPx));
  const moves = [new paper.Matrix(), ...turned((low + high) / 2), centreMove];

  return {
    hinge,
    centreMove,
    uprights: cuts.map((cut, i) => ({ index: cut.index, foot: cut.foot, bySide: moves[i + 1], byCentre: moves[i + 2] })),
    moves,
    cuts: [
      { from: centre.add(along.multiply(PAST)), to: hinge },
      ...cuts.map((c) => ({ from: c.waist.add(c.waist.subtract(c.foot).normalize(PAST)), to: c.foot })),
    ],
    overlaps: amountPx < 0,
    partAt: (pt) => {
      if (height(pt) < 0.01) return BELOW;
      // Past how many of the upright cuts, towards the centre.
      const past = cuts.filter((c) => {
        const upward = c.waist.subtract(c.foot);
        return cross(upward, pt.subtract(c.foot)) * cross(upward, along) > 0;
      }).length;
      return 1 + past;
    },
  };
}
