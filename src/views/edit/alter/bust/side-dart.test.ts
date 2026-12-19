import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";

const IN = 96;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);

describe.each([
  ["darted", true],
  ["darted", false],
  ["waist_darted", true],
  ["waist_darted", false],
] as const)("bust adjustment: %s, ending at the waist: %s", (type, endsAtWaist) => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory("Opened");
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [0, 17.5]];
    new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(type);
    AlterEngine.setBustEndsAtWaist(endsAtWaist);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    AlterEngine.updateBustHandle("waistCenter", at(0, 17.5));
    AlterEngine.updateBustHandle("waistSide", at(10, 17.5));
  });

  // With a waist dart the side moves out at the waist too, and the dart takes that up.
  const waistOut = type === "waist_darted" ? 1 : 0;

  it.each([["add", 1], ["remove", -0.5]] as const)("moves the side below the dart (%s), level with the centre front", (direction, by) => {
    const sideX = () => AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower.x;
    AlterEngine.applyBustAdjust(0, "in", direction);
    const before = sideX();
    AlterEngine.applyBustAdjust(Math.abs(by), "in", direction);
    const t = AlterEngine.alterState.bustTemplate!;
    const base = AlterEngine.alterState.baseBustTemplate!;
    expect(by * (sideX() - before)).toBeGreaterThan(0);
    expect((t.waistSide.x - base.waistSide.x) / IN).toBeCloseTo(by * waistOut, 2);
    expect(t.waistSide.y).toBeCloseTo(t.waistCenter.y, 1);
  });

  if (type === "waist_darted") {
    it("puts what the side adds at the waist into the waist dart", () => {
      const width = () => {
        const extras = AlterEngine.alterState.bustTemplate!.extraPoints!;
        return Math.abs(extras.waistDartRight.x - extras.waistDartLeft.x) / IN;
      };
      const before = width();
      AlterEngine.applyBustAdjust(1, "in", "add");
      expect(width() - before).toBeGreaterThan(0.9);
      expect(width() - before).toBeLessThan(1.1);
    });
  }

  it("keeps a dragged lower dart leg where it was put", () => {
    AlterEngine.applyBustAdjust(1, "in", "add");
    const before = AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower.clone();
    const target = before.add(new scope.Point(0, 0.25 * IN));
    AlterEngine.updateBustHandle("sideDartLower", target);
    const after = AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower;
    expect(after.getDistance(target) / IN).toBeLessThan(0.15);
  });
});
