import { beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import { closeUp, trueSeam } from "./true-up";

const P = (x: number, y: number) => new paper.Point(x, y);
const IN = 96;

/** The one truing rule every alteration shares. Two parts meet at (0, 0), where the seam runs left to right. */
describe("Truing a seam where two parts meet", () => {
  beforeEach(() => {
    new paper.PaperScope().setup(new paper.Size(100, 100));
  });
  /** A way out from the meeting point, `turn` degrees off straight on. */
  const out = (length: number, turn: number) => P(length, 0).rotate(turn, P(0, 0));
  const line = (...points: paper.Point[]) => new paper.Path({ segments: points, insert: false });
  const off = (l: paper.Path, pt: paper.Point) => l.getNearestPoint(pt).getDistance(pt);

  it("draws one smooth curve 3 inches either side", () => {
    const seam = line(P(-1000, 0), P(0, 0), out(1000, 10));
    expect(trueSeam(seam.segments[1], seam.segments[1], 10)).toBe(true);
    expect(off(seam, P(0, 0))).toBeGreaterThan(5);
    for (const pt of [P(-3 * IN, 0), out(3 * IN, 10), P(-600, 0), out(600, 10)]) expect(off(seam, pt)).toBeLessThan(0.05);
    for (let d = 700; d < 1300; d += 20) expect(Math.abs(seam.getTangentAt(d).getDirectedAngle(seam.getTangentAt(d + 20)))).toBeLessThan(2);
  });

  it("goes less far round a curve, so its shape is kept", () => {
    // A quarter circle an inch and a half across, then straight on.
    const seam = new paper.Path.Arc(P(-1.5 * IN, 1.5 * IN), P(-1.5 * IN * Math.SQRT1_2, 1.5 * IN * (1 - Math.SQRT1_2)), P(0, 0));
    const before = seam.clone({ insert: false }) as paper.Path;
    seam.add(out(1000, 5));
    const meet = seam.segments[seam.segments.length - 2];
    expect(trueSeam(meet, meet, 5)).toBe(true);
    // It has turned 25° after 0.65 inch.
    expect(off(seam, before.getPointAt(before.length - 0.7 * IN))).toBeLessThan(0.05);
  });

  it("isn't pointed where the seam bends more on one side", () => {
    // Into a round curve and a short flat piece on the left, straight on the right.
    const seam = new paper.Path({ pathData: "M-250 300C-150 300 -120 0 -20 0L0 0L300 110", insert: false });
    const meet = seam.segments[2];
    const at = meet.location.offset;
    expect(trueSeam(meet, meet, 20)).toBe(true);
    for (let d = at - 100; d < at + 100; d += 4) expect(Math.abs(seam.getTangentAt(d).getDirectedAngle(seam.getTangentAt(d + 4)))).toBeLessThan(6);
  });

  it("leaves a corner of the piece, but not a turn the parts made themselves", () => {
    const corner = line(P(-1000, 0), P(0, 0), out(1000, 40));
    expect(trueSeam(corner.segments[1], corner.segments[1], 5)).toBe(false);
    expect(trueSeam(corner.segments[1], corner.segments[1], 40)).toBe(true);
  });

  it("stops short of a corner further on, and of a point that's kept", () => {
    const seam = line(P(-1000, 0), P(-IN, 0), P(0, 0), out(IN, 10), out(IN, 10).add([0, 500]));
    expect(trueSeam(seam.segments[2], seam.segments[2], 10, [seam.segments[1]])).toBe(true);
    expect(off(seam, P(-IN, 0))).toBeLessThan(0.01);
    expect(seam.segments.some((s) => s.point.getDistance(out(IN, 10)) < 0.01)).toBe(true);
  });

  it("goes over a notch drawn where they meet", () => {
    const seam = line(P(-1000, 0), P(-3, 0), P(-3, 24), P(3, 24), P(3, 0), P(3, 0).add(out(1000, 10)));
    expect(trueSeam(seam.segments[2], seam.segments[3], 10)).toBe(true);
    expect(seam.bounds.top).toBeGreaterThan(-0.01);
    for (let d = 700; d < 1300; d += 20) expect(Math.abs(seam.getTangentAt(d).getDirectedAngle(seam.getTangentAt(d + 20)))).toBeLessThan(2);
  });

  it("leaves parts that are in line as they are", () => {
    const seam = line(P(-1000, 0), P(0, 0), P(50, 0), P(1000, 0));
    expect(trueSeam(seam.segments[1], seam.segments[2], 0)).toBe(false);
    expect(seam.segments).toHaveLength(4);
  });

  it("closes a line whose own ends all but touch, and no other", () => {
    expect(closeUp(line(P(0, 0), P(100, 0), P(100, 100), P(0, 1)))).toBe(true);
    expect(closeUp(line(P(0, 0), P(100, 0), P(100, 100), P(0, 10)))).toBe(false);
  });
});
