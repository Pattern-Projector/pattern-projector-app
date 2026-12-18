import { describe, expect, it } from "vitest";
import { caught, chainAt, positionOn, stretchOf, wayRound, type AlongLine } from "./along";
import type { Point2D } from "./types";

/** A quarter circle of radius `r` round `c`, from angle `a0` to `a1` (degrees), in `n` steps. */
function arc(c: Point2D, r: number, a0: number, a1: number, n: number): Point2D[] {
  const out: Point2D[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180;
    out.push({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });
  }
  return out;
}

/** A line cut into `pieces` paths end to end. */
function cut(points: Point2D[], pieces: number, key: string | null = "a"): AlongLine[] {
  const out: AlongLine[] = [];
  const per = Math.ceil((points.length - 1) / pieces);
  for (let i = 0; i < points.length - 1; i += per) out.push({ points: points.slice(i, Math.min(points.length, i + per + 1)), closed: false, key });
  return out;
}

describe("measuring along a line", () => {
  // A half circle of radius 96 (an inch): 96π long, drawn as 40 short paths.
  const half = arc({ x: 0, y: 0 }, 96, 180, 360, 400);

  it("joins a line drawn as many short paths and measures it end to end", () => {
    const chain = chainAt(cut(half, 40), { x: 0, y: -96 }, 4)!;
    expect(chain.closed).toBe(false);
    expect(chain.total).toBeCloseTo(96 * Math.PI, 0);
    const { length } = stretchOf(chain, 0, chain.total);
    expect(length).toBeCloseTo(96 * Math.PI, 0);
  });

  it("measures between two points on it", () => {
    const chain = chainAt(cut(half, 40), { x: -96, y: 0 }, 4)!;
    const a = positionOn(chain, { x: -96, y: 0 }).at;
    const b = positionOn(chain, { x: 0, y: -100 }).at;
    const { points, length } = stretchOf(chain, a, b);
    expect(length).toBeCloseTo(48 * Math.PI, 0);
    expect(points[0].x).toBeCloseTo(-96, 0);
    expect(points[points.length - 1].y).toBeCloseTo(-96, 0);
  });

  it("goes on through the line in its own style where another size's line leaves it", () => {
    // The same line as far as halfway, then two sizes go their own ways: a dashed one bending off
    // gently, and the solid one, which bends a little more.
    const common = half.slice(0, 201);
    const solid = half.slice(200);
    const dashed = arc({ x: 0, y: 20 }, 116, 270, 330, 100).map((p) => ({ x: p.x, y: p.y }));
    dashed[0] = common[common.length - 1];
    const lines = [...cut(common, 10, "solid"), ...cut(solid, 10, "solid"), ...cut(dashed, 5, "dashed")];
    const chain = chainAt(lines, { x: -96, y: 0 }, 4)!;
    expect(chain.total).toBeCloseTo(96 * Math.PI, 0);
  });

  it("stops at the end rather than turning back on a line drawn twice", () => {
    const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const lines: AlongLine[] = [
      { points: line, closed: false, key: "a" },
      { points: [{ x: 100, y: 0 }, { x: 0, y: 0 }], closed: false, key: "a" },
    ];
    const chain = chainAt(lines, { x: 50, y: 1 }, 4)!;
    expect(chain.total).toBeCloseTo(100);
  });

  it("closes a piece's outline drawn in parts, and measures either way round", () => {
    const square: Point2D[] = [{ x: 0, y: 0 }, { x: 96, y: 0 }, { x: 96, y: 96 }, { x: 0, y: 96 }, { x: 0, y: 0 }];
    const lines = [0, 1, 2, 3].map((i) => ({ points: [square[i], square[i + 1]], closed: false, key: "a" }));
    const chain = chainAt(lines, { x: 48, y: 0 }, 4)!;
    expect(chain.closed).toBe(true);
    expect(chain.total).toBeCloseTo(384);
    const from = positionOn(chain, { x: 48, y: 0 }).at;
    const to = positionOn(chain, { x: 48, y: 96 }).at;
    // Half round, whichever way.
    expect(Math.abs(wayRound(chain, from, to) - from)).toBeCloseTo(192);
    // Round past the corner at (0, 0): the way that passes near it.
    const back = wayRound(chain, from, positionOn(chain, { x: 0, y: 48 }).at, from - 48);
    expect(stretchOf(chain, from, back).length).toBeCloseTo(96);
  });

  it("catches at corners and notches", () => {
    const lines: AlongLine[] = [
      { points: [{ x: 0, y: 0 }, { x: 192, y: 0 }], closed: false, key: "a" },
      { points: [{ x: 192, y: 0 }, { x: 192, y: 192 }], closed: false, key: "a" },
      // A notch across the top line, 1 in from its start.
      { points: [{ x: 96, y: 0 }, { x: 96, y: 12 }], closed: false, key: "a" },
    ];
    const chain = chainAt(lines, { x: 10, y: 0 }, 4)!;
    expect(chain.total).toBeCloseTo(384);
    expect(caught(chain, 93, 6)).toBeCloseTo(96);
    expect(caught(chain, 190, 6)).toBeCloseTo(192);
    expect(caught(chain, 150, 6)).toBe(150);
  });

  it("finds nothing away from every line", () => {
    expect(chainAt(cut(half, 4), { x: 0, y: 0 }, 4)).toBeNull();
  });
});
