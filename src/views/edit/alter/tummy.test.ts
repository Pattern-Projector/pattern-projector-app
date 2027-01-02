import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { dartsOn } from "./dart-geometry";
import { withPoints } from "./saved-points";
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
  const def = () => AlterEngine.alterationDef("tummy_adjustment");
  const drop = (key: string, x: number, y: number) => {
    drag(key, x, y);
    def().dropHandle!();
  };
  type Four = Record<"centreTop" | "sideTop" | "centre" | "side", [number, number]>;
  const ON_SKIRT: Four = { centreTop: [0, 0], sideTop: [960, 0], centre: [0, 384], side: [960, 384] };
  /** Drags the template's marks onto the piece. */
  function put(marks: Four = ON_SKIRT) {
    for (const [key, [x, y]] of Object.entries(marks)) drop(key, x, y);
  }
  const said = () => alter.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content);
  function start(inches: number, direction: "add" | "remove" = "add", marks?: Four) {
    AlterEngine.startAlteration("tummy_adjustment");
    put(marks);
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

  it("starts as a template that waits for its marks to be put on the piece, even with a dart found", () => {
    drawDart(480, 72, 300);
    AlterEngine.startAlteration("tummy_adjustment");
    alter.spreadAmount = 1;
    AlterEngine.refreshAlteration();
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(def().template!.area()).not.toBeNull();
    expect(def().handles!().map((h) => h.key)).toEqual(["centreTop", "sideTop", "centre", "side", "dart0"]);
    expect(said()).toContain("Drag the marks to match your piece");
    // The centre's on the side the label says.
    expect(handle("centre").x).toBeLessThan(handle("side").x);
    put();
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(AlterEngine.tummyDarts()).toEqual([{ index: 0, onPattern: true }]);
  });

  it("goes onto the piece when it's moved, turned and flipped near it", () => {
    AlterEngine.startAlteration("tummy_adjustment");
    const template = def().template!;
    const before = handle("centre");
    template.flip(false);
    expect(handle("centre").x).toBeGreaterThan(handle("side").x);
    template.flip(false);
    expect(handle("centre").getDistance(before)).toBeLessThan(1e-6);
    template.turn(90, P(0, 0));
    expect(handle("centre").getDistance(before.rotate(90, P(0, 0)))).toBeLessThan(1e-6);
    template.turn(-90, P(0, 0));
    template.move(P(15, 1000).subtract(handle("centre")));
    template.settle();
    expect(handle("centre").getDistance(P(0, 1000))).toBeLessThan(0.01);
  });

  it("with the marks on the piece, adds a new dart in the middle", () => {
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
    expect(onOutline(960, 384 + 289)).toBeLessThan(0.01);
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
    expect(AlterEngine.tummyDarts()).toHaveLength(2);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(dartsOn(shown())).toHaveLength(2);
    expect(outline().segments.some((s) => s.point.getDistance(P(0, -96)) < 0.01)).toBe(true);
    AlterEngine.setTummyDarts(1);
    expect(dartsOn(shown())).toHaveLength(1);
  });

  it("flat: brings the centre down and makes the dart narrower", () => {
    drawDart(480, 120, 300);
    start(0.5, "remove");
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(depthAt(480)).toBeLessThan(120 - 30);
    expect(outline().segments.some((s) => s.point.getDistance(P(0, 48)) < 0.01)).toBe(true);
  });

  it.each(["no dart", "a dart that's too narrow", "a narrow V in the cutting line"])("flat, with %s: brings the centre down and makes the waist shorter", (kind) => {
    const width = kind === "no dart" ? 0 : 40;
    if (kind.includes("V")) {
      piece.removeChildren();
      new scope.Path({ segments: [[0, 0], [460, 0], [480, 300], [500, 0], [960, 0], [960, 1920], [0, 1920]], closed: true, strokeColor: "black", parent: piece });
    } else if (width) drawDart(480, width, 300);
    start(1, "remove");
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(dartsOn(shown())).toHaveLength(0);
    // The centre's still straight, and an inch shorter.
    const top = outline().segments.map((s) => s.point).filter((p) => p.x < 1).sort((a, b) => a.y - b.y)[0];
    expect(top.getDistance(P(0, 96))).toBeLessThan(0.1);
    // The waist lost what the turn overlaps there (about 384 / 480 of an inch) less what the dart gave.
    const corner = P(960, 0).rotate((-Math.asin(96 / 480) * 180) / Math.PI, P(960, 384));
    const line = outline();
    const [from, to] = [top, corner].map((p) => line.getNearestLocation(p).offset);
    const waist = Math.min(Math.abs(to - from), line.length - Math.abs(to - from));
    expect(line.getNearestPoint(corner).getDistance(corner)).toBeLessThan(1);
    expect(waist).toBeGreaterThan(960 - 96);
    expect(waist).toBeLessThan(960 - 60);
    expect(line.getCrossings(line).length).toBe(0);
    const shorter = said().find((text) => text.includes("waist gets"));
    expect(shorter).toBeTruthy();
  });

  it("goes ahead with the dart that fits when the other doesn't", () => {
    start(1);
    AlterEngine.setTummyDarts(2);
    // On the centre seam, where it can't open.
    drop("dart1", 0, 100);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(AlterEngine.tummyDarts()).toHaveLength(2);
    expect(dartsOn(shown())).toHaveLength(1);
    expect(said().some((text) => text.includes("left as it was"))).toBe(true);
    AlterEngine.commitAlteration();
    AlterEngine.changeStep(shown(), 0);
    expect(AlterEngine.isAlterationReady()).toBe(true);
  });

  it("keeps the curve of a dart that was contoured", () => {
    const legs = new scope.Path({ strokeColor: "black", parent: piece, data: { isDartLegs: true } });
    // 24 wider halfway down than with straight legs.
    legs.addSegments([new scope.Segment(P(440, 0), undefined, P(13 - 16, 100)), new scope.Segment(P(480, 300), P(-13 - 16, -100), P(13 + 16, -100)), new scope.Segment(P(520, 0), P(-13 + 16, 100))]);
    start(1);
    const [now, ...others] = shown().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[];
    expect(others).toHaveLength(0);
    const [a, b] = now.curves.map((c) => c.getPointAtTime(0.5));
    expect(a.getDistance(b)).toBeCloseTo(depthAt(480) / 2 + 24, -1);
    expect(depthAt(480)).toBeGreaterThan(80 + 60);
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
    expect(said().some((s) => s.includes("waist marks"))).toBe(true);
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

  /** The same skirt and marks, turned or flipped by `to`, gives the same shape there. */
  it.each([
    ["on its side", (x: number, y: number): [number, number] => [-y, x]],
    ["upside down", (x: number, y: number): [number, number] => [-x, -y]],
    ["mirrored", (x: number, y: number): [number, number] => [960 - x, y]],
  ])("gives the same piece %s", (_name, to) => {
    drawDart(480, 72, 300);
    start(1);
    const want = outline().segments.map((s) => P(...to(s.point.x, s.point.y)));
    AlterEngine.cancelAlteration();
    piece.getItems({ class: paper.Path }).forEach((path) => (path as paper.Path).segments.forEach((s) => (s.point = P(...to(s.point.x, s.point.y)))));
    const marks = Object.fromEntries(Object.entries(ON_SKIRT).map(([k, [x, y]]) => [k, to(x, y)])) as Four;
    start(1, "add", marks);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    for (const pt of want) expect(outline().getNearestPoint(pt).getDistance(pt)).toBeLessThan(0.05);
  });

  describe("with a dart the app missed", () => {
    // Legs that stop well short of the point, as printed: not found.
    const missed = () => {
      for (const s of [-1, 1]) new scope.Path({ segments: [[480 + 60 * s, 0], [480 + 26 * s, 170]], strokeColor: "black", parent: piece });
      expect(dartsOn(piece)).toHaveLength(0);
    };
    const mark = () => {
      AlterEngine.setTummyDartOnPattern(0, true);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      expect(said()).toContain("Drag the legs to the edge and the tip to the dart's point");
      drop("dart0-leg0", 422, 4);
      drop("dart0-leg1", 538, 4);
      drop("dart0-tip", 480, 296);
    };
    const openLines = () => shown().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isHelper });

    it("leaves the tip where it was placed when a leg's dropped", () => {
      missed();
      start(1);
      AlterEngine.setTummyDartOnPattern(0, true);
      // A little off where the legs meet, as they're put on after it.
      drop("dart0-tip", 486, 300);
      const tip = handle("dart0-tip").clone();
      drop("dart0-leg0", 420, 0);
      drop("dart0-leg1", 540, 0);
      expect(handle("dart0-tip")).toEqual(tip);
    });

    it("makes it deeper once it's marked, in place of the legs drawn", () => {
      missed();
      start(1);
      mark();
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(openLines()).toHaveLength(1);
      expect(depthAt(480)).toBeGreaterThan(120 + 60);
    });

    it("gives the same piece as when it's found", () => {
      missed();
      start(1);
      mark();
      const byHand = outline().segments.map((s) => s.point.clone());
      AlterEngine.cancelAlteration();
      piece.children.slice().forEach((c) => c.className === "Path" && !(c as paper.Path).closed && c.remove());
      drawDart(480, 120, 300);
      start(1);
      expect(byHand).toHaveLength(outline().segments.length);
      outline().segments.forEach((s, i) => expect(s.point.getDistance(byHand[i])).toBeLessThan(0.01));
    });

    it("makes it narrower, and keeps its marks when it's saved and opened again", () => {
      missed();
      start(0.5, "remove");
      // With no dart to narrow yet, it's the waist that gets shorter.
      expect(said().some((text) => text.includes("waist gets"))).toBe(true);
      mark();
      expect(said().some((text) => text.includes("waist gets"))).toBe(false);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const made = outline().segments.map((s) => s.point.clone());
      AlterEngine.commitAlteration();
      AlterEngine.changeStep(shown(), 0);
      expect(AlterEngine.tummyDarts()).toEqual([{ index: 0, onPattern: true }]);
      outline().segments.forEach((s, i) => expect(s.point.getDistance(made[i])).toBeLessThan(1e-6));
    });
  });

  it("a found dart can be overruled, and stays that way", () => {
    drawDart(480, 72, 300);
    start(1);
    AlterEngine.setTummyDartOnPattern(0, false);
    expect(AlterEngine.tummyDarts()).toEqual([{ index: 0, onPattern: false }]);
    drag("dart0", 490, 0);
    expect(handle("dart0").getDistance(P(490, 0))).toBeLessThan(0.01);
    expect(AlterEngine.tummyDarts()).toEqual([{ index: 0, onPattern: false }]);
    AlterEngine.commitAlteration();
    AlterEngine.changeStep(shown(), 0);
    expect(AlterEngine.tummyDarts()).toEqual([{ index: 0, onPattern: false }]);
  });

  it("changing one of two darts leaves the other", () => {
    drawDart(300, 72, 250);
    drawDart(660, 72, 250);
    start(1);
    // From the side, at 960, to the centre.
    const [bySide, byCentre] = AlterEngine.tummyDarts();
    expect([bySide.onPattern, byCentre.onPattern]).toEqual([true, true]);
    AlterEngine.setTummyDartOnPattern(bySide.index, false);
    expect(handle(`dart${bySide.index}`).x).toBeGreaterThan(600);
    expect(AlterEngine.tummyDarts().map((d) => d.onPattern)).toEqual([false, true]);
  });

  it.each(["marks", "a new dart"])("takes a second dart put on the first, with %s, as the same dart", (kind) => {
    drawDart(480, 72, 300);
    start(1);
    AlterEngine.setTummyDarts(2);
    expect(AlterEngine.tummyDarts()).toHaveLength(2);
    if (kind === "marks") {
      AlterEngine.setTummyDartOnPattern(1, true);
      drop("dart1-leg0", 444, 0);
      drop("dart1-leg1", 516, 0);
      drop("dart1-tip", 480, 300);
    } else {
      // Not until it's let go.
      drag("dart1", 485, 0);
      expect(AlterEngine.tummyDarts()).toHaveLength(2);
      drop("dart1", 485, 0);
    }
    expect(AlterEngine.tummyDarts()).toEqual([{ index: 0, onPattern: true }]);
    expect(said().some((text) => text.includes("waist marks"))).toBe(false);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(dartsOn(shown())).toHaveLength(1);
  });

  it.each([["a found dart", true], ["a new dart", false]])("opens one saved before it was a template as it was made, with %s", (_name, dart) => {
    // A centre seam that curves, as on trousers, where the way it's going at the cut isn't the way to its top.
    piece.removeChildren();
    new scope.Path({ segments: [[[60, 0], [0, 0], [-20, 200]], [960, 0], [960, 1920], [0, 1920], [[0, 500], [0, 0], [0, -200]]], closed: true, strokeColor: "black", parent: piece });
    if (dart) drawDart(480, 72, 300);
    const on = (x: number, y: number) => outline().getNearestPoint(P(x, y));
    const centre = on(0, 384);
    const old = { centre: { x: centre.x, y: centre.y }, side: { x: 960, y: 384 }, darts: [{ x: 480, y: 0 }], amount: 1, unit: "in", direction: "add", seamAllowance: "0", seamAllowanceUnit: "in" };
    const at = outline().getNearestLocation(centre).offset;
    const up = outline().getPointAt(at + 10).subtract(outline().getPointAt(at - 10));
    const settings = def().upgrade!({ settings: old }, 1);
    AlterEngine.startAlteration("tummy_adjustment");
    def().start(settings);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(AlterEngine.tummyDarts()).toEqual([{ index: 0, onPattern: dart }]);
    expect(handle("centreTop").getDistance(P(60, 0))).toBeLessThan(0.01);
    expect(handle("sideTop").getDistance(P(960, 0))).toBeLessThan(0.01);
    // The centre's top goes the way the seam ran at the mark, as it did then.
    const top = P(60, 0).add(up.normalize(up.y < 0 ? 96 : -96));
    expect(outline().getNearestPoint(top).getDistance(top)).toBeLessThan(0.05);
    // Saved again, it's the same once the piece and its saved points are moved over, as when a file's opened.
    const by = { x: 100, y: 50 };
    const moved = withPoints(def().current(), (p) => ({ x: p.x + by.x, y: p.y + by.y }));
    AlterEngine.cancelAlteration();
    piece.translate(P(by.x, by.y));
    AlterEngine.startAlteration("tummy_adjustment");
    def().start(moved);
    const there = top.add(P(by.x, by.y));
    expect(outline().getNearestPoint(there).getDistance(there)).toBeLessThan(0.05);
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
