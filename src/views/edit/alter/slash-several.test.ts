import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import type { SlashSettings } from "./types";

/** A piece 400 wide and 300 tall (100 to 500 across, 100 to 400 down), cut upright at x = 200, 300 and 400. */
describe("A slash and spread with several cuts", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const outline = () => {
    const layer = scope.project.layers.find((l) => l.name === (alter.alteredLayerName ?? Engine.settings.activeLayerName))!;
    return layer.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper })[0] as paper.Path;
  };
  const has = (x: number, y: number) => outline().segments.some((s) => s.point.getDistance(P(x, y)) < 0.01);

  function cutThree(type: "pivot" | "parallel") {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0");
    alter.spreadType = type;
    // Down the piece: the part to its right moves.
    AlterEngine.performSlash(P(200, 50), P(200, 450), []);
    AlterEngine.setSeveralCuts(true);
    alter.slashSeveral = { cuts: 3, apart: 100 };
    AlterEngine.applySpread(0);
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Sleeve" });
    piece.activate();
    Engine.settings.activeLayerName = "Sleeve";
    new scope.Path.Rectangle({ point: [100, 100], size: [400, 300], strokeColor: "black", parent: piece });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("spaces new cuts evenly over the side that moves", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.performSlash(P(200, 50), P(200, 450), []);
    AlterEngine.setSeveralCuts(true);
    // 300 past the cut, in three, to the nearest quarter inch.
    expect(alter.slashSeveral).toEqual({ cuts: 3, apart: 96 });
    AlterEngine.setSeveralCuts(false);
    expect(alter.slashSeveral).toBeNull();
  });

  it("shares an even spread between the cuts", () => {
    cutThree("parallel");
    AlterEngine.applySpread(3);
    expect(outline().bounds.width).toBeCloseTo(400 + 3 * 96, 3);
    expect(outline().bounds.height).toBeCloseTo(300, 3);
    // Each cut opens an inch, after the ones before it.
    for (const x of [200, 296, 396, 492, 592, 688]) expect(has(x, 100)).toBe(true);
    expect(has(100, 100)).toBe(true);
  });

  it("opens as a fan when it pivots, the hinged edge staying as long", () => {
    cutThree("pivot");
    AlterEngine.applySpread(3);
    const pts = outline().segments.map((s) => s.point);
    expect(has(100, 100) && has(100, 400)).toBe(true);
    // The last part has turned by all three turns: an inch each at 300 from the hinge.
    const total = (3 * 96) / 300;
    const right = [...pts].sort((a, b) => b.x - a.x);
    const side = outline().curves.find((c) => Math.abs(c.length - 300) < 0.01 && c.getPointAt(0).x > 350)!;
    expect(right[0].x).toBeGreaterThan(500);
    const lean = Math.abs(Math.atan2(side.point2.x - side.point1.x, side.point2.y - side.point1.y));
    expect(Math.min(lean, Math.PI - lean)).toBeCloseTo(total, 3);
    // 400 round the hinged edge still; three inches (less the chords) more round the other.
    expect(outline().length).toBeGreaterThan(1400 + 3 * 95);
    expect(outline().length).toBeLessThan(1400 + 3 * 96.01);
  });

  it("a cut past the edge of the piece takes no share", () => {
    cutThree("parallel");
    alter.slashSeveral = { cuts: 5, apart: 100 };
    AlterEngine.applySpread(4);
    expect(outline().bounds.width).toBeCloseTo(400 + 4 * 96, 3);
  });

  it("overlaps as much as asked", () => {
    cutThree("parallel");
    AlterEngine.applySpread(1.5, "in", "remove");
    expect(outline().bounds.width).toBeCloseTo(400 - 1.5 * 96, 3);
  });

  it("an L or a relief cut goes back to one cut", () => {
    cutThree("pivot");
    AlterEngine.setCutShape("l");
    expect(alter.slashSeveral).toBeNull();
    AlterEngine.setSeveralCuts(true);
    expect(AlterEngine.cutShape()).toBe("straight");
    AlterEngine.setRelief(true);
    expect(alter.slashSeveral).toBeNull();
  });

  it("is saved with the step, and opens as it was", () => {
    cutThree("pivot");
    AlterEngine.applySpread(3);
    const made = outline().segments.map((s) => [s.point.x, s.point.y]);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === Engine.settings.activeLayerName)!;
    const saved = AlterEngine.alterationSteps(piece)[0].settings as SlashSettings;
    expect(saved.several).toEqual({ cuts: 3, apart: 100 });
    expect(alter.slashSeveral).toBeNull();
    AlterEngine.changeStep(piece, 0);
    expect(alter.slashSeveral).toEqual({ cuts: 3, apart: 100 });
    outline().segments.forEach((s, i) => expect(s.point.getDistance(P(made[i][0], made[i][1]))).toBeLessThan(1e-6));
  });
});
