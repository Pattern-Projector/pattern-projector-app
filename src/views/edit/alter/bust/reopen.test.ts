/**
 * A bust adjustment with its marks put on the piece by hand: it shows what it'll be as soon as
 * it's set, and opening it again shows the same.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import type { BustTemplate } from "../types";

const IN = 96;
let scope: paper.PaperScope;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);
const t = () => AlterEngine.alterState.bustTemplate as BustTemplate;
const mark = (n: string) => ((t().extraPoints?.[n] ?? (t() as unknown as Record<string, paper.Point>)[n]) as paper.Point).clone();
/** Drags a mark the way a pointer does: a little at a time, then let go. */
const drag = (n: string, to: paper.Point) => {
  const from = mark(n);
  for (let i = 1; i <= 8; i++) AlterEngine.updateBustHandle(n, from.add(to.subtract(from).multiply(i / 8)));
  AlterEngine.settleBustMarks();
};
/** The altered piece's lines, point by point. */
const drawn = () => {
  const piece = scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
  const paths = piece.getItems({ class: paper.Path, match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper }) as paper.Path[];
  return paths.map((p) => p.segments.map((s) => `${Math.round(s.point.x)},${Math.round(s.point.y)}`).join(" "));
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

describe("a bust adjustment with its marks put on by hand", () => {
  for (const endsAtWaist of [true, false]) {
    for (const direction of ["add", "remove"] as const) {
      it(`${endsAtWaist ? "at the waist" : "past the waist"}, ${direction === "add" ? "FBA" : "SBA"}: the same when opened again`, () => {
        AlterEngine.startBustAdjustment();
        AlterEngine.setBustPatternType("waist_dart");
        AlterEngine.setBustEndsAtWaist(endsAtWaist);
        // Away from the piece to start, then each mark dragged onto it.
        AlterEngine.initBustTemplate(new scope.Rectangle(160, 160, 8 * IN, (15 * IN) / 0.85));
        drag("waistCenter", at(0, 17.5));
        drag("cfNeck", at(0, 3.5));
        drag("waistSide", at(10, 17.5));
        drag("armscyeSide", at(10, 8.5));
        drag("armholePoint5", at(7.6, 6.6));
        drag("waistDartPoint", at(3.75, 11.5));
        drag("waistDartLeft", at(3.2, 17.5));
        drag("waistDartRight", at(4.3, 17.5));
        AlterEngine.applyBustAdjust(0.375, "in", direction);
        const shown = drawn();
        AlterEngine.commitAlteration();
        Engine.settings.activeLayerName = "Bodice (Altered)";
        AlterEngine.startBustAdjustment();
        expect(drawn()).toEqual(shown);
        // The centre front stays straight up and down: the piece isn't turned.
        const cf = shown.join(" ").split(" ").filter((p) => p.startsWith("60,"));
        expect(cf.length).toBeGreaterThan(1);
      });
    }
  }

  it("leaves the marks where they were let go: cutting the piece again doesn't move them", () => {
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    AlterEngine.initBustTemplate(new scope.Rectangle(160, 160, 8 * IN, (15 * IN) / 0.85));
    // The waist dart's go on the pattern's own dart once they're near it.
    const names = ["waistCenter", "cfNeck", "waistSide", "armscyeSide", "armholePoint5", "apex"];
    const all = () => names.map((n) => mark(n));
    const targets: [string, paper.Point][] = [["waistCenter", at(0, 17.5)], ["cfNeck", at(0, 3.5)], ["waistSide", at(10, 17.5)], ["armscyeSide", at(10, 8.5)]];
    for (const [n, to] of targets) {
      const from = mark(n);
      for (let i = 1; i <= 8; i++) AlterEngine.updateBustHandle(n, from.add(to.subtract(from).multiply(i / 8)));
      const before = all();
      AlterEngine.settleBustMarks();
      all().forEach((p, i) => expect(p.getDistance(before[i]), `${names[i]} after ${n}`).toBeLessThan(0.5));
    }
  });
});
