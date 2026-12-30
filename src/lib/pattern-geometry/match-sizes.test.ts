import { describe, it, expect } from "vitest";
import {
  cornersOf,
  DEFAULT_MATCH_OPTIONS,
  matchNotches,
  matchOutlines,
  notchesOn,
  pointOnB,
  withoutCorners,
  type Mark,
  type OutlineMatch,
} from "./match-sizes";
import type { Loop } from "./loops";
import { bboxOf, signedArea } from "./polygon";
import type { Point2D } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const loopOf = (points: Point2D[]): Loop => ({
  points,
  strokeIds: [],
  styleKeys: [],
  bridgedGaps: [],
  area: Math.abs(signedArea(points)),
  bbox: bboxOf(points),
});
/** A square with each side cut into steps of 20, so points lie along every stretch. */
const dense = (x: number, y: number, side: number): Point2D[] => {
  const pts: Point2D[] = [];
  const n = Math.round(side / 20);
  for (let i = 0; i < n; i++) pts.push(P(x + (side * i) / n, y));
  for (let i = 0; i < n; i++) pts.push(P(x + side, y + (side * i) / n));
  for (let i = 0; i < n; i++) pts.push(P(x + side - (side * i) / n, y + side));
  for (let i = 0; i < n; i++) pts.push(P(x, y + side - (side * i) / n));
  return pts;
};
const isMatch = (m: ReturnType<typeof matchOutlines>): m is OutlineMatch =>
  !("reason" in m);

describe("cornersOf", () => {
  it("finds the four corners of a square", () => {
    expect(cornersOf(dense(0, 0, 400))).toHaveLength(4);
  });

  it("doesn't count a small step in the line as a corner", () => {
    // A notch drawn as a step out of the top edge: out 10, along 8, back in 10.
    const edge = dense(0, 0, 400);
    const at = edge.findIndex((p) => p.x === 100 && p.y === 0);
    const outline = [
      ...edge.slice(0, at + 1),
      P(100, -10),
      P(108, -10),
      P(108, 0),
      ...edge.slice(at + 1),
    ];
    expect(
      cornersOf(outline, { ...DEFAULT_MATCH_OPTIONS, stepSide: 0 }).length
    ).toBeGreaterThan(4);
    expect(cornersOf(outline)).toHaveLength(4);
  });
});

