import { describe, it, expect } from "vitest";
import type { Stroke } from "@/lib/pattern-geometry/types";
import { styleSizeOrder, type SizeOrderPiece } from "./size-order";

/** A square piece drawn in each of these styles, smallest first. A style with "?" stops short of closing. */
const piece = (...styles: string[]): SizeOrderPiece => {
  const strokes = styles.map((style, i): Stroke => {
    const [from, to] = [-20 * i, 600 + 20 * i];
    const corners = [{ x: from, y: from }, { x: to, y: from }, { x: to, y: to }, { x: from, y: to }];
    return { id: `${style}${i}`, styleKey: style.replace("?", ""), polylines: [{ points: style.endsWith("?") ? corners.slice(0, 2) : corners, closed: !style.endsWith("?") }] };
  });
  return { strokes, styles: strokes.map((s) => ({ key: s.styleKey, dashed: true, dashPeriod: 10 })) };
};
const order = (...pieces: SizeOrderPiece[]) => styleSizeOrder({ pieces, picked: [] });

describe("the order of the sizes", () => {
  it("has one that doesn't close on the piece with the most, where other pieces have it", () => {
    expect(order(piece("a", "b", "c?", "d", "e", "f"), piece("b", "c", "d"))).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("leaves out a style that isn't between the same two sizes each time", () => {
    const most = piece("a", "b", "c", "d", "e");
    expect(order(most, piece("a", "x", "b", "c"), piece("b", "x", "c", "d"))).toEqual(["a", "b", "c", "d", "e"]);
    expect(order(most, piece("x", "a", "b", "c"))).toEqual(["a", "b", "c", "d", "e"]);
  });
});
