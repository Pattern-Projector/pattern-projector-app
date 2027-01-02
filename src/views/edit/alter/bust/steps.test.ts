/** A bust adjustment is one of a piece's steps: before or after a lengthen, on the one piece. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";

const IN = 96;
let scope: paper.PaperScope;
const layerNamed = (name: string) => scope.project.layers.find((l) => l.name === name);
const pieces = () => scope.project.layers.map((l) => l.name).filter((n) => n.startsWith("Bodice")).sort();
const types = (layer: paper.Layer) => AlterEngine.alterationSteps(layer).map((s) => s.type);
const outline = (layer: paper.Layer) =>
  (layer.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !i.parent?.data?.isHelper }) as paper.Path[])
    .reduce((box, p) => box.unite(p.bounds), (layer.children[0] as paper.Path).bounds);

beforeEach(() => {
  scope = new paper.PaperScope();
  scope.setup(new paper.Size(1200, 2000));
  Engine.setPaperScope(scope);
  Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  Engine.settings.zoom = 1;
  Engine.resetHistory();
  const layer = new scope.Layer({ name: "Bodice" });
  const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);
  const pts: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [4.3, 17.5], [3.75, 11.5], [3.2, 17.5], [0, 17.5]];
  new scope.Path({ segments: pts.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black", parent: layer });
  layer.activate();
  Engine.settings.activeLayerName = layer.name;
});

afterEach(() => {
  AlterEngine.cancelAlteration();
  scope.project.clear();
});

function bust(amount: number) {
  AlterEngine.startBustAdjustment();
  AlterEngine.setBustPatternType("waist_dart");
  AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
  AlterEngine.applyBustAdjust(amount, "in", "add");
  AlterEngine.commitAlteration();
}

function lengthen(amount: number) {
  AlterEngine.startAlteration("slash_spread", "lengthen");
  AlterEngine.applySpread(amount);
  AlterEngine.commitAlteration();
}

describe("a bust adjustment among a piece's steps", () => {
  it("then a lengthen: one piece, with both listed", () => {
    bust(1);
    Engine.settings.activeLayerName = "Bodice (Altered)";
    lengthen(1);
    expect(pieces()).toEqual(["Bodice", "Bodice (Altered)"]);
    expect(types(layerNamed("Bodice (Altered)")!)).toEqual(["bust_adjustment", "slash_spread"]);
    expect(layerNamed("Bodice (Altered)")!.visible).toBe(true);
  });

  it("after a lengthen: one piece, with both listed", () => {
    lengthen(1);
    Engine.settings.activeLayerName = "Bodice (Altered)";
    bust(1);
    expect(pieces()).toEqual(["Bodice", "Bodice (Altered)"]);
    expect(types(layerNamed("Bodice (Altered)")!)).toEqual(["slash_spread", "bust_adjustment"]);
  });

  it("can be changed under a lengthen, which is done again on it", () => {
    bust(1);
    Engine.settings.activeLayerName = "Bodice (Altered)";
    lengthen(1);
    const before = outline(layerNamed("Bodice (Altered)")!);
    AlterEngine.changeStep(layerNamed("Bodice (Altered)")!, 0);
    AlterEngine.applyBustAdjust(2, "in", "add");
    AlterEngine.commitAlteration();
    const piece = layerNamed("Bodice (Altered)")!;
    expect(pieces()).toEqual(["Bodice", "Bodice (Altered)"]);
    expect(types(piece)).toEqual(["bust_adjustment", "slash_spread"]);
    // A bigger FBA: wider still, and still lengthened.
    expect(outline(piece).width).toBeGreaterThan(before.width);
    const { height } = outline(piece);
    AlterEngine.deleteAlterationStep(piece, 1);
    expect(height - outline(layerNamed("Bodice (Altered)")!).height).toBeGreaterThan(0.8 * IN);
  });

  it("taking off the lengthen leaves the bust adjustment", () => {
    bust(1);
    Engine.settings.activeLayerName = "Bodice (Altered)";
    lengthen(1);
    AlterEngine.deleteAlterationStep(layerNamed("Bodice (Altered)")!, 1);
    expect(pieces()).toEqual(["Bodice", "Bodice (Altered)"]);
    expect(types(layerNamed("Bodice (Altered)")!)).toEqual(["bust_adjustment"]);
  });
});
