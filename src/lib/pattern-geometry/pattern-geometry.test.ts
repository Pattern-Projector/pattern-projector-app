import { describe, it, expect } from "vitest";
import { computeStrokeComponents } from "./connectivity";
import { polygonArea, pointInPolygon, polygonCentroid, samplePolyline, fractionInside } from "./polygon";
import type { Point2D, Stroke } from "./types";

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

  it("still joins a corner and a page join that's stitched a little off", () => {
    const groups = computeStrokeComponents([
      line("top", [P(0, 0), P(100, 0)]),
      line("side", [P(101, 1), P(101, 100)]),
      line("a0", [P(100, 300), P(600, 300)], "cut", { pageIndex: 0 }),
      line("b0", [P(100, 305), P(600, 305)], "cut", { pageIndex: 0 }),
      line("a1", [P(588, 302), P(1026, 302)], "cut", { pageIndex: 1 }),
      line("b1", [P(588, 307), P(1026, 307)], "cut", { pageIndex: 1 }),
    ]);
    expect(groups.get("top")?.sort()).toEqual(["side", "top"]);
    expect(groups.get("a0")?.sort()).toEqual(["a0", "a1"]);
    expect(groups.get("b0")?.sort()).toEqual(["b0", "b1"]);
  });

  // Two sizes drawn in the same style, a few points apart, each carrying on to the next page.
  it("keeps nested sizes apart across the overlap between pages", () => {
    const groups = computeStrokeComponents([
      line("a0", [P(100, 300), P(600, 300)], "cut", { pageIndex: 0 }),
      line("b0", [P(100, 305), P(600, 305)], "cut", { pageIndex: 0 }),
      line("a1", [P(588, 300), P(1026, 300)], "cut", { pageIndex: 1 }),
      line("b1", [P(588, 305), P(1026, 305)], "cut", { pageIndex: 1 }),
    ]);
    expect(groups.get("a0")?.sort()).toEqual(["a0", "a1"]);
    expect(groups.get("b0")?.sort()).toEqual(["b0", "b1"]);
  });

  // A piece cut across two pages: the sizes lie on top of each other where one side crosses the
  // page, and are well apart where the other side does. The pages are stitched a little off.
  it("keeps sizes apart when they only differ on one side of the piece", () => {
    const u = (id: string, pageIndex: number, pts: Point2D[]) => line(id, pts, "cut", { pageIndex });
    const dy = -0.4;
    const groups = computeStrokeComponents([
      u("a0", 0, [P(600, 100), P(100, 100), P(100, 500), P(600, 500)]),
      u("b0", 0, [P(600, 100.4), P(140, 100.4), P(140, 520), P(600, 520)]),
      u("a1", 1, [P(588, 100 + dy), P(900, 100 + dy), P(900, 500 + dy), P(588, 500 + dy)]),
      u("b1", 1, [P(588, 100.4 + dy), P(880, 100.4 + dy), P(880, 520 + dy), P(588, 520 + dy)]),
    ]);
    expect(groups.get("a0")?.sort()).toEqual(["a0", "a1"]);
    expect(groups.get("b0")?.sort()).toEqual(["b0", "b1"]);
  });

  it("keeps nested sizes apart where they're cut at the page edge", () => {
    const pageRect0 = { left: 0, top: 0, right: 612, bottom: 792 };
    const pageRect1 = { left: 612, top: 0, right: 1224, bottom: 792 };
    const groups = computeStrokeComponents([
      line("a0", [P(100, 300), P(612, 300)], "cut", { pageIndex: 0, pageRect: pageRect0 }),
      line("b0", [P(100, 308), P(612, 308)], "cut", { pageIndex: 0, pageRect: pageRect0 }),
      line("a1", [P(612, 300), P(1000, 300)], "cut", { pageIndex: 1, pageRect: pageRect1 }),
      line("b1", [P(612, 308), P(1000, 308)], "cut", { pageIndex: 1, pageRect: pageRect1 }),
    ]);
    expect(groups.get("a0")?.sort()).toEqual(["a0", "a1"]);
    expect(groups.get("b0")?.sort()).toEqual(["b0", "b1"]);
  });

  it("keeps nested closed sizes apart where they're cut at the page edge", () => {
    const pageRect0 = { left: 0, top: 0, right: 612, bottom: 792 };
    const pageRect1 = { left: 612, top: 0, right: 1224, bottom: 792 };
    const box = (id: string, l: number, t: number, r: number, b: number, pageIndex: number): Stroke => ({
      id,
      styleKey: "cut",
      polylines: [{ points: [P(l, t), P(r, t), P(r, b), P(l, b), P(l, t)], closed: true }],
      pageIndex,
      pageRect: pageIndex === 0 ? pageRect0 : pageRect1,
    });
    const groups = computeStrokeComponents([
      box("a0", 100, 100, 612, 400, 0),
      box("b0", 106, 106, 612, 394, 0),
      box("a1", 612, 100, 900, 400, 1),
      box("b1", 612, 106, 894, 394, 1),
    ]);
    expect(groups.get("a0")?.sort()).toEqual(["a0", "a1"]);
    expect(groups.get("b0")?.sort()).toEqual(["b0", "b1"]);
  });
});

