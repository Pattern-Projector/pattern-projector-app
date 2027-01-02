import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import type { SlashSettings } from "./types";

/**
 * A relief cut, as for shoulders too wide (option 1): a piece 200 wide and 300 tall (100 to 300
 * across, 100 to 400 down), its top edge the shoulder seam and its right side the armhole. The main
 * cut runs from the armhole (its pivot, at y = 190) up to the shoulder (at x = 210). The relief cut
 * runs from the shoulder tip (300, 100) to a third of the way down the main cut.
 */
/** Has the other side of the cut move, as a step saved that way does. */
function swapSide() {
  AlterEngine.alterState.slashSwapped = true;
  const points = AlterEngine.cutPoints();
  if (points.length) AlterEngine.performSlash(points[0], points[points.length - 1], points.slice(1, -1));
}

describe("A slash and spread with a relief cut", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);

  const outline = () => {
    const layer = scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
    return (layer.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[])[0];
  };
  const offOutline = (pt: paper.Point) => outline().getNearestPoint(pt).getDistance(pt);
  const has = (x: paper.Point) => outline().segments.some((sg) => sg.point.getDistance(x) < 1e-3);

  function shoulderCut(start = P(310, 200), end = P(200, 90)) {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0");
    AlterEngine.performSlash(start, end, []);
    AlterEngine.setRelief(true);
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: piece });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("leaves the corner it starts at a corner", () => {
    shoulderCut();
    AlterEngine.useSeamAllowance("0.125");
    AlterEngine.applySpread(0.125, "in", "remove");
    // The shoulder tip turns about 90°, in one place.
    const tip = outline().getNearestPoint(P(330, 70));
    const at = outline().getOffsetOf(tip);
    const way = (by: number) => outline().getTangentAt((at + by + outline().length) % outline().length);
    expect(Math.abs(way(-6).getDirectedAngle(way(6)))).toBeGreaterThan(60);
  });

  it("starts at the shoulder tip and ends a third of the way along the main cut", () => {
    shoulderCut();
    expect(alter.reliefStart!.getDistance(P(300, 100))).toBeLessThan(1e-6);
    expect(alter.reliefEnd!.getDistance(P(240, 130))).toBeLessThan(1e-6);
  });

  it("turns the shoulder past it with the other side, so the shoulder seam stays in line", () => {
    shoulderCut();
    // The main cut's side with the big part moves; the shoulder tip's side stays.
    AlterEngine.applySpread(0.375, "in", "remove");
    const angle = alter.currentSpreadAngle;
    expect(angle).not.toBe(0);
    expect(alter.reliefOnMoving).toBe(false);
    // The shoulder between the main cut and the tip has turned about the tip as much as the big
    // part turned, so the two parts of the shoulder seam run the same way.
    const tip = P(300, 100);
    expect(has(tip)).toBe(true);
    const reliefShoulder = P(210, 100).rotate(angle, tip);
    const mainHinge = alter.currentSpreadPivot!;
    const bigShoulder = [P(100, 100), P(210, 100)].map((pt) => pt.rotate(angle, mainHinge));
    expect(has(bigShoulder[0])).toBe(true);
    // They meet halfway across the overlap, not doubled back.
    expect(has(bigShoulder[1]) || has(reliefShoulder)).toBe(false);
    const start = outline().getOffsetOf(outline().getNearestPoint(bigShoulder[0]));
    const along = Array.from({ length: 40 }, (_, i) => outline().getPointAt((start + i * 4) % outline().length).x);
    expect(along.every((x, i) => i === 0 || x > along[i - 1])).toBe(true);
    const run = (a: paper.Point, b: paper.Point) => b.subtract(a).normalize();
    expect(run(reliefShoulder, tip).dot(run(bigShoulder[0], bigShoulder[1]))).toBeCloseTo(1, 6);
    // The armhole below the tip, before the main cut, stays where it was.
    expect(has(P(300, 190))).toBe(true);
  });

  it("on the side that moves, keeps the shoulder past it running as the side that stays does", () => {
    // Drawn the other way: the shoulder tip's part moves, about a pivot on the shoulder.
    shoulderCut(P(200, 90), P(310, 200));
    AlterEngine.applySpread(0.375, "in", "remove");
    expect(alter.reliefOnMoving).toBe(true);
    const angle = alter.currentSpreadAngle;
    const mainHinge = alter.currentSpreadPivot!;
    // What's beyond the relief cut is only moved, not turned: its edges keep their direction.
    const hinge = alter.reliefStart!;
    const by = hinge.rotate(angle, mainHinge).subtract(hinge);
    expect(by.length).toBeGreaterThan(1);
    expect(has(P(300, 100).add(by))).toBe(true);
    expect(offOutline(P(300, 102).add(by))).toBeLessThan(0.05);
  });

  it("on the other side, the shoulder tip's part moves and the rest of the piece stays put", () => {
    shoulderCut();
    swapSide();
    AlterEngine.applySpread(0.375, "in", "remove");
    expect(alter.reliefOnMoving).toBe(true);
    for (const [x, y] of [[100, 100], [100, 400], [300, 400]]) expect(has(P(x, y))).toBe(true);
    // The armhole part past the relief cut turned about the main hinge; the shoulder past it only moved.
    const by = alter.reliefStart!.rotate(alter.currentSpreadAngle, alter.currentSpreadPivot!).subtract(alter.reliefStart!);
    expect(has(P(300, 100).add(by))).toBe(true);
    expect(offOutline(P(298, 100).add(by))).toBeLessThan(0.05);
  });

  it("shades what the relief cut opens, and only as far up the main cut as it starts", () => {
    shoulderCut();
    AlterEngine.applySpread(0.375, "in", "remove");
    const helpers = () => scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" && !!i.data?.isHelper && (i as paper.Path).closed && (i as paper.Path).dashArray.length > 0 }) as paper.Path[];
    const end = alter.reliefEnd!;
    const main = alter.currentSpreadPivot!;
    const relief = P(300, 100);
    const moved = end.rotate(alter.currentSpreadAngle, relief);
    const wedges = helpers().map((w) => w.segments.map((sg) => sg.point));
    const drawn = (corners: paper.Point[]) =>
      wedges.some((w) => w.length === corners.length && corners.every((c) => w.some((q) => q.getDistance(c) < 1e-3)));
    expect(drawn([main, end, end.rotate(alter.currentSpreadAngle, main)])).toBe(true);
    expect(drawn([relief, end, moved])).toBe(true);
    // And the strip past it, between the two parts of the shoulder.
    const strip = [end.rotate(alter.currentSpreadAngle, main), moved];
    expect(wedges.some((w) => strip.every((c) => w.some((q) => q.getDistance(c) < 1e-3)))).toBe(true);
  });

  it("does nothing more for an even spread than move with its side", () => {
    shoulderCut();
    alter.spreadType = "parallel";
    AlterEngine.applySpread(0.5);
    const made = outline().pathData;
    AlterEngine.setRelief(false);
    AlterEngine.applySpread(0.5);
    expect(Math.abs(outline().area)).toBeCloseTo(Math.abs(new paper.Path({ pathData: made, insert: false }).area), 1);
    expect(has(P(300, 100))).toBe(true);
  });

  it("follows the main cut when it moves, and is kept with the step", () => {
    shoulderCut();
    AlterEngine.performSlash(P(310, 220), P(200, 90), []);
    // Its end is back on the main cut.
    const [a, b] = AlterEngine.cutPoints();
    const end = alter.reliefEnd!;
    expect(Math.abs(b.subtract(a).cross(end.subtract(a))) / b.getDistance(a)).toBeLessThan(1e-6);
    AlterEngine.moveReliefEnd("start", P(305, 130));
    expect(alter.reliefStart!.getDistance(P(300, 130))).toBeLessThan(1e-6);
    AlterEngine.applySpread(0.25, "in", "remove");
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Bodice (Altered)")!;
    const saved = AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as SlashSettings;
    expect(saved.relief?.start).toEqual({ x: 300, y: 130 });
    AlterEngine.changeStep(piece, 0);
    expect(AlterEngine.hasRelief()).toBe(true);
  });

  it("taken away, leaves a plain slash and spread", () => {
    shoulderCut();
    AlterEngine.applySpread(0.375);
    const withRelief = outline().pathData;
    AlterEngine.setRelief(false);
    expect(AlterEngine.hasRelief()).toBe(false);
    expect(outline().pathData).not.toBe(withRelief);
    // The shoulder tip stays with its side, and so does the shoulder up to the main cut.
    expect(has(P(300, 100)) && has(P(210, 100))).toBe(true);
  });
});