describe("matchOutlines", () => {
  it("pairs the corners of two squares and the points between by share of length", () => {
    const m = matchOutlines(
      loopOf(dense(0, 0, 400)),
      loopOf(dense(-20, -20, 440))
    );
    expect(isMatch(m)).toBe(true);
    if (!isMatch(m)) return;
    // The first point of the small square (its top left) pairs with the large square's top left.
    const first = pointOnB(m, 0);
    expect(first.x).toBeCloseTo(-20);
    expect(first.y).toBeCloseTo(-20);
    // Half way along the small square's top is half way along the large one's.
    const half = pointOnB(m, 200);
    expect(half.x).toBeCloseTo(200);
    expect(half.y).toBeCloseTo(-20);
    // A quarter of the way down its right side.
    const down = pointOnB(m, 400 + 100);
    expect(down.x).toBeCloseTo(420);
    expect(down.y).toBeCloseTo(-20 + 110);
  });

  it("pairs points on a curve by their share of the length", () => {
    // A half-round piece: a straight bottom with corners at each end, and an arc over it.
    const piece = (r: number, cx: number, cy: number) => {
      const pts: Point2D[] = [];
      for (let k = 0; k <= 60; k++) {
        const a = Math.PI - (Math.PI * k) / 60;
        pts.push(P(cx + r * Math.cos(a), cy - r * Math.sin(a)));
      }
      return pts;
    };
    const small = piece(200, 0, 0);
    const big = piece(240, 0, 0);
    const m = matchOutlines(loopOf(small), loopOf(big));
    expect(isMatch(m)).toBe(true);
    if (!isMatch(m)) return;
    // The top of the arc, half way round it, pairs with the top of the other.
    const arc = Math.PI * 200;
    const top = pointOnB(m, arc / 2);
    expect(top.x).toBeCloseTo(0, 0);
    expect(top.y).toBeCloseTo(-240, 0);
  });

  it("leaves out a corner that's along the other outline, as in a jog in the line", () => {
    // A square, and the same with a notch-sized ledge in its right side.
    const ledge = [P(0, 0), P(400, 0), P(400, 150), P(380, 150), P(380, 400), P(0, 400)];
    const m = matchOutlines(loopOf(dense(0, 0, 400)), loopOf(ledge));
    expect(m).not.toHaveProperty("reason");
  });

  it("matches a square corner to a clipped one, at the middle of the clip", () => {
    // Trousers' front: 16 has square corners. 20's are clipped, and its crotch point is clipped to
    // two turns too gentle to be corners, so each size has corners the other doesn't.
    const size16 = [P(339, 224), P(1098, 206), P(1107, 994), P(321, 1041), P(270, 748), P(364, 701), P(386, 626), P(330, 566), P(328, 525)];
    const size20 = [
      P(353, 199), P(1136, 182), P(1152, 194), P(1160, 979), P(1148, 994), P(323, 1041), P(304, 1028),
      P(260, 765), P(269, 746), P(364, 701), P(384, 641), P(373, 621), P(330, 566), P(328, 525), P(338, 214),
    ];
    for (const b of [size20, [...size20].reverse(), [...size20.slice(1), size20[0]], [...size20.slice(14), ...size20.slice(0, 14)]]) {
      const m = matchOutlines(loopOf(size16), loopOf(b));
      expect(isMatch(m)).toBe(true);
      if (!isMatch(m)) return;
      // The top left corner goes to the middle of 20's clip there.
      const corner = pointOnB(m, 0);
      expect(corner.x).toBeCloseTo((338 + 353) / 2);
      expect(corner.y).toBeCloseTo((214 + 199) / 2);
    }
  });

  describe("a bodice whose dart moves further between sizes than it is wide", () => {
    // Neck, shoulder, armhole, the dart's two corners in the side seam, and the hem.
    const small = [P(0, 100), P(100, 0), P(400, 120), P(360, 300), P(370, 400), P(330, 430), P(330, 800), P(0, 800)];
    const large = [P(0, 40), P(110, -60), P(440, 60), P(400, 230), P(410, 330), P(370, 360), P(370, 800), P(0, 800)];
    /** Where on the large size each of the small size's corners goes. */
    const cornersOnLarge = (a: Point2D[], b: Point2D[]) => {
      const m = matchOutlines(loopOf(a), loopOf(b));
      if (!isMatch(m)) throw new Error(m.reason);
      let s = 0;
      return small.map((p, i) => {
        const to = pointOnB(m, s);
        s += Math.hypot(small[(i + 1) % small.length].x - p.x, small[(i + 1) % small.length].y - p.y);
        return to;
      });
    };

    it("pairs its corners in order", () => {
      cornersOnLarge(small, large).forEach((p, i) => {
        // (The armhole turns too gently at its middle to have a corner there.)
        if (i === 3) return;
        expect(p.x).toBeCloseTo(large[i].x);
        expect(p.y).toBeCloseTo(large[i].y);
      });
    });

    it("pairs the rest when one size's dart has a corner too gentle to be one", () => {
      const gentle = large.flatMap((p, i) => (i === 5 ? [P(385, 349), P(372, 375), P(370, 400)] : [p]));
      const to = cornersOnLarge(small, gentle);
      for (const i of [0, 1, 2, 6, 7]) {
        expect(to[i].x).toBeCloseTo(large[i].x);
        expect(to[i].y).toBeCloseTo(large[i].y);
      }
    });
  });

  it("gives a reason, not a guess, when the corner counts differ", () => {
    const triangle = [P(0, 0), P(400, 0), P(0, 400)];
    const m = matchOutlines(
      loopOf(dense(0, 0, 400)),
      loopOf(
        triangle.flatMap((p, i) => [
          p,
          P(
            (p.x + triangle[(i + 1) % 3].x) / 2,
            (p.y + triangle[(i + 1) % 3].y) / 2
          ),
        ])
      )
    );
    expect(m).toEqual({ reason: "corner-count", counts: [4, 3] });
  });

  it("matches outlines wound opposite ways", () => {
    const m = matchOutlines(
      loopOf(dense(0, 0, 400)),
      loopOf(dense(-20, -20, 440).reverse())
    );
    expect(isMatch(m)).toBe(true);
    if (!isMatch(m)) return;
    const half = pointOnB(m, 200);
    expect(half.x).toBeCloseTo(200);
    expect(half.y).toBeCloseTo(-20);
  });

  it("says when an outline has no corners", () => {
    const round = Array.from({ length: 72 }, (_, k) =>
      P(200 * Math.cos((k * Math.PI) / 36), 200 * Math.sin((k * Math.PI) / 36))
    );
    expect(matchOutlines(loopOf(round), loopOf(round))).toEqual({
      reason: "no-corners",
    });
  });
});

