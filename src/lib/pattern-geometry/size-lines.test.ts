import { describe, it, expect } from "vitest";
import { blendPiece, levelValue, markingsToKeep, sizeMixer, type SizedOutline } from "./blend-sizes";
import { DEFAULT_MATCH_OPTIONS } from "./match-sizes";
import { bboxOf, signedArea } from "./polygon";
import { blendLine, planLines, type SizedLine } from "./size-lines";
import type { Point2D } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const outlineOf = (size: number, points: Point2D[]): SizedOutline => ({
  size,
  loop: { points, strokeIds: [], styleKeys: [], bridgedGaps: [], area: Math.abs(signedArea(points)), bbox: bboxOf(points) },
});
const line = (id: string, size: number, ...points: Point2D[]): SizedLine => {
  const b = bboxOf(points);
  return { id, size, points, centre: P((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2) };
};

// A bodice in two sizes with a dart in its side: its legs go from the tip to the two corners in the side seam.
const small = [P(0, 100), P(100, 0), P(400, 120), P(370, 400), P(330, 430), P(330, 800), P(0, 800)];
const large = [P(0, 40), P(110, -60), P(440, 60), P(410, 330), P(370, 360), P(370, 800), P(0, 800)];
const outlines = [outlineOf(0, small), outlineOf(1, large)];
const legs = [
  line("small upper", 0, P(150, 340), P(370, 400)),
  line("small lower", 0, P(330, 430), P(150, 340)),
  line("large upper", 1, P(160, 270), P(410, 330)),
  line("large lower", 1, P(160, 270), P(370, 360)),
];
const both = new Set([0, 1]);

describe("lines inside a piece blended between sizes", () => {
  it("blends a dart's legs from every size's, meeting at the tip and ending on the outline's corners", () => {
    const plan = planLines(outlines, legs, both, DEFAULT_MATCH_OPTIONS);
    expect(plan.blended.map((l) => l.id).sort()).toEqual(["large lower", "large upper"]);
    expect(plan.kept).toEqual([]);
    // The change between sizes falls right across the dart, either way round.
    for (const [top, bottom] of [[0, 1], [1, 0]]) {
      const value = (p: Point2D) => levelValue([{ along: 200, size: top }, { along: 500, size: bottom }], p.y);
      const piece = blendPiece(outlines, value);
      if (!("outline" in piece)) throw new Error("no match");
      const [a, b] = plan.blended.map((l) => blendLine(l, sizeMixer([0, 1], value), piece.outline));
      expect(Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y)).toBeLessThan(1e-6);
      for (const leg of [a, b]) {
        const end = leg[leg.length - 1];
        expect(piece.outline.some((p) => Math.hypot(p.x - end.x, p.y - end.y) < 1e-6)).toBe(true);
      }
    }
  });

  it("gives back a size's own legs where the piece is all that size", () => {
    const plan = planLines(outlines, legs, both, DEFAULT_MATCH_OPTIONS);
    const upper = plan.blended.find((l) => l.id === "large upper")!;
    expect(blendLine(upper, sizeMixer([0, 1], () => 0), small)).toEqual([P(150, 340), P(370, 400)]);
    expect(blendLine(upper, sizeMixer([0, 1], () => 1), large)).toEqual([P(160, 270), P(410, 330)]);
  });

  it("blends lines with a different number of points by how far along they are", () => {
    const hems = [line("small hem", 0, P(0, 700), P(330, 700)), line("large hem", 1, P(0, 700), P(185, 700), P(370, 700))];
    const plan = planLines(outlines, hems, both, DEFAULT_MATCH_OPTIONS);
    const hem = blendLine(plan.blended[0], sizeMixer([0, 1], () => 0.5), [P(0, 0), P(350, 0), P(350, 800), P(0, 800)]);
    expect(hem.map((p) => [Math.round(p.x), Math.round(p.y)])).toEqual([[0, 700], [175, 700], [350, 700]]);
  });

  it("isn't put off by a leg drawn twice in one size, or stray dashes at the tip", () => {
    const extra = [line("large upper again", 1, P(410, 330), P(160, 270)), line("dash", 1, P(160, 270), P(164, 271))];
    const plan = planLines(outlines, [...legs, ...extra], both, DEFAULT_MATCH_OPTIONS);
    expect(plan.blended.map((l) => l.id).sort()).toEqual(["large lower", "large upper"]);
    expect(plan.kept.map((l) => l.id)).toEqual(["dash"]);
  });

  // As printed on some patterns: a gap at the tip for the size's label, and one leg stopping short of the cut line.
  const gappedLegs = [
    line("small upper", 0, P(158, 335), P(370, 400)),
    line("small lower", 0, P(158, 347), P(318, 421)),
    line("large upper", 1, P(168, 265), P(410, 330)),
    line("large lower", 1, P(168, 277), P(358, 354)),
  ];

  it("blends both legs of a dart that stop short of each other at the tip, and of the outline", () => {
    const plan = planLines(outlines, gappedLegs, both, DEFAULT_MATCH_OPTIONS);
    expect(plan.blended.map((l) => l.id).sort()).toEqual(["large lower", "large upper"]);
    expect(plan.kept).toEqual([]);
    const [a, b] = plan.blended.map((l) => blendLine(l, sizeMixer([0, 1], () => 0.5), large));
    expect(Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y)).toBeCloseTo(12);
  });

  it("keeps a dart with a gap at its tip whole when a size has only one of its legs", () => {
    const plan = planLines(outlines, gappedLegs.filter((l) => l.id !== "small lower"), both, DEFAULT_MATCH_OPTIONS);
    expect(plan.blended).toEqual([]);
  });

  it("doesn't take two lines side by side for a dart", () => {
    // Both stop short of the side, so only being a dart's legs would have them blended.
    const tucks = [0, 1].flatMap((size) => [0, 10].map((dy) => line(`${size} ${dy}`, size, P(200, 600 + dy), P(size ? 355 : 315, 600 + dy))));
    const plan = planLines(outlines, tucks, both, DEFAULT_MATCH_OPTIONS);
    expect(plan.blended).toEqual([]);
  });

  it("keeps a dart whole when a size has only one of its legs", () => {
    const plan = planLines(outlines, legs.filter((l) => l.id !== "small lower"), both, DEFAULT_MATCH_OPTIONS);
    expect(plan.blended).toEqual([]);
    const at = (value: number) => [...markingsToKeep(plan.kept, () => value, [0, 1])].sort();
    expect(at(0.9)).toEqual(["large lower", "large upper"]);
  });

  it("keeps a dart away from the outline from one size, all of it, wherever the change between sizes is", () => {
    const diamond = (name: string, size: number, dy: number) => [
      line(`${name} 1`, size, P(150, 300 + dy), P(170, 400 + dy)),
      line(`${name} 2`, size, P(170, 400 + dy), P(150, 500 + dy)),
    ];
    const darts = [...diamond("small", 0, 60), ...diamond("large", 1, 0)];
    const plan = planLines(outlines, darts, both, DEFAULT_MATCH_OPTIONS);
    expect(plan.blended).toEqual([]);
    for (let y = 250; y <= 600; y += 10) {
      for (const [top, bottom] of [[0, 1], [1, 0]]) {
        const kept = [...markingsToKeep(plan.kept, (p) => levelValue([{ along: y - 10, size: top }, { along: y + 10, size: bottom }], p.y), [0, 1])];
        expect(kept).toHaveLength(2);
        expect(kept[0].split(" ")[0]).toBe(kept[1].split(" ")[0]);
      }
    }
  });

  it("has nothing to blend with one size picked", () => {
    const plan = planLines(outlines, legs, new Set([0]), DEFAULT_MATCH_OPTIONS);
    expect(plan.blended).toEqual([]);
    expect([...markingsToKeep(plan.kept, () => 0, [0, 1])].sort()).toEqual(["small lower", "small upper"]);
  });
});
