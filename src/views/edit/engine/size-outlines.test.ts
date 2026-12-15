import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import { defaultSettings, setPaperScope, settings } from "./state";
import { styleKeyOf } from "./style-select";
import { blendablePieceOf, sizeOutlinesOf } from "./size-outlines";

describe("each size's outline of a piece, in the edit view", () => {
  let scope: paper.PaperScope;
  let layer: paper.Layer;

  /** A square outline, 96 to the inch, drawn as the pattern's layer `id` has it. */
  const square = (side: number, opts: { layer?: string; width?: number } = {}) => {
    const path = new scope.Path.Rectangle({ point: [400 - side / 2, 400 - side / 2], size: [side, side], strokeColor: "black", strokeWidth: opts.width ?? 1 });
    if (opts.layer) path.data = { layer: opts.layer };
    return path;
  };

  beforeEach(() => {
    Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    setPaperScope(scope);
    layer = new scope.Layer({ name: "Front" });
    settings.patternLayers = [
      { id: "layer-a", name: "Size 12", visible: true },
      { id: "layer-b", name: "Size 8", visible: true },
      { id: "layer-c", name: "Size 10", visible: true },
    ];
  });

  it("finds an outline for each size layer, largest first", () => {
    square(400, { layer: "layer-a" });
    square(320, { layer: "layer-b" });
    square(360, { layer: "layer-c" });
    const pieces = sizeOutlinesOf(layer);
    expect(pieces).toHaveLength(1);
    // Sizes are in the order of the layers' names: Size 8, Size 10, Size 12.
    expect(pieces[0].outlines.map((o) => o.size)).toEqual([2, 1, 0]);
    expect(pieces[0].missing).toEqual([]);
  });

  it("looks at a size that's turned off", () => {
    square(400, { layer: "layer-a" });
    const hidden = square(360, { layer: "layer-c" });
    square(320, { layer: "layer-b" });
    hidden.visible = false;
    expect(sizeOutlinesOf(layer)[0].outlines.map((o) => o.size)).toEqual([2, 1, 0]);
  });

  it("names the sizes a piece has no outline for", () => {
    square(400, { layer: "layer-a" });
    square(320, { layer: "layer-b" });
    expect(sizeOutlinesOf(layer)[0].missing).toEqual([1]);
  });

  it("tells sizes apart by line style when the pattern has no size layers", () => {
    square(320, { width: 2 });
    square(400, { width: 3 });
    settings.patternLayers = [];
    const pieces = sizeOutlinesOf(layer);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].outlines).toHaveLength(2);
  });

  it("puts a piece's sizes in order by how big their outlines are, whatever the layers are called", () => {
    // "Size 12" is named as the largest but drawn smallest here.
    square(300, { layer: "layer-a" });
    square(340, { layer: "layer-b" });
    square(380, { layer: "layer-c" });
    const piece = blendablePieceOf(layer)!;
    expect(piece.sizes.map((s) => s.id)).toEqual(["layer-a", "layer-b", "layer-c"]);
    expect(piece.sizes.map((s) => s.name)).toEqual(["Size 12", "Size 8", "Size 10"]);
    // Each outline's size is its place in that order.
    expect(piece.outlines.map((o) => [o.size, Math.round(o.loop.area)]).sort()).toEqual([[0, 90000], [1, 115600], [2, 144400]]);
  });

  it("names the sizes drawn in line styles by their order", () => {
    square(320, { width: 2 });
    square(400, { width: 3 });
    settings.patternLayers = [];
    const piece = blendablePieceOf(layer)!;
    expect(piece.sizes.map((s) => s.name)).toEqual(["Size 1", "Size 2"]);
  });

  it("uses the line styles that were picked as sizes", () => {
    const small = square(320, { width: 2 });
    square(360, { width: 3 });
    const big = square(400, { width: 4 });
    settings.patternLayers = [];
    settings.styleSizes = [styleKeyOf(small)!, styleKeyOf(big)!];
    const piece = blendablePieceOf(layer)!;
    expect(piece.sizes).toHaveLength(2);
    expect(piece.outlines.map((o) => Math.round(o.loop.area)).sort()).toEqual([102400, 160000]);
  });

  it("tells sizes drawn in different dashes apart", () => {
    const dashed = (side: number, dashes: number[]) => {
      const p = square(side, { width: 2 });
      p.dashArray = dashes;
      return p;
    };
    settings.patternLayers = [];
    dashed(340, [3, 3]);
    dashed(380, [15, 5]);
    square(420, { width: 2 });
    const piece = blendablePieceOf(layer)!;
    expect(piece.sizes).toHaveLength(3);
    expect(new Set(piece.sizes.map((s) => s.id)).size).toBe(3);
    // Smallest first, so the ranks go with how big the outlines are.
    expect(piece.outlines.map((o) => [o.size, Math.round(Math.sqrt(o.loop.area))]).sort()).toEqual([[0, 340], [1, 380], [2, 420]]);
  });

  it("finds nothing when the pattern has no sizes", () => {
    settings.patternLayers = [];
    square(400);
    expect(sizeOutlinesOf(layer)).toEqual([]);
  });
});
