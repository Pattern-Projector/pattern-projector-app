import { describe, it, expect } from "vitest";
import { loopsAtCrossings } from "./crossings";
import type { OpenChain } from "./loops";
import type { Point2D } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const chain = (id: string, pts: Point2D[]): OpenChain => ({ points: pts, strokeIds: [id], styleKeys: ["s"] });

describe("loopsAtCrossings", () => {
  it("finds the shape in the middle of a #, without the arms", () => {
    const found = loopsAtCrossings(
      [
        chain("v1", [P(100, 0), P(100, 400)]),
        chain("v2", [P(300, 0), P(300, 400)]),
        chain("h1", [P(0, 100), P(400, 100)]),
        chain("h2", [P(0, 300), P(400, 300)]),
      ],
      4,
    );
    expect(found).toHaveLength(1);
    expect(found[0].loop.bbox).toEqual({ minX: 100, minY: 100, maxX: 300, maxY: 300 });
    expect(found[0].loop.area).toBeCloseTo(40000);
    expect(found[0].loop.strokeIds.sort()).toEqual(["h1", "h2", "v1", "v2"]);
  });

  it("counts a line that stops just short of another as meeting it", () => {
    const found = loopsAtCrossings(
      [chain("u", [P(0, 0), P(0, 300), P(300, 300), P(300, 0)]), chain("top", [P(3, 0), P(297, 0)])],
      4,
    );
    expect(found).toHaveLength(1);
    expect(Math.abs(found[0].loop.area - 300 * 300)).toBeLessThan(300 * 4);
  });

  it("finds nothing in lines that never close", () => {
    expect(loopsAtCrossings([chain("a", [P(0, 0), P(300, 0)]), chain("b", [P(100, -50), P(100, 50)])], 4)).toEqual([]);
  });
});
