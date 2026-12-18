/**
 * A slash and spread with several cuts: the straight cut repeated a set distance apart, into the
 * side that moves, as when fullness is added evenly across a sleeve or a skirt. The amount is the
 * total, shared between the cuts that cross the piece. Each part turns (or slides) on from the
 * part before it, so a pivot opens as a fan.
 */
import paper from "paper";
import { extendedCut } from "./cut-path";
import type { PartsPlan } from "./parts";
import type { SeveralCuts } from "./types";

/** A cut this near the piece's edge, in pattern units, is along it, not across the piece. */
const ON_EDGE = 1;

/** One of the cuts: its ends on the piece's edge, its hinge, and the two parts either side of it. */
interface CutPlan {
  points: [paper.Point, paper.Point];
  far: paper.Point;
  near: paper.Point;
  hinge: paper.Point;
  /** How the part before it and the part past it move. */
  before: paper.Matrix;
  after: paper.Matrix;
}

interface SeveralPlan extends PartsPlan {
  each: CutPlan[];
}

/**
 * The cuts and moves. `out` is the unit vector square to the cut, into the side that moves. `edges`
 * says where a cut meets the piece's edge, `hingeOf` where it hinges. `step` is how the part past
 * a cut moves from the part before it, given how many cuts share the amount.
 */
export function planSeveral(
  points: [paper.Point, paper.Point],
  several: SeveralCuts,
  out: paper.Point,
  outline: paper.Path | null,
  edges: (cut: paper.Point[]) => { near: paper.Point; far: paper.Point },
  hingeOf: (cut: paper.Point[], at: { near: paper.Point; far: paper.Point }) => paper.Point,
  step: (cut: paper.Point[], far: paper.Point, hinge: paper.Point, sharedBy: number) => paper.Matrix,
): SeveralPlan {
  const all = Array.from({ length: several.cuts }, (_, i) => {
    const off = i * several.apart;
    return { off, points: points.map((p) => p.add(out.multiply(off))) as [paper.Point, paper.Point] };
  });
  // Those past the piece's edge don't take a share of the amount.
  const offs = outline?.curves.flatMap((c) => [0, 0.25, 0.5, 0.75].map((time) => c.getPointAtTime(time).subtract(points[0]).dot(out))) ?? [];
  const crossing = all.filter((cut) => !offs.length || (Math.min(...offs) < cut.off - ON_EDGE && Math.max(...offs) > cut.off + ON_EDGE));
  const each: CutPlan[] = [];
  const moves = [new paper.Matrix()];
  for (const cut of crossing) {
    const at = edges(cut.points);
    const hinge = hingeOf(cut.points, at);
    const before = moves[moves.length - 1];
    const after = before.clone().append(step(cut.points, at.far, hinge, crossing.length));
    moves.push(after);
    each.push({ points: cut.points, near: at.near, far: at.far, hinge, before, after });
  }
  return {
    each,
    moves,
    cuts: crossing.map((cut) => {
      const line = extendedCut(cut.points);
      return { from: line.firstSegment.point, to: line.lastSegment.point };
    }),
    partAt: (pt) => {
      const off = pt.subtract(points[0]).dot(out);
      return crossing.filter((cut) => off > cut.off + 1e-6).length;
    },
  };
}
