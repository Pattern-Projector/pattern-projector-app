import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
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
    Engine.resetHistory("Opened");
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

  it("is one step to undo", () => {
    square(320, "#ff0000");
    square(360, "#0000ff");
    Engine.resetHistory("Opened");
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
    Engine.resetHistory("Opened");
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

  it("says how many sizes were found, and none for lines that make no outlines", () => {
    square(320, "#ff0000");
    new scope.Path.Line({ from: [700, 100], to: [700, 300], strokeColor: "#0000ff", strokeWidth: 2 });
    const counts: number[] = [];
    Engine.settings.styleSizes = [...layer.children].map((l) => Engine.sizeStyleKeyOf(l)!);
    Engine.whenSizesFound((n) => counts.push(n));
    expect(counts).toEqual([0]);
  });
});
