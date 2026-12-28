import { describe, it, expect } from "vitest";
import { endsApart, seamEndsOn } from "./cut-match";
import { findCutOptions, otherSide } from "./cut-options";
import type { Point2D, Stroke } from "./types";

const IN = 72;
const pt = ([x, y]: number[]): Point2D => ({ x: x * IN, y: y * IN });

/** A piece this wide and long, and its line that far down, as where it ends on its seams. */
function piece(width: number, length: number, down: number, legs: Stroke[] = []) {
  const outline = [[0, 0], [width, 0], [width, length], [0, length]].map(pt);
  const stroke: Stroke = { id: "a", styleKey: "cut", polylines: [{ points: [[0, down], [width, down]].map(pt), closed: false }] };
  const [cut] = findCutOptions([stroke], outline, ["cut"], { unitsPerInch: IN });
  const endsOf = seamEndsOn(outline, legs, IN);
  return { asIs: endsOf(cut), turned: endsOf(otherSide(cut, outline)) };
}

describe("where lines end on a seam two pieces share", () => {
  it("matches lines as far along it, whatever the pieces' widths", () => {
    expect(endsApart(piece(10, 40, 12).asIs, piece(14, 40, 12.1).asIs)).toBeCloseTo(0.1, 5);
    expect(endsApart(piece(10, 40, 12).asIs, piece(14, 40, 12.5).asIs)).toBeNull();
  });

  it("goes from the end they agree on when one seam is a little longer", () => {
    expect(endsApart(piece(10, 40, 12).asIs, piece(14, 40.3, 12).asIs)).toBeCloseTo(0, 5);
    expect(endsApart(piece(10, 40, 12).asIs, piece(14, 42, 12).asIs)).toBeNull();
  });

  it("doesn't match a line that keeps the other side", () => {
    expect(endsApart(piece(10, 40, 12).asIs, piece(14, 40, 12).turned)).toBeNull();
    expect(endsApart(piece(10, 40, 12).turned, piece(14, 40, 12).turned)).toBeCloseTo(0, 5);
  });

  it("doesn't count what a dart in the seam takes up, or the corners at it", () => {
    const leg = (id: string, from: number[], to: number[]): Stroke => ({ id, styleKey: "cut", polylines: [{ points: [from, to].map(pt), closed: false }] });
    const dart = [leg("b", [9.9, 6], [5, 7.5]), leg("c", [9.9, 9], [5.05, 7.5])];
    // Both of its sides are straight, so without the dart it's 43 long there.
    const [front] = [piece(10, 43, 15, dart).asIs];
    expect(front.map((e) => [Math.round(e.kept), Math.round(e.cutOff)])).toContainEqual([28, 12]);
    expect(endsApart(front, piece(12, 40, 12).asIs)).toBeCloseTo(0, 5);
    expect(endsApart(piece(10, 43, 15).asIs, piece(12, 40, 12).asIs)).toBeNull();
  });

  it("doesn't take lines inside the piece for darts", () => {
    const arrow: Stroke = { id: "b", styleKey: "cut", polylines: [{ points: [[4, 20], [5, 22], [6, 20]].map(pt), closed: false }] };
    expect(piece(10, 40, 12, [arrow])).toEqual(piece(10, 40, 12));
  });
});