describe("matchNotches", () => {
  const mark = (id: string, size: number, a: Point2D, b: Point2D): Mark => ({
    id,
    size,
    points: [a, b],
    box: bboxOf([a, b]),
  });

  it("pairs notches by order within each stretch", () => {
    const small = loopOf(dense(0, 0, 400));
    const big = loopOf(dense(-20, -20, 440));
    const m = matchOutlines(small, big);
    if (!isMatch(m)) throw new Error("no match");
    // Two notches on the top of each, and one on the left of each.
    const marks = [
      mark("s1", 0, P(100, 0), P(100, 10)),
      mark("s2", 0, P(300, 0), P(300, 10)),
      mark("s3", 0, P(0, 200), P(10, 200)),
      mark("b1", 1, P(110, -20), P(110, -10)),
      mark("b2", 1, P(330, -20), P(330, -10)),
      mark("b3", 1, P(-20, 220), P(-10, 220)),
    ];
    const na = notchesOn(small, 0, marks);
    const nb = notchesOn(big, 1, marks);
    expect(na).toHaveLength(3);
    expect(nb).toHaveLength(3);
    const pairs = matchNotches(m, na, nb);
    expect(pairs).not.toBeNull();
    expect(new Set(pairs).size).toBe(3);
    // The first notch of a on the top pairs with the first on the big top.
    const topA = na.findIndex((p) => p.x === 100);
    expect(nb[pairs![topA]].x).toBe(110);
  });

  it("gives null when a stretch has a different number on each", () => {
    const small = loopOf(dense(0, 0, 400));
    const big = loopOf(dense(-20, -20, 440));
    const m = matchOutlines(small, big);
    if (!isMatch(m)) throw new Error("no match");
    expect(matchNotches(m, [P(100, 0), P(300, 0)], [P(110, -20)])).toBeNull();
  });
});

/** An outline with a tab drawn in its top edge: out 10, along 8 and back, starting that far along it. */
const withTab = (outline: Point2D[], from: number, out = -10): Point2D[] => {
  const top = outline[0].y;
  const at = outline.findIndex((p) => p.y === top && p.x >= from);
  const after = outline.findIndex((p) => p.y === top && p.x > from + 8);
  return [...outline.slice(0, at), P(from, top), P(from, top + out), P(from + 8, top + out), P(from + 8, top), ...outline.slice(after)];
};

