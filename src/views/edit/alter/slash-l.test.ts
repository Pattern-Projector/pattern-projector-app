import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import type { SlashSettings } from "./types";

/**
 * An L-shaped cut on a piece 200 wide and 300 tall (100 to 300 across, 100 to 400 down): down from
 * the top edge at x = 150 (the pivot), turning at (150, 250), out through the left side. Only the
 * top left corner, inside the L, moves; the gap opens at the left side.
 */
/** Has the other side of the cut move, as a step saved that way does. */
function swapSide() {
  AlterEngine.alterState.slashSwapped = true;
  const points = AlterEngine.cutPoints();
  if (points.length) AlterEngine.performSlash(points[0], points[points.length - 1], points.slice(1, -1));
}

describe("An L-shaped slash and spread", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const start = P(150, 80);
  const corner = P(150, 250);
  const end = P(50, 250);

  const outlinePoints = () => {
    const layer = scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
    const paths = layer.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[];
    return paths.flatMap((p) => p.segments.map((sg) => sg.point));
  };
  const has = (pts: paper.Point[], x: number, y: number) => pts.some((pt) => pt.getDistance(P(x, y)) < 1e-6);

  function cutL() {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0");
    AlterEngine.performSlash(start, end, [corner]);
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Bodice back" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice back";
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: piece });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("a pivot turns only the corner inside the L, opening it at the side", () => {
    cutL();
    AlterEngine.applySpread(1);
    const pts = outlinePoints();
    // Outside the L nothing moves.
    for (const [x, y] of [[300, 100], [300, 400], [100, 400], [100, 250], [150, 100]]) expect(has(pts, x, y)).toBe(true);
    // The top left corner has turned away.
    expect(has(pts, 100, 100)).toBe(false);
    // Where the cut crossed the left side, the corner part's point has swung up, opening a gap
    // of about the amount (the chord of the turn, a little under 96).
    const hinge = alter.currentSpreadPivot!;
    const swung = P(100, 250).rotate(alter.currentSpreadAngle, hinge);
    expect(pts.some((pt) => pt.getDistance(swung) < 1e-3)).toBe(true);
    expect(swung.y).toBeLessThan(250);
    expect(swung.getDistance(P(100, 250))).toBeGreaterThan(90);
    expect(swung.getDistance(P(100, 250))).toBeLessThan(96.01);
    expect(alter.currentSpreadPivot!.getDistance(P(150, 100))).toBeLessThan(1e-6);
  });

  it("keeps the look of lines it cuts: a compound shape stays one, and no line turns solid", () => {
    const piece = scope.project.activeLayer;
    const marks = new scope.CompoundPath({ pathData: "M 110 120 L 110 390 M 130 120 L 130 390", strokeColor: "#000000", parent: piece });
    marks.data.layer = "size-8";
    // As read from an SVG <line> with no fill of its own.
    new scope.Path.Line({ from: [120, 120], to: [120, 390], strokeColor: "#000000", fillColor: "#000000", parent: piece });
    cutL();
    AlterEngine.applySpread(1);
    const layer = scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
    const [cut] = layer.getItems({ className: "CompoundPath" }) as paper.CompoundPath[];
    expect([cut.strokeColor?.toCSS(true), cut.fillColor, cut.data.layer]).toEqual(["#000000", null, "size-8"]);
    // Both its lines are cut, and open.
    expect((cut.children as paper.Path[]).map((p) => p.segments.length)).toEqual([4, 4]);
    const line = layer.children.find((i) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isHelper) as paper.Path;
    expect([line.strokeColor?.toCSS(true), line.fillColor, line.segments.length]).toEqual(["#000000", null, 4]);
  });

  it("shades what a pivot opens along both legs, the first from the pivot to the corner", () => {
    cutL();
    AlterEngine.applySpread(1);
    const wedges = scope.project.getItems({
      match: (i: paper.Item) => i.className === "Path" && !!i.data?.isHelper && (i as paper.Path).closed && (i as paper.Path).dashArray.length > 0,
    }) as paper.Path[];
    const turned = corner.rotate(alter.currentSpreadAngle, alter.currentSpreadPivot!);
    const firstLeg = wedges.find((w) => w.segments.length === 3);
    expect(firstLeg?.segments.some((s) => s.point.getDistance(corner) < 1e-3)).toBe(true);
    expect(firstLeg?.segments.some((s) => s.point.getDistance(turned) < 1e-3)).toBe(true);
  });

  it("an overlap turns the corner part the other way, into the piece", () => {
    cutL();
    AlterEngine.applySpread(0.5, "in", "remove");
    const pts = outlinePoints();
    // The corner part has swung down past the cut, over the side below, which it meets halfway across the overlap.
    const swing = (pt: paper.Point) => pt.rotate(alter.currentSpreadAngle, alter.currentSpreadPivot!);
    expect(pts.some((pt) => pt.getDistance(swing(P(100, 100))) < 1e-3)).toBe(true);
    expect(swing(P(100, 250)).y).toBeGreaterThan(250);
    expect(pts.some((pt) => pt.getDistance(swing(P(100, 250))) < 1e-3)).toBe(false);
    expect(has(pts, 100, 400)).toBe(true);
  });

  it("an even spread slides the corner part back along the first leg", () => {
    cutL();
    alter.spreadType = "parallel";
    AlterEngine.applySpread(1);
    expect(alter.currentSpreadTranslation!.x).toBeCloseTo(0);
    expect(alter.currentSpreadTranslation!.y).toBeCloseTo(-96);
    const pts = outlinePoints();
    expect(has(pts, 100, 4)).toBe(true);
    expect(has(pts, 300, 100)).toBe(true);
  });

  it("keeps its corner when it's applied and opened again", () => {
    cutL();
    AlterEngine.applySpread(0.5);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Bodice back (Altered)")!;
    const saved = AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as SlashSettings;
    expect(saved.slashCorners).toEqual([{ x: 150, y: 250 }]);
    AlterEngine.changeStep(piece, 0);
    expect(alter.slashCorners.map((c) => [c.x, c.y])).toEqual([[150, 250]]);
    expect(alter.spreadAmount).toBe(0.5);
  });

  describe("pivoting at its corner", () => {
    const swing = (pt: paper.Point) => pt.rotate(alter.currentSpreadAngle, corner);
    function cutAtCorner(direction: "add" | "remove", swapped = false) {
      cutL();
      alter.slashPivotAtCorner = true;
      if (swapped) swapSide();
      AlterEngine.applySpread(0.5, "in", direction);
      return outlinePoints();
    }
    const hasNear = (pts: paper.Point[], at: paper.Point) => pts.some((pt) => pt.getDistance(at) < 1e-3);

    it("opens at its end by the amount, and overlaps where it starts", () => {
      const pts = cutAtCorner("add");
      expect(alter.currentSpreadPivot!.getDistance(corner)).toBeLessThan(1e-6);
      // The left side opens: both its points are there, the amount apart.
      expect(hasNear(pts, P(100, 250)) && hasNear(pts, swing(P(100, 250)))).toBe(true);
      expect(swing(P(100, 250)).y).toBeLessThan(250);
      // (Measured round the turn, so a little less straight across.)
      const gap = swing(P(100, 250)).getDistance(P(100, 250));
      expect(gap > 45 && gap < 48).toBe(true);
      // The top overlaps, so it's joined there: neither side's point is left sticking out.
      expect(swing(P(150, 100)).x).toBeGreaterThan(150);
      expect(hasNear(pts, P(150, 100)) || hasNear(pts, swing(P(150, 100)))).toBe(false);
      expect(has(pts, 300, 100) && has(pts, 300, 400) && has(pts, 100, 400)).toBe(true);
    });

    it("overlaps at its end and opens where it starts, the other way", () => {
      const pts = cutAtCorner("remove");
      expect(swing(P(100, 250)).y).toBeGreaterThan(250);
      expect(hasNear(pts, swing(P(100, 250)))).toBe(false);
      expect(hasNear(pts, P(150, 100)) && hasNear(pts, swing(P(150, 100)))).toBe(true);
    });

    it("opens at its end with the other side moving, too", () => {
      const pts = cutAtCorner("add", true);
      expect(swing(P(100, 250)).y).toBeGreaterThan(250);
      expect(hasNear(pts, P(100, 250)) && hasNear(pts, swing(P(100, 250)))).toBe(true);
    });

    it("is kept with the step, and only used for an L that pivots", () => {
      cutAtCorner("add");
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name === "Bodice back (Altered)")!;
      expect((AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as SlashSettings).pivotAtCorner).toBe(true);
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.pivotsAtCorner()).toBe(true);
      expect(alter.currentSpreadPivot!.getDistance(corner)).toBeLessThan(1e-6);
      AlterEngine.setCutShape("straight");
      expect(AlterEngine.pivotsAtCorner()).toBe(false);
      expect(alter.currentSpreadPivot!.getDistance(corner)).toBeGreaterThan(1);
    });
  });

  it("points out a corner off the piece, but can still be applied", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.performSlash(start, end, [P(50, 50)]);
    AlterEngine.applySpread(0.5);
    expect(AlterEngine.cornersInside()).toBe(false);
    const said = () => alter.helperGroup!.children.some((c) => c.className === "PointText" && (c as paper.PointText).content.includes("outside the piece"));
    expect(said()).toBe(true);
    expect(AlterEngine.openDefinition()!.isReady()).toBe(true);
    AlterEngine.performSlash(start, end, [corner]);
    expect(said()).toBe(false);
    expect(AlterEngine.openDefinition()!.isReady()).toBe(true);
  });

  describe("on a piece drawn as open lines, as from a PDF", () => {
    /** The piece again, as four lines that each stop `gap` short of its corners. */
    function openPiece(gap: number) {
      const piece = scope.project.activeLayer;
      piece.removeChildren();
      const sides = [[100 + gap, 100, 300 - gap, 100], [300, 100 + gap, 300, 400 - gap], [300 - gap, 400, 100 + gap, 400], [100, 400 - gap, 100, 100 + gap]];
      for (const [x1, y1, x2, y2] of sides) new scope.Path.Line({ from: [x1, y1], to: [x2, y2], strokeColor: "black", parent: piece });
      return piece;
    }

    it("can be applied, with its corner off the piece too", () => {
      openPiece(4);
      cutL();
      AlterEngine.applySpread(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      AlterEngine.performSlash(start, end, [P(50, 50)]);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("can be applied where its lines don't join up, even with a logo drawn closed", () => {
      const piece = openPiece(40);
      new scope.Path.Circle({ center: [250, 350], radius: 10, strokeColor: "black", parent: piece });
      cutL();
      AlterEngine.applySpread(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      AlterEngine.performSlash(start, end, [P(50, 50)]);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });
  });

  it("turns from straight to L and back to the same straight cut", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.performSlash(P(50, 300), P(350, 300), []);
    AlterEngine.setCutShape("l");
    expect(AlterEngine.cutShape()).toBe("l");
    const [s0, c, e] = AlterEngine.cutPoints();
    expect([s0.x, s0.y, c.x, c.y, e.x, e.y]).toEqual([50, 300, 200, 300, 200, 150]);
    AlterEngine.setCutShape("straight");
    const [s1, e1] = AlterEngine.cutPoints();
    expect([s1.x, s1.y, e1.x, e1.y]).toEqual([50, 300, 350, 300]);
  });

  it("on the other side, a straight cut moves the side on its right instead", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0");
    AlterEngine.performSlash(P(50, 250), P(350, 250), []);
    swapSide();
    AlterEngine.applySpread(1);
    const pts = outlinePoints();
    // The top stays; the bottom turns down about the pivot on the left, opening at the right.
    expect(has(pts, 100, 100) && has(pts, 300, 100)).toBe(true);
    expect(has(pts, 300, 400)).toBe(false);
    const swung = P(300, 250).rotate(alter.currentSpreadAngle, alter.currentSpreadPivot!);
    expect(swung.y).toBeGreaterThan(250);
    expect(pts.some((pt) => pt.getDistance(swung) < 1e-3)).toBe(true);
    // An even spread pushes it down, away from the cut.
    alter.spreadType = "parallel";
    alter.alongGrain = false;
    AlterEngine.applySpread(1);
    expect(alter.currentSpreadTranslation!.y).toBeCloseTo(96);
  });

  it("on the other side, an L moves the part outside it, and is kept with the step", () => {
    cutL();
    swapSide();
    AlterEngine.applySpread(0.5);
    const pts = outlinePoints();
    expect(has(pts, 100, 100)).toBe(true);
    expect(has(pts, 300, 400)).toBe(false);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Bodice back (Altered)")!;
    expect((AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as SlashSettings).swapSide).toBe(true);
    AlterEngine.changeStep(piece, 0);
    expect(alter.slashSwapped).toBe(true);
  });

  it("a straight cut saves no corners", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.applySpread(0.5);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Bodice back (Altered)")!;
    expect((AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as SlashSettings).slashCorners).toBeUndefined();
  });
});
