import { describe, expect, it } from "vitest";
import { offsetPath, type EditLine } from "./geometry";

function poly(pts: Array<[number, number]>, closed = true): EditLine[] {
  const lines: EditLine[] = [];
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    lines.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
  }
  return lines;
}

/** Perpendicular distance from point P to the infinite line through AB. */
function distToLine(px: number, py: number, l: EditLine): number {
  const dx = l.x2 - l.x1;
  const dy = l.y2 - l.y1;
  return Math.abs((px - l.x1) * dy - (py - l.y1) * dx) / Math.hypot(dx, dy);
}

/** Ray-casting point-in-polygon for closed EditLine loops. */
function pointInLines(px: number, py: number, lines: EditLine[]): boolean {
  let inside = false;
  for (const l of lines) {
    const yi = l.y1 > py;
    const yj = l.y2 > py;
    if (yi !== yj) {
      const xHit = ((l.x2 - l.x1) * (py - l.y1)) / (l.y2 - l.y1) + l.x1;
      if (px < xHit) inside = !inside;
    }
  }
  return inside;
}

describe("offsetPath", () => {
  it("offsets a 100x100 square by 10 with 4 lines and exact corners", () => {
    const sq = poly([[0, 0], [100, 0], [100, 100], [0, 100]]);
    const out = offsetPath(sq, 10, true);
    expect(out).toHaveLength(4);
    expect(out[0]).toMatchObject({ x1: -10, y1: -10, x2: 110, y2: -10 });
    expect(out[1]).toMatchObject({ x1: 110, y1: -10, x2: 110, y2: 110 });
    expect(out[2]).toMatchObject({ x1: 110, y1: 110, x2: -10, y2: 110 });
    expect(out[3]).toMatchObject({ x1: -10, y1: 110, x2: -10, y2: -10 });
  });

  it.each([
    ["CCW", [[0, 0], [200, 0], [200, 70]] as Array<[number, number]>],
    ["CW", [[0, 0], [200, 70], [200, 0]] as Array<[number, number]>],
  ])("cuts a sharp triangle corner square without narrowing sides (%s)", (_winding, pts) => {
    const tri = poly(pts);
    const out = offsetPath(tri, 10, true);

    // 3 sides + 1 cut line at A(0, 0)
    expect(out).toHaveLength(4);

    // Identify the 3 side-offset lines (one per original side, matching direction)
    const sideLines = tri.map((side) => {
      const sdx = side.x2 - side.x1;
      const sdy = side.y2 - side.y1;
      const slen = Math.hypot(sdx, sdy);
      return out.find((o) => {
        const odx = o.x2 - o.x1;
        const ody = o.y2 - o.y1;
        const olen = Math.hypot(odx, ody);
        return Math.abs((sdx * odx + sdy * ody) / (slen * olen) - 1) < 1e-6;
      });
    });
    for (let i = 0; i < 3; i++) {
      const o = sideLines[i]!;
      expect(o).toBeDefined();
      expect(distToLine(o.x1, o.y1, tri[i])).toBeCloseTo(10, 6);
      expect(distToLine(o.x2, o.y2, tri[i])).toBeCloseTo(10, 6);
    }

    // The extra cut line is at distance 2.5 * 10 = 25 from A(0, 0) along the bisector
    const cutLine = out.find((o) => !sideLines.includes(o))!;
    expect(cutLine).toBeDefined();
    // Both ends of the cut line lie on the line perpendicular to the bisector at distance 25 from A
    const ab = [200, 0];
    const ac = [200, 70];
    const uAB = [ab[0] / Math.hypot(...ab), ab[1] / Math.hypot(...ab)];
    const uAC = [ac[0] / Math.hypot(...ac), ac[1] / Math.hypot(...ac)];
    // Bisector pointing outward from A is -(uAB + uAC) normalized
    const bx = -(uAB[0] + uAC[0]);
    const by = -(uAB[1] + uAC[1]);
    const blen = Math.hypot(bx, by);
    const ux = bx / blen;
    const uy = by / blen;
    expect(cutLine.x1 * ux + cutLine.y1 * uy).toBeCloseTo(25, 6);
    expect(cutLine.x2 * ux + cutLine.y2 * uy).toBeCloseTo(25, 6);

    // Result contains all three original corners (allowance is on the outside)
    for (const [x, y] of pts) {
      expect(pointInLines(x, y, out)).toBe(true);
    }
  });

  it("supports per-side distances on the sharp triangle", () => {
    const tri = poly([[0, 0], [200, 0], [200, 70]]);
    const dists = [10, 20, 10];
    const out = offsetPath(tri, dists, true);

    expect(out).toHaveLength(4);
    for (let i = 0; i < 3; i++) {
      const sdx = tri[i].x2 - tri[i].x1;
      const sdy = tri[i].y2 - tri[i].y1;
      const slen = Math.hypot(sdx, sdy);
      const o = out.find((line) => {
        const odx = line.x2 - line.x1;
        const ody = line.y2 - line.y1;
        const olen = Math.hypot(odx, ody);
        return Math.abs((sdx * odx + sdy * ody) / (slen * olen) - 1) < 1e-6;
      })!;
      expect(o).toBeDefined();
      expect(distToLine(o.x1, o.y1, tri[i])).toBeCloseTo(dists[i], 6);
      expect(distToLine(o.x2, o.y2, tri[i])).toBeCloseTo(dists[i], 6);
    }
  });

  it("keeps the raw miter at concave corners (L-shape)", () => {
    const lShape = poly([
      [0, 0],
      [100, 0],
      [100, 40],
      [40, 40],
      [40, 100],
      [0, 100],
    ]);
    const out = offsetPath(lShape, 10, true);
    expect(out).toHaveLength(6);
    // Inside corner at (40, 40) moves to (50, 50)
    expect(out[2].x2).toBeCloseTo(50, 6);
    expect(out[2].y2).toBeCloseTo(50, 6);
    expect(out[3].x1).toBeCloseTo(50, 6);
    expect(out[3].y1).toBeCloseTo(50, 6);
  });

  it("cuts a sharp turn square in an open polyline while keeping its ends", () => {
    // Two sides meeting at (0, 0) with a ~19 deg angle
    const open = poly([[200, 0], [0, 0], [200, 70]], false);
    const out = offsetPath(open, 10, false);
    expect(out).toHaveLength(3);
    // First end (200, 0) offset by 10 along normal (0, 1) -> (200, 10) or (200, -10)
    expect(distToLine(out[0].x1, out[0].y1, open[0])).toBeCloseTo(10, 6);
    expect(distToLine(out[0].x2, out[0].y2, open[0])).toBeCloseTo(10, 6);
    expect(distToLine(out[2].x1, out[2].y1, open[1])).toBeCloseTo(10, 6);
    expect(distToLine(out[2].x2, out[2].y2, open[1])).toBeCloseTo(10, 6);
    // Middle segment is the square cut at (0, 0)
    expect(out[1].x1).toBeCloseTo(out[0].x2, 6);
    expect(out[1].y1).toBeCloseTo(out[0].y2, 6);
    expect(out[1].x2).toBeCloseTo(out[2].x1, 6);
    expect(out[1].y2).toBeCloseTo(out[2].y1, 6);
  });

  it("avoids spikes and bow-tie inversions on close nearly-collinear nodes with differing allowances", () => {
    // Top side split into two nearly-collinear segments with a tiny 3px micro-segment between close nodes
    const shape = poly([
      [0, 0],
      [98, 0],
      [101, 0.15],
      [200, 0],
      [200, 100],
      [0, 100],
    ]);
    const out = offsetPath(shape, [48, 24, 48, 24, 24, 24], true);
    for (const seg of out) {
      expect(seg.x1).toBeGreaterThanOrEqual(-40);
      expect(seg.x1).toBeLessThanOrEqual(240);
      expect(seg.y1).toBeGreaterThanOrEqual(-60);
      expect(seg.y1).toBeLessThanOrEqual(140);
      expect(seg.x2).toBeGreaterThanOrEqual(-40);
      expect(seg.x2).toBeLessThanOrEqual(240);
      expect(seg.y2).toBeGreaterThanOrEqual(-60);
      expect(seg.y2).toBeLessThanOrEqual(140);
    }

    // Concave shallow bend with close nodes and differing allowances stays bounded (no bow-tie)
    const concaveClose = poly([
      [0, 0],
      [98, 0],
      [102, -0.4],
      [200, 0],
      [200, 100],
      [0, 100],
    ]);
    const outConcave = offsetPath(concaveClose, [48, 48, 12, 24, 24, 24], true);
    for (const seg of outConcave) {
      expect(Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1)).toBeLessThan(260);
    }
  });
});

