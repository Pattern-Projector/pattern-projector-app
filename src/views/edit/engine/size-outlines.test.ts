import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import { defaultSettings, setPaperScope, settings } from "./state";
import { sizeOutlinesOf, patternSizes } from "./size-outlines";
import { styleKeyOf } from "./style-select";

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

  it("guesses the sizes from the layers until they're set", () => {
    expect(patternSizes().map((s) => [s.name, s.layer])).toEqual([["Size 8", "layer-b"], ["Size 10", "layer-c"], ["Size 12", "layer-a"]]);
    settings.patternSizes = [{ name: "Mine", layer: "layer-a" }];
    expect(patternSizes()).toEqual([{ name: "Mine", layer: "layer-a" }]);
  });

  it("finds an outline for each size layer, largest first", () => {
    square(400, { layer: "layer-a" });
    square(320, { layer: "layer-b" });
    square(360, { layer: "layer-c" });
    const pieces = sizeOutlinesOf(layer);
    expect(pieces).toHaveLength(1);
    // Sizes are in the order of the list: Size 8, Size 10, Size 12.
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

  it("keys sizes by their layer, so renaming one changes nothing", () => {
    square(400, { layer: "layer-a" });
    square(320, { layer: "layer-b" });
    settings.patternSizes = [
      { name: "Small", layer: "layer-b" },
      { name: "Large", layer: "layer-a" },
    ];
    expect(sizeOutlinesOf(layer)[0].outlines.map((o) => o.size)).toEqual([1, 0]);
  });

  it("tells sizes apart by line style when the pattern has no size layers", () => {
    const small = square(320, { width: 2 });
    const large = square(400, { width: 3 });
    settings.patternLayers = [];
    settings.patternSizes = [
      { name: "Small", style: styleKeyOf(small)! },
      { name: "Large", style: styleKeyOf(large)! },
    ];
    const pieces = sizeOutlinesOf(layer);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].outlines.map((o) => o.size)).toEqual([1, 0]);
  });

  it("finds nothing when the pattern has no sizes", () => {
    settings.patternLayers = [];
    square(400);
    expect(sizeOutlinesOf(layer)).toEqual([]);
  });
});
