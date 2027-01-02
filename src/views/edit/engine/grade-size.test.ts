import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { defaultSettings, setPaperScope, settings } from "./state";
import { addGradedSize, giveStyleSizesLayers, linesInStyles, missedForSize, newSizeChoices, setSizesFoundHook, sizeSearchState, styleSizeNames, updateStyleSizes } from "./grade-size";
import { styleSizeOrder, type SizeOrderRequest } from "./size-order";
import { ownStyleKeyOf, sizeStyleKeysBefore, sizeStyleKeyOf } from "./size-outlines";

describe("grading a new size in the edit view", () => {
  let scope: paper.PaperScope;
  let layer: paper.Layer;

  /** A square outline, 96 to the inch, centred on (400, 400). */
  const square = (side: number, data: Record<string, unknown> = {}, width = 1) => {
    const path = new scope.Path.Rectangle({ point: [400 - side / 2, 400 - side / 2], size: [side, side], strokeColor: "black", strokeWidth: width });
    path.data = data;
    // As an imported line: the same width at any zoom.
    path.strokeScaling = false;
    return path;
  };
  const onLayer = (id: string) => layer.getItems({ match: (i: paper.Item) => i.data?.layer === id && i.className === "Path" }) as paper.Path[];

  beforeEach(() => {
    Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
    setPaperScope(scope);
    layer = new scope.Layer({ name: "Front" });
  });

  it("offers the size below the smallest and above the largest, and draws one on a layer of its own", () => {
    settings.patternLayers = [
      { id: "layer-a", name: "8", visible: true },
      { id: "layer-b", name: "Info", visible: true },
      { id: "layer-c", name: "10", visible: true },
    ];
    square(320, { layer: "layer-a" });
    square(360, { layer: "layer-c" });
    expect(newSizeChoices()).toEqual([{ dir: -1, name: "6" }, { dir: 1, name: "12" }]);

    expect(addGradedSize({ dir: 1, name: "12" })).toEqual({ graded: 1, failed: [] });
    expect(settings.patternLayers.map((l) => l.name)).toEqual(["8", "Info", "10", "12"]);
    const [outline] = onLayer(settings.patternLayers[3].id);
    expect(outline.bounds.width).toBeCloseTo(400);
    expect(outline.bounds.center.x).toBeCloseTo(400);
    expect(outline.strokeScaling).toBe(false);
  });

  it("finds the lines of sizes missed between the ones a new size is graded from", () => {
    settings.patternLayers = ["6", "8", "10", "12", "14", "Info"].map((name) => ({ id: `layer-${name}`, name, visible: true }));
    for (const [i, name] of ["6", "8", "10", "12", "14"].entries()) square(240 + 40 * i, { layer: `layer-${name}` });
    expect(missedForSize({ dir: 1, name: "16" })).toEqual([]);
    // A size that doesn't close, between the two smallest: it's only in the way at that end.
    const open = new scope.Path({ segments: [[270, 530], [270, 270], [530, 270], [530, 530]], strokeColor: "red", data: { layer: "layer-Info" } });
    expect(missedForSize({ dir: -1, name: "4" })).toEqual([open]);
    expect(missedForSize({ dir: 1, name: "16" })).toEqual([]);
  });

  it("stays hidden on a piece that shows its own sizes", () => {
    settings.patternLayers = [
      { id: "layer-a", name: "8", visible: true },
      { id: "layer-c", name: "10", visible: true },
      { id: "layer-n", name: "Notches", visible: true },
    ];
    settings.pieceLayers = { Front: { "layer-a": true, "layer-c": false }, Back: { "layer-n": false } };
    square(320, { layer: "layer-a" });
    square(360, { layer: "layer-c" });
    addGradedSize({ dir: 1, name: "12" });
    const id = settings.patternLayers!.find((l) => l.name === "12")!.id;
    expect(onLayer(id)[0].visible).toBe(false);
    expect(settings.pieceLayers).toEqual({ Front: { "layer-a": true, "layer-c": false, [id]: false }, Back: { "layer-n": false } });
  });

  it("grades a dart from the dart in each size, its legs kept on the outline", () => {
    settings.patternLayers = [
      { id: "layer-a", name: "8", visible: true },
      { id: "layer-c", name: "10", visible: true },
    ];
    // A dart up from the bottom of each square, growing faster than the outline near it does.
    const dart = (side: number, apex: number, id: string) => {
      const bottom = 400 + side / 2;
      const path = new scope.Path({ segments: [[380, bottom], [apex, 420], [420, bottom]], strokeColor: "black", strokeWidth: 1 });
      path.data = { layer: id };
      path.strokeScaling = false;
    };
    square(320, { layer: "layer-a" });
    square(360, { layer: "layer-c" });
    dart(320, 400, "layer-a");
    dart(360, 412, "layer-c");

    addGradedSize({ dir: 1, name: "12" });
    const graded = onLayer(settings.patternLayers[2].id).find((p) => !p.closed)!;
    const points = graded.segments.map((s) => [s.point.x, s.point.y]);
    [[380, 600], [424, 420], [420, 600]].forEach(([x, y], i) => {
      expect(points[i][0]).toBeCloseTo(x);
      expect(points[i][1]).toBeCloseTo(y);
    });
  });

  it("puts the new size's layer on the far side of the end size, in layers listed largest first", () => {
    settings.patternLayers = [
      { id: "layer-c", name: "10", visible: true },
      { id: "layer-a", name: "8", visible: true },
    ];
    square(320, { layer: "layer-a" });
    square(360, { layer: "layer-c" });
    addGradedSize({ dir: 1, name: "12" });
    addGradedSize({ dir: -1, name: "6" });
    expect(settings.patternLayers.map((l) => l.name)).toEqual(["12", "10", "8", "6"]);
    expect(onLayer(settings.patternLayers[3].id)[0].bounds.width).toBeCloseTo(280);
  });

  it("grades the next size from one graded before, the same as from the sizes drawn", () => {
    settings.patternLayers = [
      { id: "layer-a", name: "8", visible: true },
      { id: "layer-c", name: "10", visible: true },
    ];
    square(320, { layer: "layer-a" });
    square(360, { layer: "layer-c" });
    addGradedSize({ dir: 1, name: "12" });
    expect(newSizeChoices().map((c) => c.name)).toEqual(["6", "14"]);
    addGradedSize({ dir: 1, name: "14" });
    const fourteen = settings.patternLayers.find((l) => l.name === "14")!;
    expect(onLayer(fourteen.id)[0].bounds.width).toBeCloseTo(440);
  });

  it("gives sizes told apart by line style a layer each first", () => {
    settings.patternLayers = [];
    square(320, {}, 2);
    square(360, {}, 3);
    square(400, {}, 4);
    expect(newSizeChoices().map((s) => s.name)).toEqual(["Size 0", "Size 4"]);

    addGradedSize({ dir: -1, name: "Size 0" });
    expect(settings.patternLayers.map((l) => l.name)).toEqual(["Size 0", "Size 1", "Size 2", "Size 3"]);
    const [smallest, , , largest] = settings.patternLayers;
    expect(onLayer(smallest.id)[0].bounds.width).toBeCloseTo(280);
    expect(onLayer(largest.id)[0].strokeWidth).toBe(4);
  });

  it("doesn't take two line styles for sizes: one round the other is as often a cut line and another line", () => {
    settings.patternLayers = [];
    square(320, {}, 2);
    square(360, {}, 3);
    expect(styleSizeNames()).toEqual([]);
    expect(newSizeChoices()).toEqual([]);
  });

  it("takes two line styles picked as sizes for sizes", () => {
    settings.patternLayers = [];
    const small = square(320, {}, 2);
    const large = square(360, {}, 3);
    settings.styleSizes = [small, large].map((p) => sizeStyleKeyOf(p)!);
    expect(styleSizeNames()).toEqual(["Size 1", "Size 2"]);
  });

  const dashedSquare = (side: number, dashes: number[], color = "#000000") => {
    const path = square(side);
    path.dashArray = dashes;
    path.strokeColor = new scope.Color(color);
    return path;
  };

  it("tells dashes apart by their longest, and takes blacks that look the same for one in a dashed line", () => {
    const key = (dashes: number[], color?: string) => sizeStyleKeyOf(dashedSquare(100, dashes, color));
    expect(key([50, 10, 10, 10])).not.toBe(key([20, 10, 15, 5]));
    // The same dashes, stretched a little.
    expect(key([20, 10, 15, 5])).toBe(key([19.8, 10.1, 15.1, 5]));
    expect(key([10, 5], "#221f21")).toBe(key([10, 5], "#000001"));
    expect(key([10, 5], "#221f21")).not.toBe(key([10, 5], "#555555"));
    expect(key([], "#221f21")).not.toBe(key([], "#000001"));
  });

  it("orders dashed sizes by how far they reach when no piece closes in all of them", () => {
    // A panel that gets smaller as the size goes up, closed on its own, with a hem that gets longer.
    const dashes = [[5, 5], [10, 5], [10, 50], [50, 10, 10, 10]];
    dashes.forEach((dash, i) => {
      const line = (points: number[][], closed = false) => new scope.Path({ segments: points, closed, strokeColor: "black", strokeWidth: 1, dashArray: dash });
      line([[300 + 90 * i, 100], [700 + 90 * i, 100], [700 + 90 * i, 700 - 10 * i], [300 + 90 * i, 700 - 10 * i]], true);
      line([[0, 800 + 20 * i], [500, 800 + 20 * i]]);
    });
    // A bigger piece with no sizes, in a solid line.
    new scope.Path.Rectangle({ point: [1200, 0], size: [800, 800], strokeColor: "black", strokeWidth: 1 });
    settings.patternLayers = [];
    const items = layer.children.filter((c) => c.dashArray?.length && !(c as paper.Path).closed);
    expect(giveStyleSizesLayers().map((l) => l.name)).toEqual(["Size 1", "Size 2", "Size 3", "Size 4"]);
    expect(items.map((c) => c.data.layer)).toEqual(settings.patternLayers.map((l) => l.id));
  });

  it("takes dashes of the same kind but clearly longer for another size", () => {
    [[5, 5], [10, 5], [10, 50]].forEach((dash, i) => dashedSquare(300 + 40 * i, dash));
    dashedSquare(280, [20, 20]);
    new scope.Path.Rectangle({ point: [1200, 0], size: [800, 800], strokeColor: "black", strokeWidth: 1 });
    settings.patternLayers = [];
    expect(styleSizeNames()).toHaveLength(4);
  });

  it("tells apart sizes whose dashes differ only in how long they are for their gaps, or for each other", () => {
    const key = (dashes: number[]) => sizeStyleKeyOf(dashedSquare(100, dashes));
    // The Mood Fabrics pattern's three pairs.
    expect(key([14, 3])).not.toBe(key([28, 3]));
    expect(key([28, 3, 14, 3])).not.toBe(key([28, 3, 5, 3]));
    expect(key([60, 4, 1, 4])).not.toBe(key([28, 3, 1, 3]));
    // One of them, as it's stretched from path to path.
    expect(key([13.9, 2.97])).toBe(key([14, 3]));
    expect(key([27.1, 2.9, 4.8, 2.9])).toBe(key([28, 3, 5, 3]));
  });

  it.each([0, 1])("carries over sizes picked by their lines in a pattern saved before line styles were told apart as they are now (%i)", (saved) => {
    settings.patternLayers = [];
    const lines = [dashedSquare(320, [10, 5], "#221f21"), dashedSquare(360, [20, 10, 15, 5], "#221f21"), square(400)];
    const before = lines.map((l) => sizeStyleKeysBefore(l).at(saved) ?? sizeStyleKeyOf(l)!);
    const now = lines.map((l) => sizeStyleKeyOf(l)!);
    expect(before.slice(0, 2)).not.toEqual(now.slice(0, 2));
    settings.styleSizes = before;
    settings.measurementSizes = { bust: before[0], hip: before[1] };
    layer.data = { alterationSteps: [{ type: "blend_sizes", settings: { sizes: [before[0], before[1]] } }] };
    updateStyleSizes();
    expect(settings.styleSizes).toEqual(now);
    expect(settings.measurementSizes).toEqual({ bust: now[0], hip: now[1] });
    expect(layer.data.alterationSteps[0].settings.sizes).toEqual([now[0], now[1]]);
    updateStyleSizes();
    expect(settings.styleSizes).toEqual(now);
  });

  it("carries over sizes picked by their lines in a pattern saved before its layers were read as sizes", () => {
    settings.patternLayers = ["XS-", "S-", "Info"].map((name, i) => ({ id: `layer-${i}`, name, visible: true }));
    const [small, large, info] = [320, 360, 400].map((side, i) => sizeStyleKeyOf(square(side, { layer: `layer-${i}` }, i + 2))!);
    settings.measurementSizes = { bust: small, hip: info };
    layer.data = { alterationSteps: [{ type: "blend_sizes", settings: { lines: [{ at: 0, size: large }] } }] };
    updateStyleSizes();
    expect(settings.measurementSizes).toEqual({ bust: "layer-0", hip: info });
    expect(layer.data.alterationSteps[0].settings.lines).toEqual([{ at: 0, size: "layer-1" }]);
  });

  it("names new sizes without the marks round the names of the others", () => {
    settings.patternLayers = ["XS-", "S-", "1X-", "9X-"].map((name, i) => ({ id: `layer-${i}`, name, visible: true }));
    settings.patternLayers.forEach((l, i) => square(320 + 40 * i, { layer: l.id }));
    expect(newSizeChoices().map((s) => s.name)).toEqual(["XXS", "Larger than 9X"]);
  });

  it("takes dashed lines for sizes when a short line's dashes are stretched to fit it", () => {
    [[5, 5], [10, 5], [10, 50]].forEach((dash, i) => dashedSquare(300 + 40 * i, dash));
    // A sample in the size key, two dashes long.
    new scope.Path({ segments: [[0, 900], [140, 900]], strokeColor: "black", strokeWidth: 1, dashArray: [12, 60] });
    new scope.Path.Rectangle({ point: [1200, 0], size: [800, 800], strokeColor: "black", strokeWidth: 1 });
    settings.patternLayers = [];
    expect(styleSizeNames()).toEqual(["Size 1", "Size 2", "Size 3"]);
  });

  it("carries over a picked size that's two line styles now as the one that draws the most", () => {
    settings.patternLayers = [];
    const [small, large, other] = [dashedSquare(300, [14, 3]), dashedSquare(400, [28, 3]), dashedSquare(350, [5, 5])];
    settings.styleSizes = [small, other].map((l) => sizeStyleKeysBefore(l).at(-1)!);
    updateStyleSizes();
    expect(settings.styleSizes).toEqual([large, other].map((l) => sizeStyleKeyOf(l)!));
  });

  describe("with corner pieces", () => {
    const short = (at: number, dashes: number[], length: number) => new scope.Path({ segments: [[0, at], [length, at]], strokeColor: "#000000", strokeWidth: 1, dashArray: dashes });

    it("counts them as part of the line they're cut from", () => {
      settings.patternLayers = [];
      const large = dashedSquare(400, [2, 8, 8, 2, 8, 8]);
      const corner = short(900, [8, 2, 8, 8], 30);
      expect(sizeStyleKeyOf(corner)).toBe(sizeStyleKeyOf(large));
      expect(linesInStyles([sizeStyleKeyOf(large)!]).get(sizeStyleKeyOf(large)!)).toEqual([large, corner]);
      // With size layers, lines go by those.
      settings.patternLayers = [{ id: "a", name: "0", visible: true }, { id: "b", name: "2", visible: true }];
      expect(sizeStyleKeyOf(corner)).toBe(ownStyleKeyOf(corner));
    });

    it("counts a dash on its own round a corner as part of the dashed line on both sides of it", () => {
      settings.patternLayers = [];
      const line = (points: number[][], dashes: number[]) => new scope.Path({ segments: points, strokeColor: "#000000", strokeWidth: 1, dashArray: dashes });
      const across = line([[0, 100], [380, 100]], [15, 5]);
      line([[400, 120], [400, 500]], [15, 5]);
      const corner = line([[387, 100], [400, 100], [400, 113]], []);
      const other = line([[600, 100], [630, 100]], []);
      expect(sizeStyleKeyOf(corner)).toBe(sizeStyleKeyOf(across));
      expect(sizeStyleKeyOf(other)).toBe(ownStyleKeyOf(other));
      // A piece worked out again has as many lines, but new ones.
      const again = [...layer.children].map((c) => [c.clone(), c.remove()] as const).map(([c]) => c);
      expect(sizeStyleKeyOf(again[2])).toBe(sizeStyleKeyOf(again[0]));
    });

    it("puts them on their size's layer, and changes one picked before to its size", () => {
      settings.patternLayers = [];
      const [small, large] = [dashedSquare(320, [14, 3]), dashedSquare(400, [2, 8, 8, 2, 8, 8])];
      const corner = short(900, [8, 2, 8, 8], 30);
      settings.styleSizes = [sizeStyleKeyOf(small)!, ownStyleKeyOf(corner)!];
      updateStyleSizes();
      expect(settings.styleSizes).toEqual([small, large].map((l) => sizeStyleKeyOf(l)!));
      giveStyleSizesLayers();
      expect(large.data.layer).toBeTruthy();
      expect(corner.data.layer).toBe(large.data.layer);
    });
  });

  it("names a size there's no telling the name of by the size it's past", () => {
    settings.patternLayers = [
      { id: "layer-a", name: "00", visible: true },
      { id: "layer-b", name: "0", visible: true },
      { id: "layer-c", name: "2", visible: true },
    ];
    square(300, { layer: "layer-a" });
    square(320, { layer: "layer-b" });
    square(340, { layer: "layer-c" });
    expect(newSizeChoices().map((s) => s.name)).toEqual(["Smaller than 00", "4"]);
    addGradedSize({ dir: 1, name: "4" });
    expect(onLayer(settings.patternLayers[3].id)[0].bounds.width).toBeCloseTo(360);
  });

  it("offers nothing for a pattern still loading, with no lines yet, and offers sizes once they're in", () => {
    settings.patternLayers = [];
    expect(newSizeChoices()).toEqual([]);
    square(320, {}, 2);
    square(360, {}, 3);
    square(400, {}, 4);
    expect(newSizeChoices().map((s) => s.name)).toEqual(["Size 0", "Size 4"]);
  });

  it("names the sizes told apart by line style, to show with the layers, and gives them layers when asked", () => {
    settings.patternLayers = [{ id: "layer-x", name: "Info", visible: true }];
    const drawn = [320, 360, 400].map((side, i) => square(side, {}, i + 2));
    expect(styleSizeNames()).toEqual(["Size 1", "Size 2", "Size 3"]);

    const added = giveStyleSizesLayers();
    expect(added.map((l) => l.name)).toEqual(["Size 1", "Size 2", "Size 3"]);
    expect(settings.patternLayers.map((l) => l.name)).toEqual(["Info", "Size 1", "Size 2", "Size 3"]);
    expect(drawn.map((p) => p.data.layer)).toEqual(added.map((l) => l.id));
    // Once they have layers they're layers, and aren't given them again.
    expect(styleSizeNames()).toEqual([]);
    expect(giveStyleSizesLayers()).toEqual([]);
  });

  it("names them after the layer their lines were on, which goes when nothing's left on it", () => {
    settings.patternLayers = [
      { id: "layer-d", name: "Dress", visible: true },
      { id: "layer-l", name: "Lining", visible: true },
    ];
    square(320, { layer: "layer-d" }, 2);
    square(360, { layer: "layer-d" }, 3);
    square(400, { layer: "layer-l" }, 4);
    const label = new paper.PointText([10, 10]);
    label.data = { layer: "layer-l" };
    layer.addChild(label);
    const names = ["Dress / Size 1", "Dress / Size 2", "Lining / Size 3"];
    expect(styleSizeNames()).toEqual(names);
    expect(giveStyleSizesLayers().map((l) => l.name)).toEqual(names);
    expect(settings.patternLayers.map((l) => l.name)).toEqual(["Lining", ...names]);
    expect(newSizeChoices().map((s) => s.name)).toEqual(["Dress / Size 0", "Lining / Size 4"]);
  });

  it("names no sizes by line style for a pattern with size layers, or with one line style", () => {
    settings.patternLayers = [
      { id: "layer-a", name: "8", visible: true },
      { id: "layer-c", name: "10", visible: true },
    ];
    square(320, { layer: "layer-a" }, 2);
    square(360, { layer: "layer-c" }, 3);
    expect(styleSizeNames()).toEqual([]);
    settings.patternLayers = [];
    layer.removeChildren();
    square(320);
    expect(styleSizeNames()).toEqual([]);
  });

  it("adds nothing when no piece has two sizes", () => {
    settings.patternLayers = [
      { id: "layer-a", name: "8", visible: true },
      { id: "layer-c", name: "10", visible: true },
    ];
    square(320, { layer: "layer-a" });
    expect(addGradedSize({ dir: 1, name: "12" }).graded).toBe(0);
    expect(settings.patternLayers.map((l) => l.name)).toEqual(["8", "10"]);
  });
});

