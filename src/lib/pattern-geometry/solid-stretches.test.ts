import { describe, it, expect } from "vitest";
import { polylineLength } from "./polygon";
import { chainsOf, stretchStyles, type DashedStretch } from "./solid-stretches";
import type { Point2D } from "./types";

type Points = [number, number][];
const at = (points: Points): Point2D[] => points.map(([x, y]) => ({ x, y }));
const dashed = (style: string, points: Points, gap = 8, paint = "black 1"): DashedStretch => ({ id: `${style} ${points[0]}`, style, paint, points: at(points), gaps: [gap] });
const solid = (id: string, points: Points, paint = "black 1") => ({ id, paint, points: at(points), length: polylineLength(at(points), false) });
/** A size's lines on both sides of a corner at (at, at), a gap away from the dash round it. */
const sides = (style: string, at: number, gap = 8): DashedStretch[] => [dashed(style, [[at - 200, at], [at - 15 - gap, at]], gap), dashed(style, [[at, at + 15 + gap], [at, at + 200]], gap)];
const round = (id: string, at: number) => solid(id, [[at - 15, at], [at, at], [at, at + 15]]);
const styles = (...args: Parameters<typeof stretchStyles>) => Object.fromEntries(stretchStyles(...args));

describe("the dashed line a solid stretch is part of", () => {
  it("is the one that carries on from both its ends", () => {
    expect(styles([round("a", 300), round("b", 340)], [...sides("s", 300), ...sides("m", 340)])).toEqual({ a: "s", b: "m" });
  });

  it("has to be at both ends, in line, a gap away, and in the same colour and width", () => {
    const [across, down] = sides("s", 300);
    expect(styles([round("a", 300)], [across])).toEqual({});
    // Different sizes at each end.
    expect(styles([round("a", 300)], [across, { ...down, style: "m" }])).toEqual({});
    // Too far for its gaps.
    expect(styles([round("a", 300)], sides("s", 300, 8).map((l) => ({ ...l, gaps: [4] })))).toEqual({});
    expect(styles([solid("a", round("a", 300).points.map((p) => [p.x, p.y]), "red 1")], [across, down])).toEqual({});
    // A size beside it, not in line with it.
    expect(styles([round("a", 300)], sides("s", 307))).toEqual({});
  });

  it("isn't guessed where sizes run together", () => {
    const together = [...sides("s", 300), ...sides("m", 300)];
    expect(styles([round("a", 300)], together)).toEqual({});
    // Two that could be it at each end, though only one of them is at both.
    const [across, down] = sides("s", 300);
    expect(styles([round("a", 300)], [across, down, { ...across, style: "m" }, { ...down, style: "l" }])).toEqual({});
    expect(styles([round("a", 300)], [across, down, { ...across, style: "m" }])).toEqual({ a: "s" });
  });

  it("isn't looked for from a long solid line", () => {
    expect(styles([solid("a", [[100, 300], [400, 300]])], [dashed("s", [[0, 300], [92, 300]]), dashed("s", [[408, 300], [600, 300]])])).toEqual({});
  });

  it("is, for a dashed one, one of those its dashes could be, at either end", () => {
    const piece = { ...round("a", 300), couldBe: ["s", "m"] };
    const [across, down] = sides("s", 300);
    expect(styles([piece], [across])).toEqual({ a: "s" });
    expect(styles([piece], [across, { ...down, style: "m" }])).toEqual({});
    expect(styles([piece], [{ ...across, style: "l" }])).toEqual({});
    // A likelier one takes both ends to change.
    expect(styles([{ ...piece, likeliest: "m" }], [across])).toEqual({});
    expect(styles([{ ...piece, likeliest: "m" }], [across, down])).toEqual({ a: "s" });
  });
});

describe("the lines that are one chain", () => {
  it("carry on from each other in one style, with only one that does", () => {
    const [across, down] = sides("s", 300);
    const after = dashed("s", [[92, 300], [0, 300]]);
    const other = dashed("m", [[92, 300], [10, 300]]);
    const chains = chainsOf([across, down, after, other], [{ ...round("a", 300), style: "s", gaps: [] }]);
    expect(new Set([across, down, after].map((l) => chains.get(l.id))).size).toBe(1);
    expect(chains.get("a")).toBe(chains.get(across.id));
    expect(chains.get(other.id)).not.toBe(chains.get(across.id));
  });
});
