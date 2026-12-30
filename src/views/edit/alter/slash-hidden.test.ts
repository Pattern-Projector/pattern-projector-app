import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

/**
 * A piece with two sizes, the bigger one turned off in the Layers tab. Its armhole is just past the
 * shown size's, nearer the start of a cut that stops short of the shown armhole.
 */
describe("A slash and spread on a piece with a size turned off", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const shown: [number, number][] = [[100, 100], [300, 140], [300, 250], [360, 300], [400, 300], [400, 700], [100, 700]];
  const hidden: [number, number][] = [[80, 80], [307, 130], [307, 265], [375, 290], [420, 290], [420, 720], [80, 720]];
  const outline = (size: string) =>
    (scope.project.layers.find((l) => l.name === alter.alteredLayerName)!.getItems({ match: (i: paper.Item) => i.className === "Path" && i.data?.layer === size && !i.data?.isHelper }) as paper.Path[])[0];
  const points = (size: string) => outline(size).segments.map((s) => [s.point.x, s.point.y]);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    Engine.settings.patternLayers = [{ id: "shown", name: "8", visible: true }, { id: "hidden", name: "10", visible: false }] as typeof Engine.settings.patternLayers;
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    new scope.Path({ segments: shown, closed: true, strokeColor: "black", parent: piece, data: { layer: "shown" } });
    new scope.Path({ segments: hidden, closed: true, strokeColor: "black", parent: piece, data: { layer: "hidden" }, visible: false });
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0");
    // Its pivot end stops between the two armholes.
    AlterEngine.performSlash(P(305, 240), P(250, 100), []);
    AlterEngine.applySpread(0.25, "in", "remove");
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("splits and hinges on the shown size's armhole", () => {
    const hinge = alter.currentSpreadPivot!;
    expect(hinge.x).toBeCloseTo(300, 6);
    // The seam's trued there, close to where it was.
    expect(outline("shown").getNearestPoint(hinge).getDistance(hinge)).toBeLessThan(10);
  });

  it("leaves the size that's turned off as it was", () => {
    expect(points("hidden")).toEqual(hidden);
  });
});