describe("sizes told apart by line style, found in the background", () => {
  let scope: paper.PaperScope;
  const posted: unknown[] = [];

  /** Stands in for the size worker: does the same, a moment later. */
  class FakeWorker {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    terminated = false;
    postMessage(req: SizeOrderRequest) {
      posted.push(req);
      setTimeout(() => !this.terminated && this.onmessage?.({ data: styleSizeOrder(req) }), 5);
    }
    terminate() {
      this.terminated = true;
    }
  }

  const square = (side: number, width: number) =>
    new scope.Path.Rectangle({ point: [400 - side / 2, 400 - side / 2], size: [side, side], strokeColor: "black", strokeWidth: width });
  /** Past the wait for changes to stop, and the worker's. On a pretend clock, so a busy computer can't make it look too soon. */
  const settle = () => vi.advanceTimersByTimeAsync(400);

  beforeEach(() => {
    Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)));
    settings.patternLayers = [];
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
    setPaperScope(scope);
    new scope.Layer({ name: "Front" });
    posted.length = 0;
    vi.stubGlobal("Worker", FakeWorker);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    setSizesFoundHook(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("gives what was known until they're found, then says so", async () => {
    const found = vi.fn();
    setSizesFoundHook(found);
    const drawn = [320, 360, 400].map((side, i) => square(side, i + 2));
    // Nothing known yet: none, while they're found.
    expect(styleSizeNames()).toEqual([]);
    await settle();
    expect(found).toHaveBeenCalledTimes(1);
    expect(styleSizeNames()).toEqual(["Size 1", "Size 2", "Size 3"]);

    // A size taken away: the three known are given until it's found there are too few to be sizes.
    drawn[2].remove();
    expect(styleSizeNames()).toEqual(["Size 1", "Size 2", "Size 3"]);
    await settle();
    expect(found).toHaveBeenCalledTimes(2);
    expect(styleSizeNames()).toEqual([]);
  });

  it("says so when they're found again after losing their layers, as Undo does", async () => {
    const found = vi.fn();
    setSizesFoundHook(found);
    const drawn = [320, 360, 400].map((side, i) => square(side, i + 2));
    styleSizeNames();
    await settle();
    giveStyleSizesLayers();
    expect(styleSizeNames()).toEqual([]);
    found.mockClear();

    settings.patternLayers = [];
    drawn.forEach((line) => (line.data = {}));
    expect(styleSizeNames()).toEqual([]);
    expect(sizeSearchState()).toBe("looking");
    await settle();
    expect(found).toHaveBeenCalledTimes(1);
    expect(styleSizeNames()).toEqual(["Size 1", "Size 2", "Size 3"]);
  });

  it("looks once a run of changes stops, not after each", async () => {
    [320, 360, 400].forEach((side, i) => {
      square(side, i + 2);
      styleSizeNames();
    });
    await settle();
    expect(posted.length).toBe(1);
  });
});
