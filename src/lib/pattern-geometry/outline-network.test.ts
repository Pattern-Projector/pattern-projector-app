import { describe, it, expect } from "vitest";
import { findOutlines } from "./outline-network";
import { parsePathSubpaths } from "./svg-path";
import { IDENTITY_MATRIX, type Point2D, type Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, pts: Point2D[], styleKey = "cut", extra: Partial<Stroke> = {}): Stroke => ({
  id,
  styleKey,
  polylines: [{ points: pts, closed: false }],
  ...extra,
});

describe("findOutlines", () => {
  it("makes a rectangle from four lines drawn in mixed directions", () => {
    const { loops, openChains } = findOutlines([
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

  it("goes all the way round where a second neckline starts beside the first", () => {
    const { loops } = findOutlines([
      line("shoulder", [P(0, 40), P(281.5, 13.7), P(292.3, 9.8), P(296.1, 20.7)]),
      line("neck start", [P(299.7, 31.4), P(301.9, 37.7)]),
      line("neck", [P(303.7, 43), P(313, 70.2), P(325.3, 100.5), P(347.4, 138.4), P(377.2, 171.4), P(419.7, 200.5), P(470.3, 218.2), P(577.1, 225.9)]),
      line("neck end", [P(582.8, 225.9), P(594.4, 225.9), P(594.4, 237.5)]),
      line("body", [P(594.4, 243), P(594.4, 900), P(0, 900), P(0, 40)]),
      // Dashes a hair to one side of the first neckline's, where they start.
      line("lower start", [P(301.5, 35.5), P(302.6, 47)]),
      line("lower next", [P(303.7, 58.5), P(304.4, 65.4)]),
      line("lower neck", [P(305, 71.2), P(311.9, 130.1), P(321.9, 191.7), P(363.1, 338.6), P(436.3, 467.3), P(503.4, 531.5), P(580.7, 587.2), P(594.4, 596.9)]),
    ]);
    const [outline] = [...loops].sort((a, b) => b.area - a.area);
    expect(outline.strokeIds.sort()).toEqual(["body", "neck", "neck end", "neck start", "shoulder"]);
    expect(outline.bbox).toEqual({ minX: 0, minY: 9.8, maxX: 594.4, maxY: 900 });
  });

  it("keeps closed paths as they are", () => {
    const { loops } = findOutlines([
      { id: "sq", styleKey: "cut", polylines: [{ points: [P(0, 0), P(100, 0), P(100, 100), P(0, 100), P(0, 0)], closed: true }] },
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].points).toHaveLength(4);
    expect(loops[0].area).toBe(10000);
  });

  it("bridges a short gap between lines heading at each other, and reports it", () => {
    const { loops } = findOutlines([
      line("top", [P(0, 0), P(90, 0)]),
      line("top2", [P(105, 0), P(200, 0)]), // 15pt gap, straight on
      line("rest", [P(200, 0), P(200, 300), P(0, 300), P(0, 0)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].bridgedGaps).toHaveLength(1);
    expect(loops[0].bridgedGaps[0].length).toBeCloseTo(15);
  });

  it("bridges a corner drawn with a gap in it", () => {
    // Each side stops 8pt short of the corner, so the gap runs across it.
    const { loops, openChains } = findOutlines([
      line("top", [P(0, 0), P(192, 0)]),
      line("right", [P(200, 8), P(200, 192)]),
      line("bottom", [P(192, 200), P(8, 200)]),
      line("left", [P(0, 192), P(0, 8)]),
    ]);
    expect(openChains).toHaveLength(0);
    expect(loops).toHaveLength(1);
    expect(loops[0].bridgedGaps.length).toBeGreaterThan(0);
  });

  it("bridges a square corner whose lines stop short of the point", () => {
    // Each line runs on straight toward the next one's end, which is where the corner would be.
    const { loops, openChains } = findOutlines([
      line("top", [P(0, 0), P(195, 0)]),
      line("right", [P(200, 0), P(200, 195)]),
      line("bottom", [P(200, 200), P(5, 200)]),
      line("left", [P(0, 200), P(0, 5)]),
    ]);
    expect(openChains).toHaveLength(0);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeGreaterThan(38000);
  });

  it("closes the outline that comes all the way round after backing out of a wrong turn", () => {
    // A line near the top right corner leads off into the open; the right side, a little further
    // off, carries on. The last side stops short of where the outline began.
    const { loops, openChains } = findOutlines([
      line("top", [P(0, 0), P(194, 0)]),
      line("wrong", [P(197, 4), P(257, 84)]),
      line("right", [P(200, 10), P(200, 190)]),
      line("bottom", [P(194, 200), P(6, 200)]),
      line("left", [P(0, 190), P(0, 10)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeGreaterThan(36000);
    expect(openChains.map((c) => c.strokeIds)).toEqual([["wrong"]]);
  });

  it("closes the outline when a short line leaves it at a corner", () => {
    // A line running on from the top left corner into the piece goes nowhere: the outline carries on round.
    const { loops } = findOutlines([
      line("top", [P(0, 0), P(200, 0)]),
      line("right", [P(200, 0), P(200, 200)]),
      line("bottom", [P(200, 200), P(0, 200)]),
      line("left", [P(0, 200), P(0, 0)]),
      line("spur", [P(0, 0), P(40, 40)]),
    ]);
    expect(loops.some((l) => l.area > 39000)).toBe(true);
  });

  it("doesn't bridge a gap to a line heading elsewhere", () => {
    const { loops, openChains } = findOutlines([
      line("a", [P(0, 0), P(100, 0)]),
      line("b", [P(110, 10), P(110, 200)]), // starts 10pt off, at a right angle
    ]);
    expect(loops).toHaveLength(0);
    expect(openChains).toHaveLength(2);
  });

  it("closes an outline that stops a little short, and reports the gap", () => {
    // 30pt short of closing.
    const { loops } = findOutlines([line("u", [P(0, 30), P(0, 300), P(300, 300), P(300, 0), P(0, 0)])]);
    expect(loops).toHaveLength(1);
    expect(loops[0].bridgedGaps).toHaveLength(1);
    expect(loops[0].bridgedGaps[0].length).toBeCloseTo(30);
  });

  it("leaves a shape that's far from closed open", () => {
    const { loops, openChains } = findOutlines([line("l", [P(0, 0), P(300, 0), P(300, 300)])]);
    expect(loops).toHaveLength(0);
    expect(openChains).toHaveLength(1);
  });

  describe("a wide gap between the two ends of a line", () => {
    it("isn't closed at a dart's opening, straight or bent", () => {
      expect(findOutlines([line("dart", [P(0, 0), P(20, 300), P(40, 0)])]).loops).toHaveLength(0);
      expect(findOutlines([line("bent", [P(0, 0), P(8, 150), P(20, 300), P(32, 150), P(40, 0)])]).loops).toHaveLength(0);
    });

    it("is closed at the end of a strip", () => {
      const { loops } = findOutlines([line("strip", [P(0, 0), P(600, 0), P(600, 40), P(0, 40)])]);
      expect(loops).toHaveLength(1);
      expect(loops[0].bridgedGaps.map((g) => g.length)).toEqual([40]);
    });

    it("is closed in the side of a piece", () => {
      expect(findOutlines([line("piece", [P(180, 0), P(0, 0), P(0, 300), P(400, 300), P(400, 0), P(220, 0)])]).loops).toHaveLength(1);
    });

    it("is left open where it's too much of the way round", () => {
      expect(findOutlines([line("short strip", [P(0, 0), P(180, 0), P(180, 40), P(0, 40)])]).loops).toHaveLength(0);
    });
  });

  it("drops the doubled-up bit where tiled pages overlap", () => {
    // A 400 × 200 rectangle printed over two pages that overlap by 36pt (x 182–218).
    const { loops } = findOutlines([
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
    const { loops, openChains } = findOutlines([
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
    const { loops } = findOutlines([...rect("a", 0), ...rect("b", 300)]);
    expect(loops).toHaveLength(2);
    expect(loops.map((l) => l.area)).toEqual([15000, 15000]);
  });

  it("follows a curved outline split into several strokes", () => {
    const arc = (from: number, to: number) => {
      const pts: Point2D[] = [];
      for (let a = from; a <= to + 1e-9; a += Math.PI / 32) pts.push(P(200 + 150 * Math.cos(a), 200 + 150 * Math.sin(a)));
      return pts;
    };
    const { loops } = findOutlines([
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
    const { loops } = findOutlines([{ id: "p", styleKey: "cut", polylines: [...sub, { points: [P(0, 200), P(0, 0)], closed: false }] }]);
    expect(loops).toHaveLength(1);
  });
});

describe("findOutlines, where following one line at a time goes wrong", () => {
  it("keeps a piece whole when a line inside it meets the outline at both ends", () => {
    // A pocket line across the piece, from the left side to the right, drawn as part of the size.
    const { loops } = findOutlines([
      line("left", [P(0, 0), P(0, 400)]),
      line("top", [P(0, 0), P(200, 0)]),
      line("right", [P(200, 0), P(200, 400)]),
      line("bottom", [P(200, 400), P(0, 400)]),
      line("pocket", [P(0, 150), P(200, 150)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeCloseTo(80000);
  });

  describe("a line down the middle drawn twice, each half's hem turning up it", () => {
    /** Two halves meeting at x = 0, `left` and `right` wide, with their tops at these heights at the middle and the sides. */
    const halves = (left: number, right: number, [middleLeft, middleRight]: [number, number], side = 0) => [
      line("leftTop", [P(-left, side), P(0, middleLeft)]),
      line("rightTop", [P(0, middleRight), P(right, side)]),
      line("leftHem", [P(0, middleLeft), P(0, 400), P(-left, 400)]),
      line("rightHem", [P(right, 400), P(0, 400), P(0, middleRight)]),
      line("leftSide", [P(-left, side), P(-left, 400)]),
      line("rightSide", [P(right, side), P(right, 400)]),
    ];

    it.each([
      ["left", 220, 200],
      ["right", 200, 220],
    ])("keeps the piece whole when the %s half is longer", (_, left, right) => {
      const { loops } = findOutlines(halves(left, right, [0, 0]));
      expect(loops.map((l) => Math.round(l.area))).toEqual([(left + right) * 400]);
    });

    it("doesn't join two pieces drawn edge to edge, with corners where they meet", () => {
      const strokes = halves(200, 220, [0, 0], 150);
      const { loops } = findOutlines(strokes);
      expect(loops.every((l) => l.bbox.minX >= -1 || l.bbox.maxX <= 1)).toBe(true);
    });
  });

  it("closes the outline when its sides run on past the corners", () => {
    const { loops, openChains } = findOutlines([
      line("top", [P(-20, 0), P(220, 0)]),
      line("right", [P(200, -20), P(200, 320)]),
      line("bottom", [P(220, 300), P(-20, 300)]),
      line("left", [P(0, 320), P(0, -20)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeCloseTo(60000);
    expect(openChains.length).toBeGreaterThan(0);
  });

  it("finds two outlines that touch at a corner", () => {
    const { loops } = findOutlines([
      line("a", [P(0, 0), P(100, 0), P(100, 100), P(0, 100), P(0, 0)]),
      line("b", [P(100, 100), P(200, 100), P(200, 200), P(100, 200), P(100, 100)]),
    ]);
    expect(loops).toHaveLength(2);
    expect(loops.map((l) => l.area)).toEqual([10000, 10000]);
  });

  it("keeps two pieces drawn overlapping apart", () => {
    const { loops } = findOutlines([
      line("a", [P(0, 0), P(300, 0), P(300, 200), P(0, 200), P(0, 0)]),
      line("b", [P(200, 100), P(500, 100), P(500, 300), P(200, 300), P(200, 100)]),
    ]);
    expect(loops.map((l) => Math.round(l.area)).sort()).toEqual([60000, 60000]);
  });

  it("keeps a piece whole where a grid of lines runs through it", () => {
    const grid: Stroke[] = [];
    for (let k = 0; k <= 4; k++) {
      grid.push(line(`h${k}`, [P(0, k * 100), P(400, k * 100)]));
      grid.push(line(`v${k}`, [P(k * 100, 0), P(k * 100, 400)]));
    }
    const piece = line("piece", [P(50, 50), P(250, 70), P(330, 330), P(60, 300), P(50, 50)]);
    const { loops } = findOutlines([...grid, piece]);
    expect(loops.some((l) => l.strokeIds.length === 1 && l.strokeIds[0] === "piece")).toBe(true);
  });

  it("leaves a grid of lines that cross as one outline round it", () => {
    const grid: Stroke[] = [];
    for (let k = 0; k <= 3; k++) {
      grid.push(line(`h${k}`, [P(0, k * 100), P(300, k * 100)]));
      grid.push(line(`v${k}`, [P(k * 100, 0), P(k * 100, 300)]));
    }
    const { loops } = findOutlines(grid);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeCloseTo(90000);
  });

  describe("where notches break an outline drawn in dashes", () => {
    /**
     * A square with two notches down its right side, and a line across it lower down that the outline
     * mustn't stop at. `notch` has the lines at a notch from where it is on the side, and the side
     * has a gap there from `above` to `below` it.
     */
    const whole = (above: number, below: number, notch: [number, number][][]) => {
      const ys = [100, 200];
      const stops = [0, ...ys.flatMap((y) => [y + above, y + below]), 400];
      const { loops } = findOutlines([
        line("top", [P(300, 0), P(0, 0), P(0, 400), P(300, 400)]),
        line("across", [P(0, 300), P(300, 300)]),
        ...[0, 2, 4].map((i) => line(`side${i}`, [P(300, stops[i]), P(300, stops[i + 1])])),
        ...ys.flatMap((y) => notch.map((pts, n) => line(`notch${y}-${n}`, pts.map(([dx, dy]) => P(300 + dx, y + dy))))),
      ]);
      return Math.max(...loops.map((l) => l.area)) / (300 * 400);
    };

    it("finds the whole outline past a notch line in dashes", () => {
      const dash = [[0, -1.2], [0, -0.2], [-1, -0.1], [0, -0.2], [0, 0.8]] as [number, number][];
      expect(whole(-2.2, 6.9, [dash, [[-4.2, -0.1], [-7.9, 0]], [[-13.8, 0.1], [-10, 0]], [[-8.4, 0], [-16.4, 0.1]], [[-9.5, 0], [-1.5, -0.1]]])).toBeGreaterThan(0.95);
    });

    it("finds it where the side runs in along the notch and back", () => {
      const strokes = [
        [[-5.3, -14.3], [-3.4, -8.4]],
        [[-2.8, -6.4], [-2.3, -4.8], [-1.7, -3.4], [0, 0], [-6.5, 2.7], [0, 0], [4, 5.8]],
        [[-7, 2.8], [-9.4, 3.8]],
        [[-9.7, 4], [-7.3, 3]],
        [[6.3, 9.2], [8.7, 12.6], [21.2, 25]],
        [[0, 0], [-16.7, 6.8]],
        // The rest of the piece.
        [[-5.6, -15.4], [-5.6, -300], [-300, -300], [-300, 300], [21.2, 300], [21.2, 25]],
      ].map((pts, i) => line(`${i}`, pts.map(([x, y]) => P(x, y))));
      const { loops } = findOutlines(strokes);
      expect(Math.max(...loops.map((l) => l.area))).toBeGreaterThan(0.95 * 300 * 600);
    });

    it("finds it round a V-shaped notch whose lines stop short of the tip", () => {
      expect(whole(0, 24.4, [[[-5.8, 3.2], [-18.2, 5.2]], [[-17.1, 9.1], [-8, 17.8]]])).toBeGreaterThan(0.95);
    });
  });

  it("leaves a notch drawn across the outline out of it", () => {
    const { loops } = findOutlines([
      line("box", [P(0, 0), P(200, 0), P(200, 200), P(0, 200), P(0, 0)]),
      line("notch", [P(100, -6), P(100, 6)]),
    ]);
    expect(loops).toHaveLength(1);
    expect(loops[0].area).toBeCloseTo(40000);
  });

  describe("a narrow dart", () => {
    // Open at the top edge, 20 wide and 300 deep: its sides are as close as a line drawn twice for the last 90.
    const point = P(150, 300);
    const at = (x: number, y: number) => P(point.x + (x * (300 - y)) / 300, y);
    const body = line("body", [P(140, 0), P(0, 0), P(0, 500), P(300, 500), P(300, 0), P(160, 0)]);
    const reaches = (points: readonly Point2D[]) => Math.max(...points.filter((p) => p.x > 100 && p.x < 200 && p.y < 400).map((p) => p.y));

    it("is followed right to its point, not cut short where its sides get close", () => {
      const { loops } = findOutlines([body, line("left", [P(140, 0), point]), line("right", [P(160, 0), point])]);
      expect(loops).toHaveLength(1);
      expect(reaches(loops[0].points)).toBeCloseTo(300);
      expect(loops[0].strokeIds.sort()).toEqual(["body", "left", "right"]);
    });

    it("is followed round its tip when that's drawn on its own", () => {
      const { loops } = findOutlines([
        body,
        line("left", [P(140, 0), at(-10, 258)]),
        line("right", [P(160, 0), at(10, 258)]),
        line("tip", [at(-10, 262), point, at(10, 262)]),
      ]);
      const [outline] = [...loops].sort((a, b) => b.area - a.area);
      expect(reaches(outline.points)).toBeCloseTo(300);
      expect(outline.strokeIds.sort()).toEqual(["body", "left", "right", "tip"]);
    });

    it("is followed round its tip when the outline leaves one side before its end", () => {
      const { loops } = findOutlines([
        body,
        line("left", [P(140, 0), at(-10, 270)]),
        line("right", [P(160, 0), at(10, 250)]),
        line("dash", [at(10, 256), at(10, 271)]),
        line("tip", [at(-10, 276), point, at(10, 276)]),
      ]);
      const [outline] = [...loops].sort((a, b) => b.area - a.area);
      expect(reaches(outline.points)).toBeCloseTo(300);
      expect(outline.strokeIds.sort()).toEqual(["body", "dash", "left", "right", "tip"]);
    });

    it("is followed round a tiny tip drawn as a closed sliver", () => {
      const { loops } = findOutlines([
        body,
        line("left", [P(140, 0), at(-10, 290)]),
        line("right", [P(160, 0), at(10, 290)]),
        { ...line("tip", []), polylines: [{ points: [at(-10, 295), point, at(10, 295), at(-10, 295)], closed: true }] },
      ]);
      const [outline] = [...loops].sort((a, b) => b.area - a.area);
      expect(reaches(outline.points)).toBeCloseTo(300);
      expect(outline.strokeIds).toContain("tip");
    });

    it("still counts a line drawn twice, a hair apart, once", () => {
      const { loops } = findOutlines([
        line("square", [P(0, 0), P(300, 0), P(300, 300), P(0, 300), P(0, 0)]),
        line("again", [P(3, 100), P(4, 250)]),
      ]);
      expect(loops).toHaveLength(1);
      expect(loops[0].strokeIds).toEqual(["square"]);
    });
  });
});
