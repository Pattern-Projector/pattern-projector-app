import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { importInitialSvg } from "../import-initial";

vi.mock("@/worker/svg-processor", () => ({ inlineStyles: (svg: string) => svg }));

/** A saved file starts at its drawing's corner, so a piece that grew past it comes back moved over. */
describe("An alteration in a pattern saved and opened again", () => {
  let scope: paper.PaperScope;
  const piece = () => scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
  const outline = (l: paper.Layer) =>
    (l.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[])
      .sort((a, b) => b.bounds.area - a.bounds.area)[0];

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const layer = new scope.Layer({ name: "Skirt" });
    layer.activate();
    Engine.settings.activeLayerName = "Skirt";
    new scope.Path.Rectangle({ point: [0, 0], size: [960, 1920], strokeColor: "black", parent: layer });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("has its marks where they were on the piece, so changing it gives the same piece", async () => {
    AlterEngine.startAlteration("tummy_adjustment");
    const { moveHandle } = AlterEngine.openDefinition()!;
    for (const [key, x, y] of [["centreTop", 0, 0], ["sideTop", 960, 0], ["centre", 0, 384], ["side", 960, 384]] as const) moveHandle!(key, new scope.Point(x, y));
    AlterEngine.alterState.spreadAmount = 1;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    const made = outline(piece());
    // Past the corner it was drawn from.
    expect(made.bounds.top).toBeLessThan(-90);
    const { width, height, area } = made.bounds;

    const svg = Engine.exportSVG();
    scope.project.clear();
    await importInitialSvg(svg, "Skirt.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    expect(outline(piece()).bounds.height).toBeCloseTo(height, 1);

    AlterEngine.changeStep(piece(), 0);
    const working = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
    const again = outline(working).bounds;
    expect(again.width).toBeCloseTo(width, 1);
    expect(again.height).toBeCloseTo(height, 1);
    expect(again.area).toBeCloseTo(area, -2);
  });

  it("keeps a cutting line that was drawn, its bend and the lines it replaced", async () => {
    const box = new paper.Rectangle(0, 0, 960, 1920);
    const layer = scope.project.layers[0];
    layer.removeChildren();
    for (const [from, to] of [[box.topLeft, box.topRight], [box.bottomRight, box.bottomLeft]]) new scope.Path({ segments: [from, to], strokeColor: "black", parent: layer });
    AlterEngine.startAlteration("cutting_line");
    AlterEngine.setCuttingLineWay("draw");
    // Bent out past the corner the file starts at.
    const left = AlterEngine.loopHitAt(new scope.Point(0, 960), 5)!;
    AlterEngine.bendLoop(left.index, new scope.Point(-100, 960));
    AlterEngine.commitAlteration();
    const { width, height, area } = outline(piece()).bounds;
    expect(width).toBeCloseTo(1060, 0);

    const svg = Engine.exportSVG();
    scope.project.clear();
    await importInitialSvg(svg, "Skirt.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    expect(outline(piece()).data.isCuttingLine).toBe(true);
    expect(piece().children.filter((c) => Engine.isOriginalLine(c))).toHaveLength(2);

    AlterEngine.changeStep(piece(), 0);
    AlterEngine.commitAlteration();
    const again = outline(piece()).bounds;
    expect(again.width).toBeCloseTo(width, 1);
    expect(again.height).toBeCloseTo(height, 1);
    expect(again.area).toBeCloseTo(area, -2);
  });

  it("leaves no empty piece behind, even one with a fabric outline", async () => {
    const svg = Engine.exportSVG();
    scope.project.clear();
    const empty = new scope.Layer({ name: "Pattern 2" });
    new scope.Path.Rectangle({ point: [0, 0], size: [10, 10], name: "fabricBoundary", parent: empty });
    await importInitialSvg(svg, "Skirt.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    expect(scope.project.layers.map((l) => l.name)).toEqual(["Skirt"]);
  });
});
