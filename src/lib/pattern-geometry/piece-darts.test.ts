import { describe, expect, it } from "vitest";
import { dartsInPiece } from "./piece-darts";
import type { Point2D, Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, points: Point2D[]): Stroke => ({ id, styleKey: "a", polylines: [{ points, closed: false }] });
/** A line in dashes, each a stroke of its own: 12 long with 8 between, from `from` until `stop` short of `to`. */
const dashed = (id: string, from: Point2D, to: Point2D, stop = 0): Stroke[] => {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const at = (d: number) => P(from.x + ((to.x - from.x) * d) / length, from.y + ((to.y - from.y) * d) / length);
  const dashes: Stroke[] = [];
  for (let d = 0; d < length - stop; d += 20) dashes.push(line(`${id}${dashes.length}`, [at(d), at(Math.min(d + 12, length - stop))]));
  return dashes;
};
const outline = [P(0, 0), P(800, 0), P(800, 1000), P(0, 1000)];
const [a, tip, b] = [P(350, 0), P(400, 400), P(450, 0)];
const rounded = (points: readonly Point2D[]) => points.map((p) => [Math.round(p.x), Math.round(p.y)]).sort((m, n) => m[0] - n[0]);
const DART = [[350, 0], [400, 400], [450, 0]];

describe("darts inside a piece", () => {
  it("joins a dart's dashes, takes its legs to the point and ends them on the outline", () => {
    const strokes = [...dashed("l", P(351, 8), tip, 9), ...dashed("r", P(449, 8), tip, 6)];
    const darts = dartsInPiece(outline, strokes);
    expect(darts).toHaveLength(1);
    expect(rounded(darts[0].points)).toEqual(DART);
    expect(darts[0].exact).toBe(false);
    expect(darts[0].strokeIds.sort()).toEqual(strokes.map((s) => s.id).sort());
  });

  it("cuts back legs that go past the outline", () => {
    const [dart] = dartsInPiece(outline, [line("l", [P(348, -16), tip]), line("r", [P(452, -16), tip])]);
    expect(rounded(dart.points)).toEqual(DART);
  });

  it("counts a dash that turns the corner from a leg onto the outline", () => {
    const darts = dartsInPiece(outline, [line("l", [P(342, 0), a, P(395, 360)]), line("l2", [P(397, 376), tip]), line("r", [b, tip])]);
    expect(darts.map((d) => [rounded(d.points), d.strokeIds.sort()])).toEqual([[DART, ["l", "l2", "r"]]]);
  });

  it("knows one that's drawn right already, as one line or two", () => {
    expect(dartsInPiece(outline, [line("v", [a, tip, b])]).map((d) => d.exact)).toEqual([true]);
    expect(dartsInPiece(outline, [line("l", [a, tip]), line("r", [b, tip])]).map((d) => d.exact)).toEqual([true]);
  });

  it("finds a wide one, with its point marked with a circle", () => {
    const wide = [P(230, 0), P(400, 360), P(570, 0)];
    const circle = Array.from({ length: 16 }, (_, i) => P(400 + 4 * Math.cos((i * Math.PI) / 8), 364 + 4 * Math.sin((i * Math.PI) / 8)));
    const darts = dartsInPiece(outline, [line("v", wide), { id: "o", styleKey: "a", polylines: [{ points: circle, closed: true }] }]);
    expect(darts.map((d) => [rounded(d.points), d.strokeIds])).toEqual([[[[230, 0], [400, 360], [570, 0]], ["v"]]]);
  });

  it.each([
    ["one leg", [line("l", [a, tip])]],
    ["legs that stop far from the point", [line("l", [a, P(393, 340)]), line("r", [b, P(407, 340)])]],
    ["legs that stop far from the outline", [line("l", [P(356, 50), tip]), line("r", [P(444, 50), tip])]],
    ["three legs", [line("l", [a, tip]), line("r", [b, tip]), line("m", [P(400, 0), tip])]],
    ["a leg drawn in one line with something else", [line("l", [a, tip, P(600, 700)]), line("r", [b, tip])]],
    ["a zigzag", [line("1", [P(0, 100), P(200, 100)]), line("2", [P(200, 100), P(20, 190)]), line("3", [P(20, 190), P(200, 280)]), line("4", [P(200, 280), P(0, 340)])]],
    ["a notch", [line("v", [P(390, 0), P(400, 24), P(410, 0)])]],
    ["a V outside the piece", [line("v", [a, P(400, -400), b])]],
    ["two parallel lines", [line("l", [a, P(350, 400)]), line("r", [P(360, 0), P(360, 400)])]],
  ])("leaves %s alone", (_, strokes) => {
    expect(dartsInPiece(outline, strokes)).toEqual([]);
  });
});
