import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";

const IN = 96;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);

/** A bodice front with only a waist dart, as the template draws one, and a little below the waist. */
function waistDartBodice(scope: paper.PaperScope) {
  const layer = new scope.Layer({ name: "Bodice" });
  layer.activate();
  const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [4.3, 17.5], [0, 17.5]];
  new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
  new scope.Path({ segments: [at(3.2, 17.5), at(3.75, 11.5), at(4.3, 17.5)], strokeColor: "black" });
  Engine.settings.activeLayerName = layer.name;
}

describe("bust adjustment: waist dart only", () => {
  beforeEach(() => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory("Opened");
    waistDartBodice(scope);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    // The template's waist on the piece, 17 in down.
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
  });

  it("has a waist dart and no side dart", () => {
    const keys = Object.keys(AlterEngine.alterState.bustTemplate!.extraPoints || {});
    expect(keys).toEqual(["waistDartCentre", "waistDartPoint", "waistDartLeft", "waistDartRight"]);
  });

  it("turns the side out by the amount, keeps the side seam's length, and puts what's added into the waist dart", () => {
    const base = AlterEngine.alterState.baseBustTemplate!;
    const baseSide = base.armscyeSide.getDistance(base.waistSide);
    const baseWaist = base.waistCenter.getDistance(base.waistSide);
    const baseDart = base.extraPoints!.waistDartLeft.getDistance(base.extraPoints!.waistDartRight);

    AlterEngine.applyBustAdjust(1, "in", "add");
    const t = AlterEngine.alterState.bustTemplate!;
    const out = t.waistSide.subtract(base.waistSide).dot(base.waistSide.subtract(base.waistCenter).normalize());
    expect(out).toBeGreaterThan(0.9 * IN);
    expect(out).toBeLessThan(1.1 * IN);
    expect(t.armscyeSide.getDistance(t.waistSide)).toBeCloseTo(baseSide, 0);

    // The waist sews up the same size: the dart takes up all of what was added.
    const waist = t.waistCenter.getDistance(t.waistSide);
    const dart = t.extraPoints!.waistDartLeft.getDistance(t.extraPoints!.waistDartRight);
    expect(dart).toBeGreaterThan(baseDart + 0.8 * IN);
    expect(waist - dart).toBeCloseTo(baseWaist - baseDart, -1);
  });

  it("takes in (SBA): the dart gets narrower", () => {
    const base = AlterEngine.alterState.baseBustTemplate!;
    const baseDart = base.extraPoints!.waistDartLeft.getDistance(base.extraPoints!.waistDartRight);
    AlterEngine.applyBustAdjust(0.25, "in", "remove");
    const t = AlterEngine.alterState.bustTemplate!;
    expect(t.extraPoints!.waistDartLeft.getDistance(t.extraPoints!.waistDartRight)).toBeLessThan(baseDart);
  });

  it("applied: the waist dart's legs are drawn on the piece, and no side dart", () => {
    AlterEngine.applyBustAdjust(1, "in", "add");
    AlterEngine.commitBustAlteration();
    const legs = Engine.paperScope!.project.getItems({ match: (i: paper.Item) => !!i.data?.isDartLeg });
    expect(legs.map((l) => l.data.dartType).sort()).toEqual(["waist", "waist"]);
  });
});
