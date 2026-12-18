import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import "../alterations/blend-sizes";
import { outlineOf } from "./dart-geometry";
import type { SavedAlteration, SlashSettings } from "./types";

const P = (x: number, y: number) => new paper.Point(x, y);

/** A front 800 wide and 1600 tall with its centre on the left, and beside it a back 600 wide and 1500 tall. */
describe("Repeating a step on another piece", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const layer = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const steps = (start: string) => AlterEngine.alterationSteps(altered(start));
  const altered = (start: string) => scope.project.layers.find((l) => l.name.startsWith(start) && AlterEngine.alterationSteps(l).length > 0)!;

  /** A piece with a slanted side and a straight centre, on its left or right. */
  function draw(name: string, x: number, y: number, width: number, height: number, centre: "left" | "right" = "left") {
    const piece = new scope.Layer({ name });
    const at = (across: number, down: number) => P(centre === "left" ? x + across * width : x + width - across * width, y + down);
    new scope.Path({ segments: [at(0, 0), at(0.9, 0), at(1, height / 2), at(0.9, height), at(0, height)], closed: true, strokeColor: "black", parent: piece });
    return piece;
  }
  function pick(name: string) {
    layer(name).activate();
    Engine.settings.activeLayerName = name;
  }
  function apply(amount: number) {
    alter.spreadAmount = amount;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
  }
  const heightOf = (name: string) => outlineOf(layer(name))!.bounds.height;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowanceUnit("in");
    AlterEngine.setSeamAllowance("0");
    draw("Front", 0, 0, 800, 1600);
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("repeats a lengthen at the same height from the bottom, as a step of its own", () => {
    draw("Back", 1000, 300, 600, 1500);
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(2);
    const front = altered("Front");
    expect(AlterEngine.repeatPieces(front).map((l) => l.name)).toEqual(["Back"]);
    const cut = steps("Front")[0].settings as SlashSettings;

    AlterEngine.repeatStep(front, 0, layer("Back"));
    expect(alter.mode).toBe("slash_spread");
    expect(alter.lengthen).toBe(true);
    expect(alter.spreadAmount).toBe(2);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(1800 - alter.slashStart!.y).toBeCloseTo(1600 - cut.slashStart!.y, 3);
    expect(heightOf(alter.alteredLayerName!)).toBeCloseTo(1500 + 192, 1);
    AlterEngine.commitAlteration();
    expect(steps("Back").map((s) => s.type)).toEqual(["slash_spread"]);

    // Separate: changing the back leaves the front.
    AlterEngine.changeStep(altered("Back"), 0);
    apply(1);
    expect(heightOf(altered("Back").name)).toBeCloseTo(1500 + 96, 1);
    expect(heightOf(altered("Front").name)).toBeCloseTo(1600 + 192, 1);
  });

  it("cancelled, leaves both pieces as they were", () => {
    draw("Back", 1000, 300, 600, 1500);
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(2);
    const names = scope.project.layers.map((l) => l.name);
    AlterEngine.repeatStep(altered("Front"), 0, layer("Back"));
    AlterEngine.cancelAlteration();
    expect(scope.project.layers.map((l) => l.name)).toEqual(names);
    expect(heightOf("Back")).toBeCloseTo(1500, 3);
    expect(layer("Back").visible).toBe(true);
  });

  it("turns a pivot over for a piece facing the other way, and moves the same part", () => {
    draw("Back", 1000, 0, 800, 1600, "right");
    pick("Front");
    AlterEngine.startAlteration("slash_spread");
    apply(1);
    const front = outlineOf(altered("Front"))!;
    AlterEngine.repeatStep(altered("Front"), 0, layer("Back"));
    AlterEngine.commitAlteration();
    const back = outlineOf(altered("Back"))!;
    expect(back.area).not.toBeCloseTo(outlineOf(layer("Back"))!.area, 0);
    // The front turned over about the line between them is the back.
    for (const s of front.segments) expect(back.getNearestPoint(P(1800 - s.point.x, s.point.y)).getDistance(P(1800 - s.point.x, s.point.y))).toBeLessThan(0.5);
  });

  it("repeats a tummy adjustment, with its marks on the other piece's seams", () => {
    draw("Back", 1000, 100, 700, 1600, "right");
    pick("Front");
    AlterEngine.startAlteration("tummy_adjustment");
    AlterEngine.setTummyDarts(2);
    apply(1);
    AlterEngine.repeatStep(altered("Front"), 0, layer("Back"));
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(AlterEngine.tummyDarts()).toBe(2);
    const on = outlineOf(layer("Back"))!;
    const marks = AlterEngine.openDefinition()!.handles!();
    for (const { point } of marks) expect(on.getNearestPoint(point).getDistance(point)).toBeLessThan(0.01);
    // Its centre's on the right.
    expect(marks.find((m) => m.key === "centre")!.point.x).toBeCloseTo(1700, 3);
  });

  it("repeats a later step from the piece as it was before that step, on a piece that has steps of its own", () => {
    draw("Back", 1000, 0, 800, 1600);
    pick("Back");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(1);
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(3);
    AlterEngine.startAlteration("dart");
    apply(0.75);
    const before = scope.project.layers.length;
    AlterEngine.repeatStep(altered("Front"), 1, altered("Back"));
    expect(alter.mode).toBe("dart");
    expect(alter.spreadAmount).toBe(0.75);
    AlterEngine.commitAlteration();
    expect(steps("Back").map((s) => s.type)).toEqual(["slash_spread", "dart"]);
    expect(steps("Front")).toHaveLength(2);
    expect(scope.project.layers.length).toBe(before);
  });

  it("keeps the amount where the places don't fit, with the marks where a new one's would be", () => {
    draw("Back", 1000, 0, 800, 1600);
    pick("Front");
    AlterEngine.startAlteration("tummy_adjustment");
    apply(1);
    // Saved with its marks in places that don't make an adjustment.
    const front = altered("Front");
    const saved = AlterEngine.alterationSteps(front)[0];
    const settings = { ...(saved.settings as object), side: { x: 0, y: 1500 }, centre: { x: 0, y: 1500 } };
    front.data = { ...front.data, alterationSteps: [{ ...saved, settings } as SavedAlteration] };
    AlterEngine.repeatStep(front, 0, layer("Back"));
    expect(alter.spreadAmount).toBe(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
  });

  it("isn't offered for a bust adjustment", () => {
    expect(AlterEngine.canRepeat({ type: "bust_adjustment", v: 1, originalLayerName: "Front", settings: {} })).toBe(false);
    expect(AlterEngine.canRepeat({ type: "slash_spread", v: 1, originalLayerName: "Front", settings: {} })).toBe(true);
  });
});
