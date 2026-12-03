import { describe, it, expect } from "vitest";
import { findExtrasToKeep } from "./keep-extras";
import type { Point2D, Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, pts: Point2D[], styleKey: string): Stroke => ({
  id,
  styleKey,
  polylines: [{ points: pts, closed: false }],
});

/** One size's outline, 300 by 400, open all down the left edge. */
const size = line("size", [P(0, 0), P(300, 0), P(300, 400), P(0, 400)], "size 8");
/** The left edge, which every size shares, drawn once in a style of its own. */
const edge = line("edge", [P(0, 0), P(0, 400)], "shared");
/** A bigger size, in its own style, all the way round. */
const bigger = line("bigger", [P(-12, -12), P(312, -12), P(312, 412), P(-12, 412), P(-12, -12)], "size 10");
/** Another size's outline that's open too, with its ends by the same loose ends. */
const otherOpen = line("otherOpen", [P(-6, 0), P(310, -6), P(310, 406), P(-6, 400)], "size 12");
/** A grainline with an arrowhead at each end, drawn in the bigger size's style. */
const grain = line("grain", [P(143, 112), P(150, 100), P(150, 300), P(157, 288)], "size 10");
/** A fold bracket beside the left edge. */
const fold = line("fold", [P(0, 100), P(10, 100), P(10, 300), P(0, 300)], "size 10");

describe("what's kept along with a size", () => {
  it("finds the edge that closes the size's outline", () => {
    expect(findExtrasToKeep([size, bigger, edge], ["size 8"]).sharedEdgeIds).toEqual(["edge"]);
  });

  it("doesn't take another size's open outline for the edge", () => {
    expect(findExtrasToKeep([size, otherOpen, edge], ["size 8"]).sharedEdgeIds).toEqual(["edge"]);
  });

  it("finds an edge the size only meets partway along it", () => {
    const short = line("short", [P(0, 60), P(300, 60), P(300, 340), P(0, 340)], "size 8");
    const found = findExtrasToKeep([short, edge], ["size 8"]);
    expect(found.sharedEdgeIds).toEqual(["edge"]);
    expect(found.pieceCount).toBe(1);
  });

  it("keeps no edge when the size is closed already", () => {
    const closed = line("closed", [P(0, 0), P(300, 0), P(300, 400), P(0, 400), P(0, 0)], "size 8");
    expect(findExtrasToKeep([closed, edge], ["size 8"]).sharedEdgeIds).toEqual([]);
  });

  it("finds a grainline in another size's style, in a piece the edge closes", () => {
    const found = findExtrasToKeep([size, bigger, grain, edge], ["size 8"]);
    expect(found.pieceCount).toBe(1);
    expect(found.grainlineIds).toEqual(["grain"]);
  });

  it("takes a fold bracket as a fold mark, not as the grainline", () => {
    const found = findExtrasToKeep([size, bigger, fold, edge], ["size 8"]);
    expect(found.foldMarkIds).toEqual(["fold"]);
    expect(found.grainlineIds).toEqual([]);
  });

  it("doesn't take a line that crosses the size's own lines for the grainline", () => {
    const closed: Stroke = {
      id: "closed",
      styleKey: "size 8",
      polylines: [{ points: [P(0, 0), P(300, 0), P(300, 400), P(0, 400)], closed: true }],
    };
    // A curved line inside the piece, in the size's style.
    const arc = line("arc", Array.from({ length: 14 }, (_, i) => P(200 + 60 * Math.sin((i / 13) * Math.PI), 100 + (i / 13) * 200)), "size 8");
    // The longer line crosses the arc; the shorter one doesn't.
    const wrong = line("wrong", [P(30, 60), P(270, 340)], "other");
    const real = line("real", [P(60, 100), P(80, 300)], "other");
    expect(findExtrasToKeep([closed, arc, wrong, real], ["size 8"]).grainlineIds).toEqual(["real"]);
  });
});
