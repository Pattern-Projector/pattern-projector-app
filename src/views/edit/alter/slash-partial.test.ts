import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

/**
 * A cut from the armhole to the shoulder of a bodice. Run on past the armhole, its line would cross
 * a dart, the side seam and the waist, none of which the cut goes through.
 */
/** Has the other side of the cut move, as a step saved that way does. */
function swapSide() {
  AlterEngine.alterState.slashSwapped = true;
  const points = AlterEngine.cutPoints();
  if (points.length) AlterEngine.performSlash(points[0], points[points.length - 1], points.slice(1, -1));
}

describe("A slash and spread cut across a corner of the piece", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const corners: [number, number][] = [[100, 100], [300, 140], [300, 250], [360, 300], [400, 300], [400, 700], [100, 700]];
  const dart: [number, number][] = [[250, 450], [400, 430]];

  const layer = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
  const has = (x: paper.Point) =>
    (layer().getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[])
      .some((p) => p.segments.some((sg) => sg.point.getDistance(x) < 1e-3));

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    new scope.Path({ segments: corners, closed: true, strokeColor: "black", parent: piece });
    new scope.Path({ segments: dart, strokeColor: "black", parent: piece });
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0");
    // From the armhole (its pivot) up to the shoulder.
    AlterEngine.performSlash(P(300, 240), P(250, 100), []);
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("turns everything on one side of the cut together, past where the cut ends", () => {
    AlterEngine.applySpread(0.25, "in", "remove");
    const angle = alter.currentSpreadAngle;
    const hinge = alter.currentSpreadPivot!;
    expect(angle).not.toBe(0);
    // The shoulder tip and armhole stay; the rest, side seam, waist and dart and all, turns.
    expect(has(P(300, 140))).toBe(true);
    for (const [x, y] of [[100, 100], [300, 250], [360, 300], [400, 300], [400, 700], [100, 700], ...dart]) {
      expect(has(P(x, y).rotate(angle, hinge))).toBe(true);
    }
  });

  it("on the other side, moves only the corner it cuts off", () => {
    swapSide();
    AlterEngine.applySpread(0.25, "in", "remove");
    for (const [x, y] of [[100, 100], [360, 300], [400, 700], [100, 700], ...dart]) expect(has(P(x, y))).toBe(true);
    expect(has(P(300, 140))).toBe(false);
  });

  it("moves the same part when the edge dips across the cut near its pivot", () => {
    AlterEngine.performSlash(P(330, 275), P(240, 100), []);
    AlterEngine.applySpread(0.25, "in", "remove");
    const angle = alter.currentSpreadAngle;
    const hinge = alter.currentSpreadPivot!;
    expect(has(P(300, 140))).toBe(true);
    for (const [x, y] of [[100, 100], [400, 700], [100, 700], ...dart]) expect(has(P(x, y).rotate(angle, hinge))).toBe(true);
  });

  it("goes by the size the cut starts on, not the biggest", () => {
    // A bigger size round it, which the pivot falls short of.
    new scope.Path({ segments: [[80, 80], [340, 130], [340, 260], [390, 280], [440, 280], [440, 720], [80, 720]], closed: true, strokeColor: "black", parent: scope.project.layers.find((l) => l.name === "Bodice")! });
    AlterEngine.performSlash(P(300, 240), P(250, 100), []);
    AlterEngine.applySpread(0.25, "in", "remove");
    const angle = alter.currentSpreadAngle;
    const hinge = alter.currentSpreadPivot!;
    for (const [x, y] of [[100, 700], [80, 720], [440, 720], [440, 280], ...dart]) expect(has(P(x, y).rotate(angle, hinge))).toBe(true);
    for (const [x, y] of [[300, 140], [340, 130]]) expect(has(P(x, y))).toBe(true);
  });

  it("turns a compound shape's lines once, with the rest", () => {
    const piece = scope.project.layers.find((l) => l.name === "Bodice")!;
    new scope.CompoundPath({ children: [new scope.Path({ segments: [[150, 450], [150, 600]] })], strokeColor: "black", parent: piece });
    AlterEngine.performSlash(P(300, 240), P(250, 100), []);
    AlterEngine.applySpread(0.25, "in", "remove");
    const angle = alter.currentSpreadAngle;
    const hinge = alter.currentSpreadPivot!;
    for (const [x, y] of [[150, 450], [150, 600]]) expect(has(P(x, y).rotate(angle, hinge))).toBe(true);
  });
});
