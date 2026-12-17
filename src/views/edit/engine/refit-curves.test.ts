import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import { refitImportedCurves } from "./refit-curves";

describe("refitting curves drawn in tiny pieces", () => {
  let scope: paper.PaperScope;
  let layer: paper.Layer;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    layer = new scope.Layer();
  });

  /** Points round a circle of radius `r` round `c`, from `a0` to `a1` degrees, `n` pieces. */
  const arc = (c: [number, number], r: number, a0: number, a1: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
      return new scope.Point(c[0] + r * Math.cos(a), c[1] + r * Math.sin(a));
    });

  /** Greatest distance from points along `a` to `b`. */
  const stray = (a: paper.Path, b: paper.Path) => {
    let worst = 0;
    for (let i = 0; i <= 200; i++) {
      const p = a.getPointAt(Math.min(a.length, (a.length * i) / 200)) ?? a.lastSegment.point;
      worst = Math.max(worst, b.getNearestPoint(p)!.getDistance(p));
    }
    return worst;
  };

  it("fits a curve drawn as many short lines with a few curves, staying on it", () => {
    const path = new scope.Path({ segments: arc([300, 300], 192, 180, 270, 60), strokeColor: "#000000" });
    const before = path.clone({ insert: false }) as paper.Path;
    expect(refitImportedCurves(layer, scope)).toBeGreaterThan(50);
    expect(path.segments.length).toBeLessThanOrEqual(6);
    expect(stray(before, path)).toBeLessThan(0.3);
    expect(stray(path, before)).toBeLessThan(0.3);
    // Ends exactly where it did.
    expect(path.firstSegment.point.equals(before.firstSegment.point)).toBe(true);
    expect(path.lastSegment.point.equals(before.lastSegment.point)).toBe(true);
  });

  it("keeps corners and long straight lines as they are", () => {
    // A long straight line, a curve in 30 pieces, then a corner and another long straight line.
    const curve = arc([300, 300], 96, 180, 270, 30);
    const segments = [new scope.Point(204, 500), ...curve, new scope.Point(500, 204)];
    const path = new scope.Path({ segments, strokeColor: "#000000" });
    refitImportedCurves(layer, scope);
    const points = path.segments.map((s) => s.point);
    // The straight lines' ends are all still there.
    for (const p of [new scope.Point(204, 500), curve[0], new scope.Point(500, 204)]) {
      expect(points.some((q) => q.isClose(p, 1e-6))).toBe(true);
    }
    expect(path.firstSegment.handleOut.isZero()).toBe(true);
    expect(path.lastSegment.handleIn.isZero()).toBe(true);
    expect(path.segments.length).toBeLessThan(10);
  });

  it("fits a gentle curve drawn as long straight pieces, each turning a little", () => {
    // A 40 in radius arc in 1 in pieces, turning about 1.4° at each.
    const path = new scope.Path({ segments: arc([0, 4000], 3840, -90, -70, 14), strokeColor: "#000000" });
    const before = path.clone({ insert: false }) as paper.Path;
    refitImportedCurves(layer, scope);
    expect(path.segments.length).toBeLessThanOrEqual(6);
    // Off the straight pieces by no more than they bend away from the curve they stand for.
    expect(stray(before, path)).toBeLessThan(1);
    expect(stray(path, before)).toBeLessThan(1);
  });

  it("fits a closed curve all the way round", () => {
    const path = new scope.Path({ segments: arc([400, 400], 150, 0, 360, 90).slice(0, -1), closed: true, strokeColor: "#000000" });
    const before = path.clone({ insert: false }) as paper.Path;
    refitImportedCurves(layer, scope);
    expect(path.closed).toBe(true);
    expect(path.segments.length).toBeLessThanOrEqual(20);
    expect(stray(before, path)).toBeLessThan(0.3);
  });

  it("leaves a curve already drawn with few points", () => {
    const path = new scope.Path({ segments: arc([300, 300], 192, 180, 270, 3), strokeColor: "#000000" });
    path.smooth();
    expect(refitImportedCurves(layer, scope)).toBe(0);
    expect(path.segments.length).toBe(4);
  });

  it("leaves a path whose points the app counts (a seam allowance's sides), or a line drawn here", () => {
    const seamed = new scope.Path({ segments: arc([300, 300], 192, 180, 270, 60), strokeColor: "#000000", data: { segmentOverrides: { 3: 0.25 } } });
    const drawn = new scope.Path({ segments: arc([300, 600], 96, 180, 270, 40), strokeColor: "#000000", data: { drawn: true } });
    expect(refitImportedCurves(layer, scope)).toBe(0);
    expect(seamed.segments.length).toBe(61);
    expect(drawn.segments.length).toBe(41);
  });

  it("refits a path that only names its layer", () => {
    const path = new scope.Path({ segments: arc([300, 300], 192, 180, 270, 60), strokeColor: "#000000", data: { layer: "Size 10" } });
    refitImportedCurves(layer, scope);
    expect(path.segments.length).toBeLessThanOrEqual(6);
    expect(path.data.layer).toBe("Size 10");
  });
});
