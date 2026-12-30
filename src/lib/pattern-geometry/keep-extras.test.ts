import { describe, it, expect, vi } from "vitest";
import { findExtrasToKeep } from "./keep-extras";
import { detectPieces } from "./pieces";
import type { Point2D, Stroke } from "./types";

// As it is, but counting how often it's asked for: finding the pieces is most of the work.
vi.mock("./pieces", async (original) => {
  const pieces = await original<typeof import("./pieces")>();
  return { ...pieces, detectPieces: vi.fn(pieces.detectPieces) };
});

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

  it("doesn't take the strip between the size and another size's line for a piece", () => {
    // Part of a real front with a panel line down it, and the next sizes' side beside its own.
    const at = (id: string, points: number[][], styleKey: string) => line(id, points.map(([x, y]) => P(x, y)), styleKey);
    const strokes = [
      at("next1", [[1709, 3], [1709, 5]], "size 10"),
      at("next2", [[1709, 5], [1691, 506], [1678, 545], [1653, 598], [1569, 775], [1567, 795], [1564, 854]], "size 10"),
      at("top", [[0, 0], [1706, 0]], "size 8"),
      at("corner", [[1708, 0], [1709, 2]], "size 8"),
      at("side1", [[1709, 8], [1709, 18]], "size 8"),
      at("side2", [[1709, 19], [1687, 478], [1650, 563], [1569, 726], [1563, 798]], "size 8"),
      at("hem", [[1543, 801], [853, 817], [814, 974]], "size 8"),
      at("panel1", [[1349, 801], [1349, 799]], "size 8"),
      at("panel2", [[1349, 782], [1376, 653], [1493, 3]], "size 8"),
      at("panel3", [[1493, 2], [1493, 0]], "size 8"),
    ];
    expect(findExtrasToKeep(strokes, ["size 8"]).pieceCount).toBe(1);
  });

  it("finds an edge the size only meets partway along it", () => {
    const short = line("short", [P(0, 60), P(300, 60), P(300, 340), P(0, 340)], "size 8");
    const found = findExtrasToKeep([short, edge], ["size 8"]);
    expect(found.sharedEdgeIds).toEqual(["edge"]);
    expect(found.pieceCount).toBe(1);
  });

  it("finds an edge that's drawn in two lines, one on each page", () => {
    const halves = [line("top", [P(0, 0), P(0, 180)], "shared"), line("bottom", [P(0, 180), P(0, 400)], "shared too")];
    const { pieces, sharedEdgeIds } = findExtrasToKeep([size, bigger, ...halves], ["size 8"]);
    expect(pieces).toHaveLength(1);
    expect(sharedEdgeIds.sort()).toEqual(["bottom", "top"]);
  });

  it("fills a gap in the size's own line with the stretch of a longer one it runs along", () => {
    // The size draws the edge from the bottom up to 300, and a line for every size carries on far past both ends.
    const own = line("own", [P(0, 0), P(300, 0), P(300, 400), P(0, 400), P(0, 300)], "size 8");
    const long = line("long", [P(0, -900), P(0, 900)], "shared");
    const { pieces, sharedEdgeIds } = findExtrasToKeep([own, long], ["size 8"]);
    expect(pieces.map((p) => Math.round(p.boundary.area))).toEqual([300 * 400]);
    expect(sharedEdgeIds).toEqual(["long"]);
    // One the size only meets at its corners, both ends, could be a guide or a page's edge.
    expect(findExtrasToKeep([size, long], ["size 8"]).pieces).toEqual([]);
  });

  it("doesn't take a strip up to another size's line for a piece", () => {
    // One side and a bit of the ends are the size's, and the rest is the next size's line beside it, on two pages.
    const own = line("own", [P(20, 0), P(0, 0), P(0, 400), P(20, 400)], "size 8");
    const beside = [line("top", [P(20, 0), P(20, 180)], "size 10"), line("bottom", [P(20, 180), P(20, 400)], "size 10")];
    expect(findExtrasToKeep([own, ...beside], ["size 8"]).pieces).toEqual([]);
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

  describe("with a line from its side to its hem", () => {
    /** A front, open at its shared edge, with a line inside it that ends on its side and its hem. */
    const front = (inside: Point2D[]) => [
      line("top", [P(0, 0), P(600, 0), P(600, 500)], "size 8"),
      line("inside", inside, "size 8"),
      line("side", [P(600, 500), P(650, 1200)], "size 8"),
      line("hem", [P(650, 1200), P(0, 1200)], "size 8"),
      line("edge", [P(0, 0), P(0, 1200)], "shared"),
    ];
    const linesOf = (strokes: Stroke[]) => findExtrasToKeep(strokes, ["size 8"]).pieces.map((p) => [...p.boundary.strokeIds].sort());

    it("finds both the front and a panel drawn over it, sharing its side and hem", () => {
      const strokes = front([P(600, 500), P(450, 520), P(360, 620), P(330, 800), P(300, 1200)]);
      const found = linesOf(strokes);
      expect(found).toHaveLength(2);
      expect(found).toContainEqual(["hem", "inside", "side"]);
      expect(found).toContainEqual(["edge", "hem", "side", "top"]);
      expect(findExtrasToKeep(strokes, ["size 8"]).sharedEdgeIds).toEqual(["edge"]);
    });

    it("doesn't look for a front under the panel once for every dash of its hem", () => {
      // The front's own edge isn't drawn, so there's none to find.
      const strokes = front([P(600, 500), P(450, 520), P(360, 620), P(330, 800), P(300, 1200)]).filter((s) => s.id !== "edge");
      const dashes = Array.from({ length: 65 }, (_, i) => line(`dash ${i}`, [P(650 - 10 * i, 1200), P(644 - 10 * i, 1200)], "size 8"));
      vi.mocked(detectPieces).mockClear();
      const found = linesOf(strokes.flatMap((s) => (s.id === "hem" ? dashes : [s])));
      expect(found.map((ids) => ids.filter((id) => !id.startsWith("dash")))).toEqual([["inside", "side"]]);
      expect(vi.mocked(detectPieces).mock.calls.length).toBeLessThan(10);
    });

    it("doesn't take a straight line for the edge of a second piece", () => {
      expect(linesOf(front([P(600, 500), P(300, 1200)]))).toHaveLength(1);
    });
  });
});
