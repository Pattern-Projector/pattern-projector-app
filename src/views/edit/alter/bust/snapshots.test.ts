/**
 * What the bust adjustment makes, in every style, kept as snapshots: so changing how it's built
 * (not what it does) can be checked against what it made before. Each is applied, opened again
 * and applied again, which mustn't change it.
 */
import { describe, it, expect, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import type { BustPatternType } from "../types";

const IN = 96;
const r = (n: number) => Math.round(n * 10) / 10;

let scope: paper.PaperScope;

function setUp() {
  scope = new paper.PaperScope();
  scope.setup(new paper.Size(1200, 2000));
  Engine.setPaperScope(scope);
  Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  Engine.settings.zoom = 1;
  Engine.resetHistory();
}

/** Every line on the pieces that aren't hidden, by piece, point by point. */
function drawn(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const layer of scope.project.layers) {
    if (!layer.visible) continue;
    const paths = layer.getItems({
      match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !i.parent?.data?.isHelper,
    }) as paper.Path[];
    out[layer.name] = paths.map((p) =>
      `${p.closed ? "closed" : "open"}${p.dashArray?.length ? " dashed" : ""}: ` +
      p.segments.map((s) => `${r(s.point.x)},${r(s.point.y)}` + (s.handleIn.isZero() && s.handleOut.isZero() ? "" : ` (${r(s.handleIn.x)},${r(s.handleIn.y)} ${r(s.handleOut.x)},${r(s.handleOut.y)})`)).join(" "),
    ).sort();
  }
  return out;
}

/** Each altered piece's record as the app saved it before the registry: its settings beside the type. */
function asSavedBefore() {
  for (const layer of scope.project.layers) {
    const record = layer.data?.alterationRecord;
    if (!record?.settings) continue;
    const old = { ...record, ...record.settings };
    delete old.v;
    delete old.settings;
    delete old.parts;
    layer.data.alterationRecord = old;
  }
}

/**
 * Applies the open bust adjustment, then opens it again and applies it again: the same either
 * way. Then the same again from a record saved before the registry.
 */
function applyTwice(altered: () => paper.Layer) {
  AlterEngine.commitAlteration();
  const first = drawn();
  AlterEngine.reopenAlteration(altered());
  AlterEngine.commitAlteration({ again: true });
  expect(drawn()).toEqual(first);
  asSavedBefore();
  AlterEngine.reopenAlteration(altered());
  AlterEngine.commitAlteration({ again: true });
  expect(drawn()).toEqual(first);
  return first;
}

const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);

/** A bodice front with a waist dart, a little below the waist. */
function bodice() {
  const layer = new scope.Layer({ name: "Bodice" });
  layer.activate();
  const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [4.3, 17.5], [0, 17.5]];
  new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
  new scope.Path({ segments: [at(3.2, 17.5), at(3.75, 11.5), at(4.3, 17.5)], strokeColor: "black" });
  Engine.settings.activeLayerName = layer.name;
}

afterEach(() => {
  AlterEngine.cancelAlteration();
  scope.project.clear();
});

describe("a new bust adjustment", () => {
  it("starts with the piece ending at the waist", () => {
    setUp();
    bodice();
    AlterEngine.startBustAdjustment();
    expect(AlterEngine.alterState.bustEndsAtWaist).toBe(true);
  });
});

describe("bust adjustment, as made", () => {
  const styles: BustPatternType[] = ["dartless", "darted", "waist_dart", "waist_darted"];
  for (const style of styles) {
    for (const endsAtWaist of [false, true]) {
      for (const direction of ["add", "remove"] as const) {
        it(`${style}, ${endsAtWaist ? "ends at the waist" : "below the waist"}, ${direction === "add" ? "full" : "small"}`, () => {
          setUp();
          bodice();
          AlterEngine.startBustAdjustment();
          AlterEngine.setBustPatternType(style);
          AlterEngine.setBustEndsAtWaist(endsAtWaist);
          AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
          AlterEngine.applyBustAdjust(1, "in", direction);
          const name = AlterEngine.alterState.alteredLayerName!;
          expect(applyTwice(() => scope.project.layers.find((l) => l.name === name)!)).toMatchSnapshot();
        });
      }
    }
  }

  for (const style of ["princess", "princess_shoulder"] as BustPatternType[]) {
    for (const direction of ["add", "remove"] as const) {
      it(`${style}, ${direction === "add" ? "full" : "small"}`, () => {
        setUp();
        const cf = new scope.Layer({ name: "Centre front" });
        new scope.Path({
          segments: [[1520, 330], [1650, 300], [1950, 300], [1950, 1350], [1510, 1350], [[1490, 800], [0, 200], [0, -200]]],
          closed: true,
          strokeColor: "#000000",
          parent: cf,
        });
        const side = new scope.Layer({ name: "Side front" });
        side.activate();
        Engine.settings.activeLayerName = "Side front";
        const outline = new scope.Path({
          segments: [[230, 100], [[300, 160], [-40, 0], [0, 0]], [400, 180], [400, 450], [190, 450], [[170, 280], [0, 60], [0, -60]]],
          closed: true,
          strokeColor: "black",
        });
        outline.scale(3, new scope.Point(0, 0));
        AlterEngine.startBustAdjustment();
        AlterEngine.setBustPatternType(style);
        AlterEngine.choosePrincessCentreFront(cf);
        const marks = style === "princess"
          ? [["apex", 600, 810], ["armholePoint5", 695, 304], ["waistCenter", 574, 1346], ["waistSide", 1196, 1347], ["cfSeamWaist", 1514, 1346], ["cfSeamTop", 1524, 334]]
          : [["apex", 600, 810], ["shoulderPoint", 695, 304], ["waistCenter", 574, 1346], ["waistSide", 1196, 1347], ["cfSeamWaist", 1514, 1346], ["cfSeamTop", 1524, 334]];
        for (const [mark, x, y] of marks as [string, number, number][]) AlterEngine.updateBustHandle(mark, new scope.Point(x, y));
        AlterEngine.alterState.princessOverlapPx = direction === "remove" ? 24 : 0;
        AlterEngine.applyBustAdjust(1, "in", direction);
        const name = AlterEngine.alterState.alteredLayerName!;
        expect(applyTwice(() => scope.project.layers.find((l) => l.name === name)!)).toMatchSnapshot();
      });
    }
  }
});