describe("notches drawn in the outline", () => {
  it("finds a tab or a triangle, out of the piece or into it, and nothing on a plain outline", () => {
    expect(notchesOn(loopOf(dense(0, 0, 400)), 0, [])).toEqual([]);
    for (const out of [-10, 10]) expect(notchesOn(loopOf(withTab(dense(0, 0, 400), 110, out)), 0, [])).toEqual([P(114, 0)]);
    const triangle = dense(0, 0, 400).flatMap((p) => (p.x === 200 && p.y === 0 ? [P(195, 0), P(200, 9), P(205, 0)] : [p]));
    expect(notchesOn(loopOf(triangle), 0, [])).toEqual([P(200, 0)]);
  });

  it("finds both of a double notch", () => {
    expect(notchesOn(loopOf(withTab(withTab(dense(0, 0, 400), 110), 145)), 0, [])).toEqual([P(114, 0), P(149, 0)]);
  });

  it("doesn't take the end of a narrow strap, or a jog, for a notch", () => {
    const strap = [P(0, 0), P(200, 0), P(200, -60), P(215, -60), P(215, 0), P(400, 0), P(400, 400), P(0, 400)];
    expect(notchesOn(loopOf(strap), 0, [])).toEqual([]);
    const jog = [P(0, 0), P(200, 0), P(200, 10), P(400, 10), P(400, 400), P(0, 400)];
    expect(notchesOn(loopOf(jog), 0, [])).toEqual([]);
  });

  it("doesn't take a round label the outline goes round for a notch", () => {
    const round = Array.from({ length: 13 }, (_, k) => P(200 - 8 * Math.cos((Math.PI * k) / 12), -8 * Math.sin((Math.PI * k) / 12)));
    expect(notchesOn(loopOf(dense(0, 0, 400).flatMap((p) => (p.x === 200 && p.y === 0 ? round : [p]))), 0, [])).toEqual([]);
  });

  it("counts a notch once when it's drawn as a mark too", () => {
    const points = [P(114, 0), P(114, -10)];
    expect(notchesOn(loopOf(withTab(dense(0, 0, 400), 110)), 0, [{ id: "m", size: 0, points, box: bboxOf(points) }])).toHaveLength(1);
  });

  it("matches one with the same one of the other size, wherever it is along the edge", () => {
    const small = withTab(dense(0, 0, 400), 110);
    for (const big of [withTab(dense(-20, -20, 440), 150), withTab(dense(-20, -20, 440), 150).reverse()]) {
      const m = matchOutlines(loopOf(small), loopOf(big));
      if (!isMatch(m)) throw new Error("no match");
      const q = pointOnB(m, 110 + 10 + 4);
      expect(q.x).toBeCloseTo(154, 6);
      expect(q.y).toBeCloseTo(-30, 6);
    }
  });

  it("matches the outlines without them when one size has more, or they're on other sides", () => {
    const plain = matchOutlines(loopOf(dense(0, 0, 400)), loopOf(withTab(dense(-20, -20, 440), 150)));
    const other = matchOutlines(loopOf(withTab(dense(0, 0, 400), 110, 10)), loopOf(withTab(dense(-20, -20, 440), 150)));
    for (const m of [plain, other]) {
      if (!isMatch(m)) throw new Error("no match");
      expect(m.a.corners).not.toContain(110);
    }
  });
});

describe("withoutCorners", () => {
  const mark = (id: string, points: Point2D[]): Mark => ({ id, size: 0, points, box: bboxOf(points) });
  const kept = (points: Point2D[], outline: Point2D[]) => withoutCorners([mark("m", points)], [loopOf(outline)]).length === 1;

  it("leaves out a corner drawn on its own, where the outline goes round it or cuts across", () => {
    const corner = [P(394, 0), P(400, 0), P(400, 6)];
    expect(kept(corner, dense(0, 0, 400))).toBe(false);
    expect(kept(corner, dense(0, 0, 400).flatMap((p) => (p.x === 400 && p.y === 0 ? [P(394, 0), P(400, 6)] : [p])))).toBe(false);
  });

  it("keeps a notch at a corner or along an edge, even one that runs along the outline as well as across it", () => {
    expect(kept([P(400, 0), P(394, 6)], dense(0, 0, 400))).toBe(true);
    expect(kept([P(200, 0), P(200, 12)], dense(0, 0, 400))).toBe(true);
    expect(kept([P(197, 0), P(200, 0), P(200, 3)], dense(0, 0, 400))).toBe(true);
  });

  it("keeps a part of a notch that's drawn in another outline", () => {
    expect(kept([P(110, -4), P(110, -10), P(114, -10)], withTab(dense(0, 0, 400), 110))).toBe(true);
  });
});
