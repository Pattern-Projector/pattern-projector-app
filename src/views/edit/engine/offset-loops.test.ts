import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";

/** A 400 by 300 box with a dart cut out of its bottom edge, from `left` to `right`, its tip at `tip`. */
function dartedPiece(left: number, right: number, tip: [number, number]) {
  const scope = new paper.PaperScope();
  scope.setup(new paper.Size(800, 600));
  Engine.setPaperScope(scope);
  const piece = new scope.Path([
    [0, 0], [400, 0], [400, 300], [right, 300], tip, [left, 300], [0, 300],
  ].map(([x, y]) => new scope.Point(x, y)));
  piece.closed = true;
  piece.strokeColor = new scope.Color("black");
  return piece;
}

const crossings = (path: paper.Path) => path.getIntersections(path).length;

describe("seam allowance at a dart cut out of the piece", () => {
  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  });

  it("meets in a point where the two sides' allowances cross", () => {
    const piece = dartedPiece(50, 350, [200, 100]);
    // Legs that curve a little, as print-at-home patterns draw them.
    piece.segments[4].handleIn = new paper.Point(30, 70);
    piece.segments[4].handleOut = new paper.Point(-30, 70);
    const sa = Engine.applySeamAllowanceToPath(piece)!;
    expect(crossings(sa)).toBe(0);
    // Half an inch in from each leg, the lines meet on the dart's centre, well below its tip.
    const point = sa.segments.map((s) => s.point).find((p) => Math.abs(p.x - 200) < 1);
    expect(point?.y).toBeGreaterThan(150);
    expect(point?.y).toBeLessThan(250);
    // Nothing of it runs on up to the tip.
    expect(sa.segments.some((s) => s.point.y > 0 && s.point.y < 150)).toBe(false);
  });

  it("goes straight across a dart narrower than the allowance on both sides", () => {
    const piece = dartedPiece(180, 220, [200, 150]);
    const sa = Engine.applySeamAllowanceToPath(piece)!;
    expect(crossings(sa)).toBe(0);
    expect(sa.segments.some((s) => s.point.y > 0 && s.point.y < 340)).toBe(false);
    expect(sa.bounds.bottom).toBeCloseTo(348, 0);
  });

  it("leaves an outline with nothing crossing as it was", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const box = new scope.Path.Rectangle(new scope.Rectangle(100, 100, 200, 200));
    const sa = Engine.applySeamAllowanceToPath(box)!;
    expect(sa.segments.length).toBe(4);
    expect(sa.bounds.width).toBeCloseTo(296, 0);
  });
});
