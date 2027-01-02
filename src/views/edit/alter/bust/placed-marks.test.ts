/** A mark of the bust template that's been placed stays there while the others are dragged. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import type { BustPatternType } from "../types";

const IN = 96;
let scope: paper.PaperScope;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);
/** The marks as they're drawn. */
const drawn = (): Record<string, paper.Point> =>
  Object.fromEntries(AlterEngine.alterState.helperGroup!.children.filter((c) => c.data?.isBustHandle).map((c) => [c.data.isBustHandle as string, c.bounds.center]));
const drag = (name: string, to: paper.Point) => {
  const from = drawn()[name];
  for (let i = 1; i <= 8; i++) AlterEngine.updateBustHandle(name, from.add(to.subtract(from).multiply(i / 8)));
  AlterEngine.settleBustMarks();
};
const ON_PIECE: Record<string, [number, number]> = {
  waistCenter: [0, 17.5], cfNeck: [0, 3.5], waistSide: [10, 17.5], armscyeSide: [10, 8.5], armholePoint5: [7.6, 6.6], apex: [3.75, 10],
  neckPoint: [2.1, 2.5], shoulderPoint: [5.35, 0.9], sideDartPoint: [6.5, 11.5], sideDartUpper: [10, 11], sideDartLower: [10, 12], sideDartCentre: [10, 11.6],
  waistDartPoint: [3.75, 11.5], waistDartLeft: [3.2, 17.5], waistDartRight: [4.3, 17.5], waistDartCentre: [3.8, 17.5],
};

beforeEach(() => {
  scope = new paper.PaperScope();
  scope.setup(new paper.Size(1200, 2000));
  Engine.setPaperScope(scope);
  Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  Engine.settings.zoom = 1;
  Engine.resetHistory();
  const layer = new scope.Layer({ name: "Bodice" });
  const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [4.3, 17.5], [3.75, 11.5], [3.2, 17.5], [0, 17.5]];
  new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black", parent: layer });
  layer.activate();
  Engine.settings.activeLayerName = layer.name;
});

afterEach(() => {
  AlterEngine.cancelAlteration();
  scope.project.clear();
});

describe("placed marks of the bust template", () => {
  for (const style of ["dartless", "darted", "waist_dart", "waist_darted"] as BustPatternType[]) {
    const start = () => {
      AlterEngine.startBustAdjustment();
      AlterEngine.setBustPatternType(style);
      AlterEngine.initBustTemplate(new scope.Rectangle(160, 160, 8 * IN, (15 * IN) / 0.85));
      return Object.keys(drawn()).filter((name) => name in ON_PIECE);
    };
    for (const backwards of [false, true]) {
      it(`${style}: stay put while the rest are placed${backwards ? ", from the last" : ""}`, () => {
        const names = start();
        if (backwards) names.reverse();
        const placed: string[] = [];
        for (const name of names) {
          const before = drawn();
          drag(name, at(...ON_PIECE[name]));
          const after = drawn();
          for (const other of placed) expect(after[other].getDistance(before[other]), `${other} after ${name}`).toBeLessThan(0.01);
          placed.push(name);
        }
      });
    }

    it(`${style}: all stay put when it's opened again`, () => {
      for (const name of start()) drag(name, at(...ON_PIECE[name]));
      AlterEngine.applyBustAdjust(0.375, "in", "add");
      AlterEngine.commitAlteration();
      Engine.settings.activeLayerName = "Bodice (Altered)";
      AlterEngine.startBustAdjustment();
      AlterEngine.applyBustAdjust(0, "in", "add");
      const before = drawn();
      drag("waistSide", before.waistSide.add(new scope.Point(-40, 10)));
      const after = drawn();
      for (const name of Object.keys(ON_PIECE)) {
        if (name !== "waistSide" && before[name]) expect(after[name].getDistance(before[name]), name).toBeLessThan(0.01);
      }
    });
  }

  it("stay put when the style's changed between a princess seam and the others", () => {
    for (const [from, to] of [["waist_dart", "princess"], ["princess", "waist_dart"]] as [BustPatternType, BustPatternType][]) {
      AlterEngine.startBustAdjustment();
      AlterEngine.setBustPatternType(from);
      AlterEngine.initBustTemplate(new scope.Rectangle(160, 160, 8 * IN, (15 * IN) / 0.85));
      for (const name of ["waistSide", "apex"]) drag(name, at(...ON_PIECE[name]));
      AlterEngine.setBustPatternType(to);
      const before = drawn();
      drag("waistCenter", before.waistCenter.add(new scope.Point(50, 20)));
      const after = drawn();
      for (const name of ["waistSide", "apex"]) expect(after[name].getDistance(before[name]), `${name}, ${from} to ${to}`).toBeLessThan(0.01);
      AlterEngine.cancelAlteration();
      Engine.settings.activeLayerName = "Bodice";
    }
  });
});
