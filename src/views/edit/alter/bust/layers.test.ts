import { describe, it, expect, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";

const IN = 96;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);

describe("bust adjustment and the pattern's layers", () => {
  afterEach(() => AlterEngine.cancelAlteration());

  it("keeps a hidden layer's lines hidden while the template is on, and once it's applied", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory("Opened");
    Engine.settings.patternLayers = [{ id: "S", name: "Size S", visible: true }, { id: "L", name: "Size L", visible: false }] as typeof Engine.settings.patternLayers;
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [0, 17.5]];
    const small = new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
    small.data = { layer: "S" };
    const large = new scope.Path({ segments: outline.map(([x, y]) => at(x * 1.1, y * 1.05)), closed: true, strokeColor: "red" });
    large.data = { layer: "L" };
    Engine.showPatternLayers();
    Engine.settings.activeLayerName = "Bodice";

    const shownOf = (l: paper.Layer, id: string) => (l.getItems({ match: (i: paper.Item) => i.data?.layer === id && i.className === "Path" }) as paper.Path[]).map((p) => p.visible);
    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    const working = () => scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
    expect(shownOf(working(), "L").every((v) => !v)).toBe(true);
    AlterEngine.applyBustAdjust(1, "in", "add");
    expect(shownOf(working(), "L").every((v) => !v)).toBe(true);
    expect(shownOf(working(), "S").some((v) => v)).toBe(true);
    const name = AlterEngine.alterState.alteredLayerName!;
    AlterEngine.commitAlteration();
    const done = scope.project.layers.find((l) => l.name === name)!;
    expect(shownOf(done, "L").every((v) => !v)).toBe(true);
  });
});
