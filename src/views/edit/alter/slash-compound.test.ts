import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

/**
 * A back bodice and flared skirt whose outline came in as a compound shape, with a closed box (a
 * pocket) in the skirt. The cut runs right to left across the waist, its pivot on the side seam.
 * The box is the only plain closed shape, and the cut doesn't cross it.
 */
describe("A pivot slash and spread on a compound outline with a pocket", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const outline = "M0,0L150,-30L300,0C280,150 330,250 380,300C390,400 380,500 400,600L900,900C700,1000 300,1050 0,1000C20,700 -20,500 0,0Z";
  const pocket: [number, number][] = [[50, 700], [350, 700], [350, 760], [50, 760]];

  const paths = () =>
    scope.project.layers.find((l) => l.name === alter.alteredLayerName)!.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !i.parent?.data?.isHelper }) as paper.Path[];
  const has = (pt: paper.Point) => paths().some((p) => p.segments.some((s) => s.point.getDistance(pt) < 0.5));
  // Where the outline's left edge, at the cut, went with the part that moved (it's on the outline there).
  const leftEdgeMoved = () => {
    const at = P(1, 600).rotate(alter.currentSpreadAngle, alter.currentSpreadPivot!);
    expect(has(at)).toBe(true);
    return at;
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 2000));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Back" });
    piece.activate();
    Engine.settings.activeLayerName = "Back";
    new scope.CompoundPath({ pathData: outline, strokeColor: "black", parent: piece });
    new scope.Path({ segments: pocket, closed: true, strokeColor: "black", parent: piece });
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0.625");
    AlterEngine.performSlash(P(400, 600), P(5, 600), []);
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("turns the skirt below the cut, with its pocket, and leaves the bodice", () => {
    AlterEngine.applySpread(1, "in", "add");
    for (const pt of [P(0, 0), P(150, -30), P(300, 0), P(380, 300)]) expect(has(pt)).toBe(true);
    for (const pt of [P(900, 900), P(0, 1000), ...pocket.map(([x, y]) => P(x, y))]) expect(has(pt)).toBe(false);
  });

  it("opens the cut to spread", () => {
    AlterEngine.applySpread(1, "in", "add");
    expect(alter.currentSpreadPivot!.x).toBeCloseTo(340, 3);
    expect(leftEdgeMoved().y).toBeGreaterThan(600 + 90);
  });

  it("closes the cut to overlap", () => {
    AlterEngine.applySpread(1, "in", "remove");
    // The hem comes up with the part that moved, and the left edge meets halfway across the overlap.
    const hem = P(0, 1000).rotate(alter.currentSpreadAngle, alter.currentSpreadPivot!);
    expect(hem.y).toBeLessThan(1000 - 90);
    expect(has(hem)).toBe(true);
    expect(has(P(1, 600).rotate(alter.currentSpreadAngle, alter.currentSpreadPivot!))).toBe(false);
    for (const p of paths()) expect(p.getIntersections(p, (c: paper.CurveLocation) => c.isCrossing() && c.point.x < 200)).toHaveLength(0);
  });
});
