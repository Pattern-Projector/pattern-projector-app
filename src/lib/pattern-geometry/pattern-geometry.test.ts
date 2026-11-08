import { describe, it, expect } from "vitest";
import { buildLoops } from "./loops";
import { computeStrokeComponents } from "./connectivity";
import { polygonArea, pointInPolygon, polygonCentroid, samplePolyline, fractionInside } from "./polygon";
import { parsePathSubpaths } from "./svg-path";
import { IDENTITY_MATRIX, type Point2D, type Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, pts: Point2D[], styleKey = "cut", extra: Partial<Stroke> = {}): Stroke => ({
  id,
  styleKey,
  polylines: [{ points: pts, closed: false }],
  ...extra,
});

describe("polygon helpers", () => {
  const square = [P(0, 0), P(100, 0), P(100, 100), P(0, 100)];

  it("measures area and centre", () => {
    expect(polygonArea(square)).toBe(10000);
    expect(polygonCentroid(square)).toEqual({ x: 50, y: 50 });
  });

  it("tells inside from outside", () => {
    expect(pointInPolygon(P(50, 50), square)).toBe(true);
    expect(pointInPolygon(P(150, 50), square)).toBe(false);
    expect(fractionInside([P(10, 10), P(90, 90), P(200, 200), P(-5, 5)], square)).toBe(0.5);
  });

  it("samples evenly along a polyline", () => {
    const pts = samplePolyline([P(0, 0), P(100, 0), P(100, 100)], 5);
    expect(pts).toEqual([P(0, 0), P(50, 0), P(100, 0), P(100, 50), P(100, 100)]);
  });
});

describe("connectivity", () => {
  it("joins lines whose ends meet and keeps styles apart", () => {
    const groups = computeStrokeComponents([
      line("a", [P(0, 0), P(100, 0)]),
      line("b", [P(102, 0), P(200, 0)]),
      line("c", [P(100, 0), P(100, 100)], "other"),
      line("d", [P(500, 500), P(600, 500)]),
    ]);
    expect(groups.get("a")?.sort()).toEqual(["a", "b"]);
    expect(groups.get("c")).toEqual(["c"]);
    expect(groups.get("d")).toEqual(["d"]);
  });

  it("joins lines across the overlap between two pages", () => {
    const groups = computeStrokeComponents([
      line("p0", [P(100, 300), P(600, 300)], "cut", { pageIndex: 0 }),
      line("p1", [P(588, 300), P(1026, 300)], "cut", { pageIndex: 1 }),
    ]);
    expect(groups.get("p0")?.sort()).toEqual(["p0", "p1"]);
  });
});

