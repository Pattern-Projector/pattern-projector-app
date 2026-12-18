import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { dartsOn } from "./dart-geometry";
import { tummyPlan } from "./tummy-plan";

const P = (x: number, y: number) => new paper.Point(x, y);

/**
 * A skirt front 960 wide and 1920 tall, its waist along the top at y = 0: the centre seam at x = 0
 * on the left, the side seam at x = 960. The level cut is 384 (4 in) down.
 */
describe("Tummy or seat adjustment", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  let piece: paper.Layer;

  const shown = () => scope.project.layers.find((l) => l.name === (alter.alteredLayerName ?? Engine.settings.activeLayerName))!;
  const outline = () =>
    (shown().getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[])[0];
  const onOutline = (x: number, y: number) => outline().getNearestPoint(P(x, y)).getDistance(P(x, y));
  const drag = (key: string, x: number, y: number) => AlterEngine.alterationDef("tummy_adjustment").moveHandle!(key, P(x, y));
  const handle = (key: string) => AlterEngine.alterationDef("tummy_adjustment").handles!().find((h) => h.key === key)!.point;

  function drawDart(x: number, depth: number, length: number) {
    new scope.Path({ segments: [[x - depth / 2, 0], [x, length], [x + depth / 2, 0]], strokeColor: "black", parent: piece });
  }
  function start(inches: number, direction: "add" | "remove" = "add") {
    AlterEngine.startAlteration("tummy_adjustment");
    AlterEngine.useSeamAllowance("0");
    alter.spreadDirection = direction;
    alter.spreadAmount = inches;
    AlterEngine.refreshAlteration();
  }
  /** How deep the dart nearest `x` is. */
  const depthAt = (x: number) => {
    const [dart] = dartsOn(shown()).sort((a, b) => Math.abs(a.legs[0].x - x) - Math.abs(b.legs[0].x - x));
    return Math.hypot(dart.legs[0].x - dart.legs[1].x, dart.legs[0].y - dart.legs[1].y);
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Skirt front" });
    piece.activate();
    Engine.settings.activeLayerName = "Skirt front";
    new scope.Path.Rectangle({ point: [0, 0], size: [960, 1920], strokeColor: "black", parent: piece });
    new scope.PointText({ point: [20, 1000], content: "Centre front fold", parent: piece });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("starts level below the waist, with a new dart in the middle", () => {
    start(0);
    expect(handle("centre").getDistance(P(0, 384))).toBeLessThan(0.01);
    expect(handle("side").getDistance(P(960, 384))).toBeLessThan(0.01);
    expect(handle("dart0").getDistance(P(480, 0))).toBeLessThan(0.01);
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("makes the centre longer by the amount, straight up, and leaves the side seam and the rest as they were", () => {
    start(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    // The centre seam is still straight, its top an inch higher.
    expect(outline().segments.some((s) => s.point.getDistance(P(0, -96)) < 0.01)).toBe(true);
    for (const y of [-90, 0, 200, 384, 1000]) expect(onOutline(0, y)).toBeLessThan(0.01);
    // Below the cut nothing moves, and the side seam above it is as long.
    expect(onOutline(960, 384 + 145)).toBeLessThan(0.01);
    for (const [x, y] of [[960, 1920], [0, 1920]]) expect(outline().segments.some((s) => s.point.getDistance(P(x, y)) < 0.01)).toBe(true);
    const top = outline().segments.reduce((best, s) => (s.point.x > best.x && s.point.y < 200 ? s.point : best), P(0, 0));
    expect(top.getDistance(P(960, 384))).toBeCloseTo(384, 1);
    // It bends smoothly at the mark, with no corner there.
    const at = outline().getNearestLocation(P(960, 384)).offset;
    expect(Math.abs(outline().getTangentAt(at - 2).getDirectedAngle(outline().getTangentAt(at + 2)))).toBeLessThan(1);
  });

  it("opens a dart at the waist as deep as the side part's turn, with its point above the cut", () => {
    start(1);
    // The cut's foot, 480 from the side, goes up an inch, and in a little as it swings.
    const turn = Math.asin(96 / 480);
    const leg = P(480, 0).rotate((turn * 180) / Math.PI, P(960, 384));
    expect(depthAt(480)).toBeCloseTo(leg.getDistance(P(480, -96)), 1);
    // Sewn, the waist is as long as it was.
    const corner = P(960, 0).rotate((turn * 180) / Math.PI, P(960, 384));
    expect(leg.getDistance(corner) + P(480, -96).getDistance(P(0, -96))).toBeCloseTo(960, 3);
    expect(onOutline(corner.x, corner.y)).toBeLessThan(0.01);
    const [dart] = dartsOn(shown());
    expect(dart.point.y).toBeLessThan(384 - 96);
    expect(dart.point.y).toBeGreaterThan(384 - 96 * 3);
  });

  it("makes a dart that's there deeper, and only draws it once", () => {
    drawDart(480, 72, 300);
    start(1);
    expect(dartsOn(shown())).toHaveLength(1);
    expect(depthAt(480)).toBeGreaterThan(72 + 60);
    expect(shown().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isHelper })).toHaveLength(1);
  });

  it("shares it between two darts", () => {
    start(1);
    AlterEngine.setTummyDarts(2);
    expect(AlterEngine.tummyDarts()).toBe(2);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(dartsOn(shown())).toHaveLength(2);
    expect(outline().segments.some((s) => s.point.getDistance(P(0, -96)) < 0.01)).toBe(true);
    AlterEngine.setTummyDarts(1);
    expect(dartsOn(shown())).toHaveLength(1);
  });

  it("flat: brings the centre down and makes the dart narrower, but only where there's a dart", () => {
    start(0.5, "remove");
    expect(AlterEngine.isAlterationReady()).toBe(false);
    AlterEngine.cancelAlteration();
    drawDart(480, 120, 300);
    start(0.5, "remove");
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(depthAt(480)).toBeLessThan(120 - 30);
    expect(outline().segments.some((s) => s.point.getDistance(P(0, 48)) < 0.01)).toBe(true);
    // More than the dart has to give.
    alter.spreadAmount = 3;
    AlterEngine.refreshAlteration();
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("keeps a V in the cutting line a V", () => {
    piece.removeChildren();
    new scope.Path({ segments: [[0, 0], [440, 0], [480, 300], [520, 0], [960, 0], [960, 1920], [0, 1920]], closed: true, strokeColor: "black", parent: piece });
    start(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const [dart] = dartsOn(shown());
    expect(dart.drawn).toBe("outline");
    expect(depthAt(480)).toBeGreaterThan(80 + 60);
  });

  it("isn't ready with a mark where it can't go", () => {
    start(1);
    drag("dart0", 0, 100);
    expect(AlterEngine.isAlterationReady()).toBe(false);
    drag("dart0", 600, 0);
    expect(AlterEngine.isAlterationReady()).toBe(true);
  });

  it("works on a cutting line drawn as open lines", () => {
    piece.removeChildren();
    for (const [a, b] of [[[0, 0], [960, 0]], [[960, 0], [960, 1920]], [[960, 1920], [0, 1920]], [[0, 1920], [0, 0]]]) {
      new scope.Path({ segments: [a, b], strokeColor: "black", parent: piece });
    }
    new scope.PointText({ point: [20, 1000], content: "CF", parent: piece });
    start(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(outline().segments.some((s) => s.point.getDistance(P(0, -96)) < 0.01)).toBe(true);
  });

  it("is a step: saved, opened as it was, and changed", () => {
    start(1);
    const made = outline().segments.map((s) => s.point.clone());
    AlterEngine.commitAlteration();
    const step = AlterEngine.alterationSteps(shown())[0];
    expect(step.type).toBe("tummy_adjustment");
    expect(AlterEngine.alterationDef("tummy_adjustment").summary!(step.settings)).toBe("1 in full");
    AlterEngine.changeStep(shown(), 0);
    outline().segments.forEach((s, i) => expect(s.point.getDistance(made[i])).toBeLessThan(1e-6));
  });

  it("the plan is the same mirrored, and upside down", () => {
    const plans = [[1, 1], [-1, 1], [1, -1]].map(([sx, sy]) =>
      tummyPlan(P(0, 384 * sy), P(960 * sx, 384 * sy), [{ waist: P(480 * sx, 0), tip: null }], P(0, -sy), 96, 0)!);
    const lift = plans.map((p) => p.uprights[0].bySide.transform(p.uprights[0].foot).y - p.uprights[0].foot.y);
    expect(lift[0]).toBeCloseTo(-96, 3);
    expect(lift[1]).toBeCloseTo(-96, 3);
    expect(lift[2]).toBeCloseTo(96, 3);
  });
});
