import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { drawDashesAsFilled } from "./engine/filled-dashes.testing";
import { cancelPickingSizes, handlePickSizesTap, isPickingSizes, isShowingMissedSizes, renderPickSizesToolbar, renderSizePicks, startPickingSizes } from "./pick-sizes";

describe("Edit View: picking the sizes by their lines", () => {
  let scope: paper.PaperScope;
  let layer: paper.Layer;
  const actions = { refresh: () => {}, refreshCanvas: () => {} };

  /** A square centred on (400, 400), so its left side is at 400 - side / 2. */
  const square = (side: number, color: string) =>
    new scope.Path.Rectangle({ point: [400 - side / 2, 400 - side / 2], size: [side, side], strokeColor: color, strokeWidth: 2 });
  const tapSquare = (side: number) => handlePickSizesTap(new scope.Point(400 - side / 2, 400), 5);
  const bands = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isSizePick });
  const button = (name: string) => renderPickSizesToolbar(actions).querySelector(`.edit-pick-sizes-${name}`) as HTMLButtonElement;

  beforeEach(() => {
    cancelPickingSizes();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    Engine.settings.patternLayers = [];
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
    Engine.setPaperScope(scope);
    layer = new scope.Layer({ name: "Front" });
  });

  it("makes sizes of two line styles that aren't taken for sizes on their own", () => {
    square(320, "#ff0000");
    square(360, "#0000ff");
    Engine.resetHistory();
    expect(Engine.newSizeChoices()).toEqual([]);

    startPickingSizes();
    tapSquare(360);
    expect(button("apply").disabled).toBe(true);
    tapSquare(320);
    expect(button("apply").textContent).toContain("Use 2 sizes");
    button("apply").click();
    expect(isPickingSizes()).toBe(false);
    // In order by how big they are, not by which was tapped first.
    expect(Engine.newSizeChoices().map((s) => s.name)).toEqual(["Size 0", "Size 3"]);
    Engine.addGradedSize({ dir: 1, name: "Size 3" });
    expect(layer.bounds.width).toBeCloseTo(400);
  });

  it("says a filled dash can't be picked, instead of nothing", () => {
    const line = square(320, "#ff0000");
    line.dashArray = [9, 6];
    drawDashesAsFilled(scope);
    startPickingSizes();
    tapSquare(320);
    expect(button("apply").disabled).toBe(true);
    expect(document.querySelector(".toast:last-child")?.textContent).toContain("drawn as separate shapes");
  });

  it("is one step to undo", () => {
    square(320, "#ff0000");
    square(360, "#0000ff");
    Engine.resetHistory();
    startPickingSizes();
    tapSquare(320);
    tapSquare(360);
    button("apply").click();
    Engine.commitHistory();
    Engine.undo();
    expect(Engine.settings.styleSizes ?? []).toEqual([]);
    expect(Engine.newSizeChoices()).toEqual([]);
  });

  it("starts from the sizes found, so a wrong one can be let go", () => {
    square(320, "#ff0000");
    square(360, "#0000ff");
    square(400, "#00aa00");
    expect(Engine.newSizeChoices().map((s) => s.name)).toEqual(["Size 0", "Size 4"]);
    startPickingSizes();
    expect(renderPickSizesToolbar(actions).querySelectorAll(".edit-size-pick")).toHaveLength(3);
    tapSquare(320);
    button("apply").click();
    expect(Engine.settings.styleSizes).toHaveLength(2);
    expect(Engine.newSizeChoices().map((s) => s.name)).toEqual(["Size 0", "Size 3"]);
  });

  it("highlights every line of a size picked, and takes the highlights away after", () => {
    square(320, "#ff0000");
    new scope.Path.Line({ from: [700, 100], to: [700, 300], strokeColor: "#ff0000", strokeWidth: 2 });
    square(360, "#0000ff");
    startPickingSizes();
    tapSquare(320);
    renderSizePicks();
    expect(bands()).toHaveLength(2);
    // The band isn't a line of the pattern: a tap on it still reaches the line.
    tapSquare(320);
    renderSizePicks();
    expect(bands()).toHaveLength(0);
    tapSquare(320);
    renderSizePicks();
    cancelPickingSizes();
    renderSizePicks();
    expect(bands()).toHaveLength(0);
    expect(Engine.settings.styleSizes ?? []).toEqual([]);
  });

  it("highlights the picked lines that weren't found as a size, until it's put away", () => {
    square(320, "#ff0000");
    square(400, "#0000ff");
    const open = new scope.Path({ segments: [[220, 580], [220, 220], [580, 220]], strokeColor: "#00aa00", strokeWidth: 2 });
    Engine.resetHistory();
    startPickingSizes();
    for (const side of [320, 400, 360]) tapSquare(side);
    button("apply").click();
    expect(document.body.textContent).toContain("Found 2 of the 3 sizes you picked.");
    expect(isPickingSizes()).toBe(false);
    expect(isShowingMissedSizes()).toBe(true);
    renderSizePicks();
    expect(bands().map((b) => b.bounds.width)).toEqual([open.bounds.width]);
    expect(cancelPickingSizes()).toBe(true);
    renderSizePicks();
    expect(bands()).toHaveLength(0);
  });

  describe("when two sizes are drawn the same", () => {
    /** Three sizes, the smallest and largest in red. */
    const draw = () => [square(320, "#ff0000"), square(360, "#0000ff"), square(400, "#ff0000")];
    const picks = () => renderPickSizesToolbar(actions).querySelectorAll(".edit-size-pick").length;
    const pickAll = () => [320, 360, 400].forEach(tapSquare);

    it("picks each on its own, and keeps them that way when the pattern's saved and opened", () => {
      draw();
      Engine.resetHistory();
      startPickingSizes();
      pickAll();
      expect(button("apply").textContent).toContain("Use 3 sizes");
      button("apply").click();
      expect(document.body.textContent).toContain("Found 3 sizes");
      const styles = Engine.settings.styleSizes!;
      expect([...layer.children].map((l) => styles.indexOf(Engine.sizeStyleKeyOf(l)!))).toEqual([0, 1, 2]);

      const svg = Engine.exportSVG();
      scope.project.clear();
      const { svg: prepared } = Engine.prepareSvgForPaperImport(svg, [], { cleanUp: true });
      const item = scope.project.importSVG(new DOMParser().parseFromString(prepared, "image/svg+xml").documentElement as unknown as SVGElement, { expandShapes: false });
      const lines = item.getItems({ match: Engine.isSizeLine }).sort((a, b) => a.bounds.width - b.bounds.width);
      Engine.unpackImportedSvgLayers(item, "Front");
      Engine.updateStyleSizes();
      expect(Engine.settings.styleSizes).toEqual(styles);
      expect(lines.map((l) => styles.indexOf(Engine.sizeStyleKeyOf(l)!))).toEqual([0, 1, 2]);
      expect(Engine.newSizeChoices().map((s) => s.name)).toEqual(["Size 0", "Size 4"]);
    });

    it("grades a new size from them", () => {
      draw();
      Engine.resetHistory();
      startPickingSizes();
      pickAll();
      button("apply").click();
      Engine.addGradedSize({ dir: 1, name: "Size 4" });
      expect(layer.bounds.width).toBeCloseTo(440);
    });

    it("lets each go with a tap, and has them as one again once both are", () => {
      draw();
      startPickingSizes();
      pickAll();
      expect(picks()).toBe(3);
      tapSquare(400);
      expect(picks()).toBe(2);
      tapSquare(320);
      tapSquare(400);
      renderSizePicks();
      expect(picks()).toBe(2);
      expect(bands()).toHaveLength(3);
    });

    it("leaves the lines as they were when it's cancelled or undone", () => {
      const lines = draw();
      Engine.resetHistory();
      const before = Engine.sizeStyleKeyOf(lines[0]);
      startPickingSizes();
      pickAll();
      cancelPickingSizes();
      expect(Engine.sizeStyleKeyOf(lines[2])).toBe(before);
      startPickingSizes();
      pickAll();
      button("apply").click();
      Engine.commitHistory();
      Engine.undo();
      const now = scope.project.layers.find((l) => l.name === "Front")!.children;
      expect(Engine.sizeStyleKeyOf(now[2])).toBe(Engine.sizeStyleKeyOf(now[0]));
    });
  });

  it("says how many sizes were found, and none for lines that make no outlines", () => {
    square(320, "#ff0000");
    new scope.Path.Line({ from: [700, 100], to: [700, 300], strokeColor: "#0000ff", strokeWidth: 2 });
    const counts: number[] = [];
    Engine.settings.styleSizes = [...layer.children].map((l) => Engine.sizeStyleKeyOf(l)!);
    Engine.whenSizesFound((n) => counts.push(n));
    expect(counts).toEqual([0]);
  });

  describe("adding a size that was missed, once the sizes have layers", () => {
    const COLORS: Record<number, string> = { 320: "#ff0000", 360: "#0000ff", 400: "#00aa00", 440: "#aa00aa" };
    /** Squares in these sizes, all but the missed one given layers. */
    const missing = (side: number) => {
      const lines = new Map([320, 360, 400, 440].map((s) => [s, square(s, COLORS[s])]));
      Engine.giveStyleSizesLayers([...lines].filter(([s]) => s !== side).map(([, l]) => Engine.sizeStyleKeyOf(l)!));
      Engine.resetHistory();
      return lines;
    };
    const sizeOf = (line: paper.Item) => Engine.settings.patternLayers!.find((l) => l.id === line.data.layer)?.name;
    const names = () => Engine.settings.patternLayers!.map((l) => l.name);

    it.each([[320, 1], [360, 2], [440, 4]])("puts it in its place and numbers the sizes again (%i)", (side, place) => {
      const lines = missing(side);
      expect(names()).toEqual(["Size 1", "Size 2", "Size 3"]);
      startPickingSizes();
      expect(button("apply").disabled).toBe(true);
      tapSquare(side);
      expect(button("apply").textContent).toContain("Add 1 size");
      button("apply").click();
      expect(isPickingSizes()).toBe(false);
      expect(names()).toEqual(["Size 1", "Size 2", "Size 3", "Size 4"]);
      expect([...lines.values()].map(sizeOf)).toEqual(["Size 1", "Size 2", "Size 3", "Size 4"]);
      expect(document.body.textContent).toContain(`Added Size ${place}.`);
      Engine.commitHistory();
      Engine.undo();
      expect(names()).toEqual(["Size 1", "Size 2", "Size 3"]);
    });

    it("can be one that doesn't close", () => {
      square(320, "#ff0000");
      square(400, "#0000ff");
      Engine.giveStyleSizesLayers([...layer.children].map((l) => Engine.sizeStyleKeyOf(l)!));
      const open = new scope.Path({ segments: [[220, 580], [220, 220], [580, 220]], strokeColor: "#00aa00", strokeWidth: 2 });
      startPickingSizes();
      tapSquare(360);
      button("apply").click();
      expect(sizeOf(open)).toBe("Size 2");
    });

    it("leaves the lines of the sizes there are, and ones beside none of them", () => {
      missing(360);
      new scope.Path.Line({ from: [900, 100], to: [900, 700], strokeColor: "#00ffff", strokeWidth: 2 });
      startPickingSizes();
      tapSquare(320);
      expect(button("apply").disabled).toBe(true);
      handlePickSizesTap(new scope.Point(900, 400), 5);
      button("apply").click();
      expect(document.body.textContent).toContain("aren't beside the other sizes");
      expect(isPickingSizes()).toBe(true);
      expect(names()).toEqual(["Size 1", "Size 2", "Size 3"]);
    });

    it("is only for sizes the app numbered: others have names of their own", () => {
      missing(360);
      expect(Engine.canAddMissedSizes()).toBe(true);
      Engine.settings.patternLayers = Engine.settings.patternLayers!.map((l, i) => ({ ...l, name: ["8", "10", "14"][i] }));
      expect(Engine.canAddMissedSizes()).toBe(false);
    });
  });
});
