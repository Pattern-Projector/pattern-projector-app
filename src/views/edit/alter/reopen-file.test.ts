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

  it("keeps the line marked as its cutting line", async () => {
    const layer = scope.project.layers[0];
    outline(layer).data.isCuttingLine = true;
    const svg = Engine.exportSVG();
    scope.project.clear();
    await importInitialSvg(svg, "Skirt.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    expect(outline(scope.project.layers.find((l) => l.name === "Skirt")!).data.isCuttingLine).toBe(true);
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
