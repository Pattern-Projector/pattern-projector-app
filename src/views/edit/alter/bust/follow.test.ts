/** Dragging the bust template's marks onto the piece: the ones not placed yet follow, sensibly; a dart's only move themselves. */
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import type { BustTemplate } from "../types";

const IN = 96;
let scope: paper.PaperScope;

beforeEach(() => {
  scope = new paper.PaperScope();
  scope.setup(new paper.Size(1200, 2000));
  Engine.setPaperScope(scope);
  Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  Engine.settings.zoom = 1;
  Engine.resetHistory("Opened");
  const layer = new scope.Layer({ name: "Bodice" });
  const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);
  const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [4.3, 17.5], [0, 17.5]];
  new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black", parent: layer });
  Engine.settings.activeLayerName = layer.name;
  AlterEngine.startBustAdjustment();
  AlterEngine.setBustPatternType("waist_dart");
  AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
});

afterEach(() => {
  AlterEngine.cancelAlteration();
  scope.project.clear();
});

const template = () => AlterEngine.alterState.bustTemplate as BustTemplate;
const mark = (name: string): paper.Point => {
  const t = template();
  return ((t.extraPoints?.[name] ?? (t as unknown as Record<string, paper.Point>)[name]) as paper.Point).clone();
};
/** Drags a mark the way a pointer does: a little at a time. */
function drag(name: string, by: paper.Point) {
  const from = mark(name);
  for (let i = 1; i <= 10; i++) AlterEngine.updateBustHandle(name, from.add(by.multiply(i / 10)));
}

describe("placing the bust template's marks", () => {
  it("moves the whole template with the first mark", () => {
    const side = mark("waistSide");
    drag("waistDartPoint", new paper.Point(40, -30));
    expect(mark("waistSide").subtract(side).round()).toEqual(new paper.Point(40, -30));
  });

  it("leaves the outside marks where they are when a dart mark is dragged near one already placed", () => {
    drag("waistDartPoint", new paper.Point(10, 0));
    const outside = ["waistSide", "waistCenter", "cfNeck", "apex", "shoulderPoint"].map((n) => [n, mark(n)] as const);
    // The dart's leg, a short way from its point: swung a long way, it would throw the far marks off.
    drag("waistDartLeft", new paper.Point(-60, 40));
    for (const [n, was] of outside) expect(mark(n).getDistance(was), n).toBeLessThan(0.5);
  });

  it("leaves the rest where they are once three are placed", () => {
    drag("waistCenter", new paper.Point(0, 0));
    drag("cfNeck", new paper.Point(20, 0));
    drag("waistSide", new paper.Point(30, 40));
    const rest = ["apex", "armholePoint5", "neckPoint", "shoulderPoint"].map((n) => [n, mark(n)] as const);
    drag("armholePoint1", new paper.Point(-50, 30));
    for (const [n, was] of rest) expect(mark(n).getDistance(was), n).toBeLessThan(0.5);
  });

  it("fits the marks not shown (shoulder, neck) to those placed, stretching if need be", () => {
    // The waist dart style doesn't show the shoulder: it's fitted to the marks placed.
    drag("waistCenter", new paper.Point(0, 0));
    const shoulder = mark("shoulderPoint");
    const side = mark("waistSide");
    const centre = mark("waistCenter");
    // Moving the side waist out widens the template across, and the shoulder follows that, not just a turn.
    drag("cfNeck", new paper.Point(0, 0));
    drag("waistSide", side.subtract(centre).multiply(0.2));
    expect(mark("shoulderPoint").getDistance(shoulder)).toBeGreaterThan(1);
  });

});
