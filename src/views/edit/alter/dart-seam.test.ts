import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

const P = (x: number, y: number) => new paper.Point(x, y);

/**
 * A back 800 wide and 1600 tall, with a dart from the top edge (its middle at x = 400, 60 deep, its
 * point 400 down) and one from the bottom (80 deep, its point 500 up).
 */
describe("Darts into a seam", () => {
  let scope: paper.PaperScope;
  let piece: paper.Layer;
  const alter = AlterEngine.alterState;

  const layer = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const parts = () => ["Back part 1", "Back part 2"].map(layer);
  const outlineOf = (l: paper.Layer) =>
    (l.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isNotch && !i.parent?.data?.isNotch }) as paper.Path[])
      .sort((a, b) => b.bounds.area - a.bounds.area)[0];
  const areaOf = (l: paper.Layer) => Math.abs(outlineOf(l).area);
  const topDart = [[370, 0], [400, 400], [430, 0]];
  const bottomDart = [[360, 1600], [400, 1100], [440, 1600]];
  /** What both darts take up: half their depth by their length. */
  const TAKEN = (60 * 400) / 2 + (80 * 500) / 2;

  function start(sa = "0") {
    AlterEngine.startAlteration("add_seam", "darts");
    AlterEngine.useSeamAllowance(sa);
    AlterEngine.refreshAlteration();
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Back" });
    piece.activate();
    Engine.settings.activeLayerName = "Back";
    new scope.Path.Rectangle({ point: [0, 0], size: [800, 1600], strokeColor: "black", parent: piece });
  });
  const draw = (points: number[][]) => new scope.Path({ segments: points, strokeColor: "black", parent: piece });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("runs through both darts, and leaves what they took up out of both pieces", () => {
    draw(topDart);
    draw(bottomDart);
    start();
    const ys = alter.seamPoints.map((p) => p.point.y).sort((a, b) => a - b);
    [0, 400, 1100, 1600].forEach((y, i) => expect(ys[i]).toBeCloseTo(y, 3));
    expect(AlterEngine.seamHasNoDarts()).toBe(false);
    AlterEngine.commitAlteration();
    const [one, two] = parts();
    // Even darts down the middle: two pieces the same size.
    expect(areaOf(one)).toBeCloseTo((800 * 1600 - TAKEN) / 2, -1);
    expect(areaOf(two)).toBeCloseTo((800 * 1600 - TAKEN) / 2, -1);
    // Nothing's left of the darts' own legs, and each seam is as long as the other.
    for (const part of [one, two]) {
      expect(part.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isSeamLine && !i.parent?.data?.isNotch })).toHaveLength(0);
    }
    const seamLength = (l: paper.Layer) => (l.getItems({ match: (i: paper.Item) => !!i.data?.isSeamLine }) as paper.Path[]).reduce((sum, p) => sum + p.length, 0);
    expect(seamLength(one)).toBeGreaterThan(1600);
    expect(seamLength(one)).toBeCloseTo(seamLength(two), 1);
  });

  it("follows the legs of a dart that was contoured", () => {
    draw(bottomDart);
    // Each leg 12 wider in the middle: two thirds of that much more by its length.
    const [a, tip, b] = topDart.map(([x, y]) => P(x, y));
    const third = (leg: paper.Point, by: number) => tip.subtract(leg).divide(3).add(P(by, 0));
    const curved = new scope.Path({ strokeColor: "black", parent: piece, data: { isDartLegs: true } });
    curved.addSegments([
      new scope.Segment(a, undefined, third(a, -16)),
      new scope.Segment(tip, third(a, 0).multiply(-1).add(P(-16, 0)), third(b, 0).multiply(-1).add(P(16, 0))),
      new scope.Segment(b, third(b, 16)),
    ]);
    start();
    AlterEngine.commitAlteration();
    for (const part of parts()) expect(areaOf(part)).toBeCloseTo((800 * 1600 - TAKEN) / 2 - (2 / 3) * 12 * 400, -2);
  });

  it("adds seam allowance along each leg, and matching notches", () => {
    draw(topDart);
    draw(bottomDart);
    start("0.5 in");
    AlterEngine.commitAlteration();
    for (const part of parts()) {
      const added = areaOf(part) - (800 * 1600 - TAKEN) / 2;
      expect(added / 1605).toBeGreaterThan(47);
      expect(added / 1605).toBeLessThan(49);
      expect(part.getItems({ match: (i: paper.Item) => i.className === "Group" && !!i.data?.isNotch })).toHaveLength(2);
    }
  });

  it("with one dart, goes on from its point across the piece, as a yoke's or a panel's seam", () => {
    draw(topDart);
    start();
    expect(alter.seamPoints).toHaveLength(3);
    expect(alter.seamPoints[2].point.getDistance(P(400, 1600))).toBeLessThan(0.01);
    AlterEngine.commitAlteration();
    const [one, two] = parts();
    expect(areaOf(one) + areaOf(two)).toBeCloseTo(800 * 1600 - (60 * 400) / 2, -1);
  });

  it("takes in a dart cut into the outline as a V", () => {
    piece.removeChildren();
    new scope.Path({ segments: [[0, 0], ...topDart, [800, 0], [800, 1600], [0, 1600]], closed: true, strokeColor: "black", parent: piece });
    start("0.5 in");
    AlterEngine.commitAlteration();
    for (const part of parts()) {
      const added = areaOf(part) - (800 * 1600 - 12000) / 2;
      expect(added / 1601).toBeGreaterThan(47);
      expect(added / 1601).toBeLessThan(49);
    }
  });

  it("an end dragged near a dart goes onto it, and one dragged away leaves it", () => {
    draw(topDart);
    draw(bottomDart);
    start();
    const top = alter.seamPoints.findIndex((p) => p.point.y < 1);
    AlterEngine.moveSeamPoint(top, P(200, -20));
    expect(alter.seamPoints[top].point.getDistance(P(200, -20))).toBeLessThan(1e-6);
    AlterEngine.moveSeamPoint(top, P(420, -20));
    expect(alter.seamPoints[top].point.getDistance(P(400, 0))).toBeLessThan(1e-6);
  });

  it("says so on a piece with no darts, and still starts with a line across it", () => {
    start();
    expect(AlterEngine.seamHasNoDarts()).toBe(true);
    expect(alter.seamPoints).toHaveLength(2);
  });

  describe("a dart marked by hand", () => {
    const def = () => AlterEngine.openDefinition()!;
    const mark = (tip: paper.Point, a: paper.Point, b: paper.Point) => {
      AlterEngine.markSeamDart();
      for (const [key, pt] of [["leg0", a], ["leg1", b], ["tip", tip]] as const) {
        def().moveHandle!(key, pt);
        def().dropHandle!();
      }
    };
    /** The top dart, its legs stopping too far short of the point to be found. */
    function missedTop() {
      draw([[370, 0], [388, 240]]);
      draw([[430, 0], [412, 240]]);
    }

    it("is taken in as one that was found is, and opens again that way", () => {
      missedTop();
      draw(bottomDart);
      start();
      expect(alter.seamPoints).toHaveLength(3);
      AlterEngine.markSeamDart();
      expect(def().template!.area()).not.toBeNull();
      expect(AlterEngine.isAlterationReady()).toBe(false);
      mark(P(400, 400), P(368, 5), P(433, -4));
      AlterEngine.finishSeamDart();
      expect(def().handles!()).toEqual([]);
      expect(alter.seamPoints.map((p) => Math.round(p.point.y)).sort((a, b) => a - b)).toEqual([0, 400, 1100, 1600]);
      AlterEngine.commitAlteration();
      for (const part of parts()) {
        expect(areaOf(part)).toBeCloseTo((800 * 1600 - TAKEN) / 2, -1);
        expect(part.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isSeamLine && !i.parent?.data?.isNotch })).toHaveLength(0);
      }
      const before = areaOf(parts()[0]);
      AlterEngine.reopenAlteration(parts()[0]);
      AlterEngine.commitAlteration({ again: true });
      expect(areaOf(parts()[0])).toBeCloseTo(before, 0);
    });

    it("only moves the nearest end once the seam's been shaped, and does nothing if it's never put on the piece", () => {
      missedTop();
      start();
      AlterEngine.moveSeamPoint(0, P(100, -20));
      AlterEngine.moveSeamPoint(1, P(600, 1620));
      mark(P(400, 400), P(370, 0), P(430, 0));
      AlterEngine.finishSeamDart();
      expect(alter.seamPoints).toHaveLength(2);
      expect(alter.seamPoints[0].point.getDistance(P(400, 0))).toBeLessThan(0.5);
      expect(alter.seamPoints[1].point).toEqual(P(600, 1620));
      const saved = alter.seamPoints.map((p) => p.point.clone());
      AlterEngine.markSeamDart();
      AlterEngine.finishSeamDart();
      expect(alter.seamPoints.map((p) => p.point)).toEqual(saved);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });
  });

  it("opens again as it was made; Add a seam across a dart still leaves it alone", () => {
    draw(topDart);
    draw(bottomDart);
    start();
    AlterEngine.commitAlteration();
    const before = areaOf(parts()[0]);
    AlterEngine.reopenAlteration(parts()[0]);
    expect(AlterEngine.seamHasNoDarts()).toBe(false);
    AlterEngine.commitAlteration({ again: true });
    expect(areaOf(parts()[0])).toBeCloseTo(before, 0);
    AlterEngine.revertAlteration(parts()[0]);
    Engine.settings.activeLayerName = "Back";
    AlterEngine.startAlteration("add_seam");
    AlterEngine.useSeamAllowance("0");
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    expect(areaOf(parts()[0]) + areaOf(parts()[1])).toBeCloseTo(800 * 1600, -1);
  });
});