describe("offsetPath on curves", () => {
  type Pt = { x: number; y: number };
  const at = (l: EditLine, t: number): Pt => {
    if (l.cx1 === undefined) return { x: l.x1 + (l.x2 - l.x1) * t, y: l.y1 + (l.y2 - l.y1) * t };
    const m = 1 - t;
    const f = (a: number, b: number, c: number, d: number) => m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * c + t * t * t * d;
    return { x: f(l.x1, l.cx1, l.cx2!, l.x2), y: f(l.y1, l.cy1!, l.cy2!, l.y2) };
  };
  const dense = (lines: EditLine[], n = 400) => lines.flatMap((l) => Array.from({ length: n }, (_, i) => at(l, i / n)));
  /** Where the line turns by more than 5°: a corner is mitred, so it isn't `d` from the line there. */
  const cornersOf = (src: EditLine[]): Pt[] =>
    src.flatMap((l, i) => {
      const dir = (line: EditLine, t: number) => {
        const a = at(line, Math.max(0, t - 1e-4));
        const b = at(line, Math.min(1, t + 1e-4));
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
      };
      const a = dir(l, 1);
      const b = dir(src[(i + 1) % src.length], 0);
      return a.x * b.x + a.y * b.y < Math.cos((5 * Math.PI) / 180) ? [{ x: l.x2, y: l.y2 }] : [];
    });
  /** How far the offset strays from `d` away from the original line and its corners, at its worst. */
  const worstError = (src: EditLine[], out: EditLine[], d: number) => {
    const ref = dense(src, 800);
    const corners = cornersOf(src);
    let worst = 0;
    for (const p of dense(out, 60)) {
      if (corners.some((c) => Math.hypot(p.x - c.x, p.y - c.y) < 2.2 * Math.abs(d))) continue;
      let best = Infinity;
      for (const q of ref) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
      worst = Math.max(worst, Math.abs(best - Math.abs(d)));
    }
    return worst;
  };
  const K = 0.5523;
  /** A rectangle with round corners of radius r. */
  const rounded = (w: number, h: number, r: number): EditLine[] => [
    { x1: r, y1: 0, x2: w - r, y2: 0 },
    { x1: w - r, y1: 0, x2: w, y2: r, cx1: w - r + K * r, cy1: 0, cx2: w, cy2: r - K * r },
    { x1: w, y1: r, x2: w, y2: h - r },
    { x1: w, y1: h - r, x2: w - r, y2: h, cx1: w, cy1: h - r + K * r, cx2: w - r + K * r, cy2: h },
    { x1: w - r, y1: h, x2: r, y2: h },
    { x1: r, y1: h, x2: 0, y2: h - r, cx1: r - K * r, cy1: h, cx2: 0, cy2: h - r + K * r },
    { x1: 0, y1: h - r, x2: 0, y2: r },
    { x1: 0, y1: r, x2: r, y2: 0, cx1: 0, cy1: r - K * r, cx2: r - K * r, cy2: 0 },
  ];
  /** A long strip with a tight, lopsided end (like a facing). */
  const strip: EditLine[] = [
    { x1: 0, y1: 400, x2: 20, y2: 60, cx1: 5, cy1: 250, cx2: 0, cy2: 150 },
    { x1: 20, y1: 60, x2: 90, y2: 0, cx1: 20, cy1: 20, cx2: 55, cy2: 0 },
    { x1: 90, y1: 0, x2: 110, y2: 400, cx1: 125, cy1: 60, cx2: 115, cy2: 250 },
    { x1: 110, y1: 400, x2: 0, y2: 400 },
  ];

  it("keeps the allowance the same width round a rounded corner", () => {
    const src = rounded(300, 200, 40);
    for (const d of [48, -20]) expect(worstError(src, offsetPath(src, d, true), d)).toBeLessThan(0.5);
  });

  it("keeps the allowance the same width round a tight lopsided end", () => {
    for (const d of [48, -48]) expect(worstError(strip, offsetPath(strip, d, true), d)).toBeLessThan(0.5);
  });

  it("keeps the allowance the same width along a single open curve", () => {
    const arc = [rounded(300, 200, 100)[1]];
    expect(worstError(arc, offsetPath(arc, 48, false), 48)).toBeLessThan(0.5);
  });
});