describe("buildLoops", () => {
  it("makes a rectangle from four lines drawn in mixed directions", () => {
    const { loops, openChains } = buildLoops([
      line("top", [P(0, 0), P(200, 0)]),
      line("right", [P(200, 300), P(200, 0)]), // reversed
      line("bottom", [P(200, 300), P(0, 300)]),
      line("left", [P(0, 0), P(0, 300)]), // reversed
    ]);
    expect(openChains).toHaveLength(0);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeCloseTo(60000);
    expect(loops[0].strokeIds.sort()).toEqual(["bottom", "left", "right", "top"]);
    expect(loops[0].bridgedGaps).toHaveLength(0);
  });

  it("keeps closed paths as they are", () => {
    const { loops } = buildLoops([
      { id: "sq", styleKey: "cut", polylines: [{ points: [P(0, 0), P(100, 0), P(100, 100), P(0, 100), P(0, 0)], closed: true }] },
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].points).toHaveLength(4);
    expect(loops[0].area).toBe(10000);
  });

  it("bridges a short gap between lines heading at each other, and reports it", () => {
    const { loops } = buildLoops([
      line("top", [P(0, 0), P(90, 0)]),
      line("top2", [P(105, 0), P(200, 0)]), // 15pt gap, straight on
      line("rest", [P(200, 0), P(200, 300), P(0, 300), P(0, 0)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].bridgedGaps).toHaveLength(1);
    expect(loops[0].bridgedGaps[0].length).toBeCloseTo(15);
  });

  it("doesn't bridge a gap to a line heading elsewhere", () => {
    const { loops, openChains } = buildLoops([
      line("a", [P(0, 0), P(100, 0)]),
      line("b", [P(110, 10), P(110, 200)]), // starts 10pt off, at a right angle
    ]);
    expect(loops).toHaveLength(0);
    expect(openChains).toHaveLength(2);
  });

  it("closes an outline that stops a little short, and reports the gap", () => {
    // 30pt short of closing.
    const { loops } = buildLoops([line("u", [P(0, 30), P(0, 300), P(300, 300), P(300, 0), P(0, 0)])]);
    expect(loops).toHaveLength(1);
    expect(loops[0].bridgedGaps).toHaveLength(1);
    expect(loops[0].bridgedGaps[0].length).toBeCloseTo(30);
  });

  it("leaves a shape that's far from closed open", () => {
    const { loops, openChains } = buildLoops([line("l", [P(0, 0), P(300, 0), P(300, 300)])]);
    expect(loops).toHaveLength(0);
    expect(openChains).toHaveLength(1);
  });

  it("drops the doubled-up bit where tiled pages overlap", () => {
    // A 400 × 200 rectangle printed over two pages that overlap by 36pt (x 182–218).
    const { loops } = buildLoops([
      line("left", [P(218, 0), P(0, 0), P(0, 200), P(218, 200)]),
      line("right", [P(182, 200), P(400, 200), P(400, 0), P(182, 0)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeCloseTo(80000, -1);
    expect(loops[0].bridgedGaps).toHaveLength(0);
    // No point is visited twice along the top or bottom.
    const topXs = loops[0].points.filter((p) => p.y === 0).map((p) => p.x);
    expect(new Set(topXs).size).toBe(topXs.length);
  });

  it("ignores a line printed twice", () => {
    const { loops, openChains } = buildLoops([
      line("box", [P(0, 0), P(200, 0), P(200, 200), P(0, 200), P(0, 0)]),
      line("dup", [P(50, 0), P(150, 0)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(openChains).toHaveLength(0);
  });

  it("finds two pieces side by side", () => {
    const rect = (id: string, x: number) => [
      line(`${id}1`, [P(x, 0), P(x + 100, 0), P(x + 100, 150)]),
      line(`${id}2`, [P(x + 100, 150), P(x, 150), P(x, 0)]),
    ];
    const { loops } = buildLoops([...rect("a", 0), ...rect("b", 300)]);
    expect(loops).toHaveLength(2);
    expect(loops.map((l) => l.area)).toEqual([15000, 15000]);
  });

  it("follows a curved outline split into several strokes", () => {
    const arc = (from: number, to: number) => {
      const pts: Point2D[] = [];
      for (let a = from; a <= to + 1e-9; a += Math.PI / 32) pts.push(P(200 + 150 * Math.cos(a), 200 + 150 * Math.sin(a)));
      return pts;
    };
    const { loops } = buildLoops([
      line("q1", arc(0, Math.PI / 2)),
      line("q3", arc(Math.PI, (3 * Math.PI) / 2).reverse()),
      line("q2", arc(Math.PI / 2, Math.PI)),
      line("q4", arc((3 * Math.PI) / 2, 2 * Math.PI)),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeGreaterThan(Math.PI * 150 * 150 * 0.98);
  });

  it("works from SVG path data", () => {
    const sub = parsePathSubpaths("M0 0 C 50 -40 150 -40 200 0 L 200 200 L 0 200", IDENTITY_MATRIX);
    const { loops } = buildLoops([{ id: "p", styleKey: "cut", polylines: [...sub, { points: [P(0, 200), P(0, 0)], closed: false }] }]);
    expect(loops).toHaveLength(1);
  });
});
