import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../../engine";
import { shaveSeam, stitchedSeam } from "./seam-length";

describe("Measuring a seam's stitching line", () => {
  let scope: paper.PaperScope;
  const sa = 60;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
  });

  afterEach(() => scope.project.clear());

  it("takes the seam allowance off the top, not the waist", () => {
    const piece = new scope.Path.Rectangle({ point: [100, 100], size: [400, 1000] });
    const seam = stitchedSeam(piece, new scope.Point(100, 1100), new scope.Point(100, 100), sa)!;
    expect(seam.length).toBeCloseTo(1000 - sa, 0);
    expect(seam.points[0].x).toBeCloseTo(100 + sa, 1);
    expect(seam.points[0].y).toBeCloseTo(1100, 0);
    expect(seam.points[seam.points.length - 1].y).toBeCloseTo(100 + sa, 0);
  });

  it("goes either way round the piece", () => {
    const piece = new scope.Path.Rectangle({ point: [100, 100], size: [400, 1000] });
    piece.reverse();
    const seam = stitchedSeam(piece, new scope.Point(100, 1100), new scope.Point(100, 100), sa)!;
    expect(seam.length).toBeCloseTo(1000 - sa, 0);
  });

  it("meets a slanted top edge's stitching line", () => {
    // The top edge drops 200 across 400, from the seam's top.
    const piece = new scope.Path({ segments: [[100, 100], [500, 300], [500, 1100], [100, 1100]], closed: true });
    const seam = stitchedSeam(piece, new scope.Point(100, 1100), new scope.Point(100, 100), sa)!;
    // The top's stitching line, y = 100 + (x - 100) / 2 + sa / cos, at x = 100 + sa.
    const cos = 400 / Math.hypot(400, 200);
    const topY = 100 + sa / 2 + sa / cos;
    expect(seam.length).toBeCloseTo(1100 - topY, 0);
  });

  it("measures a curved seam along the curve, moved in", () => {
    // A quarter of a circle, its curve the seam: from the waist (right) round to the top.
    const r = 500;
    const c = new scope.Point(100, 700);
    const piece = new scope.Path.Arc({ from: c.add([r, 0]), through: c.add(new scope.Point(r, 0).rotate(-45)), to: c.add([0, -r]) });
    piece.add(c);
    piece.closed = true;
    const seam = stitchedSeam(piece, c.add([r, 0]), c.add([0, -r]), sa)!;
    const expected = (r - sa) * (Math.PI / 2 - Math.asin(sa / (r - sa)));
    expect(Math.abs(seam.length - expected)).toBeLessThan(2);
  });

  it("goes straight across a small jog in the seam, as stitching would", () => {
    // The seam steps in by 8 halfway up (as where a piece was overlapped).
    const piece = new scope.Path({ segments: [[108, 100], [500, 100], [500, 1100], [100, 1100], [100, 600], [108, 600]], closed: true });
    const seam = stitchedSeam(piece, new scope.Point(100, 1100), new scope.Point(108, 100), sa)!;
    // Up the lower part, across the jog's stitching (8 over, in a short slant), and up the rest.
    expect(seam.length).toBeGreaterThan(1000 - sa);
    expect(seam.length).toBeLessThan(1000 - sa + 8 + 2);
  });

  it("is the edge itself with no seam allowance", () => {
    const piece = new scope.Path.Rectangle({ point: [100, 100], size: [400, 1000] });
    const seam = stitchedSeam(piece, new scope.Point(100, 1100), new scope.Point(100, 100), 0)!;
    expect(seam.length).toBeCloseTo(1000, 0);
  });

  describe("shaving a seam", () => {
    for (const reversed of [false, true]) {
      it(`moves the seam in at the bust, tapering to nothing at its ends${reversed ? " (going the other way round)" : ""}`, () => {
        const piece = new scope.Path.Rectangle({ point: [100, 100], size: [400, 1000] });
        if (reversed) piece.reverse();
        const shaved = shaveSeam(piece, new scope.Point(100, 1100), new scope.Point(100, 100), new scope.Point(100, 500), 24)!.outline;
        expect(shaved.closed).toBe(true);
        // In by 24 level with the bust, and not at all at the ends.
        const across = (y: number) => {
          const line = new scope.Path.Line({ from: [0, y], to: [600, y], insert: false });
          return Math.min(...shaved.getIntersections(line).map((h) => h.point.x));
        };
        expect(across(500)).toBeCloseTo(124, 0);
        expect(across(1098)).toBeCloseTo(100, 0);
        expect(across(102)).toBeCloseTo(100, 0);
        // The rest is as it was.
        expect(shaved.bounds.right).toBeCloseTo(500, 3);
        expect(shaved.bounds.top).toBeCloseTo(100, 3);
        expect(shaved.bounds.bottom).toBeCloseTo(1100, 3);
        // Smooth: no corners along the seam.
        const seam = shaved.segments.filter((s) => s.point.x > 100.5);
        for (const s of seam) {
          if (s.handleIn.length > 0 && s.handleOut.length > 0) expect(Math.abs(s.handleIn.normalize().dot(s.handleOut.normalize()))).toBeGreaterThan(0.99);
        }
      });
    }
  });
});
