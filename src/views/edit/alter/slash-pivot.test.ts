import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

/**
 * A front bodice with its pivot put on the armhole by eye, a few pixels inside it. Run on from
 * there, the cut never meets the armhole: the nearest thing it crosses is the armhole's notch.
 */
describe("A slash and spread whose pivot is just inside the armhole", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const dart = "M1132.6,1241.9l-472.6,-20.3l475.5,140.3";

  const paths = () =>
    scope.project.layers.find((l) => l.name === alter.alteredLayerName)!.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[];
  let outline: paper.Path;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 2400));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Bodice" });
    piece.activate();
    Engine.settings.activeLayerName = "Bodice";
    const draw = (d: string) => new scope.Path({ pathData: d, strokeColor: "black", parent: piece });
    outline = draw("M144,552c162,0 270,-199.2 270,-390l474,168c-105.6,307.2 -48,710.4 240,720l24,1002c-392,38.4 -728,54.4 -1008,48z");
    draw("M898.5,900.6l-21.2,11.3");
    draw(dart);
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.useSeamAllowance("0");
    AlterEngine.performSlash(P(868, 840), P(730, 273), []);
    AlterEngine.applySpread(0.5, "in", "add");
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("puts the pivot on the armhole and hinges there", () => {
    expect(outline.getNearestPoint(alter.slashStart!).getDistance(alter.slashStart!)).toBeLessThan(1e-3);
    expect(alter.currentSpreadPivot!.getDistance(alter.slashStart!)).toBeLessThan(1e-3);
    const armhole = paths().find((p) => p.closed)!;
    expect(armhole.segments.filter((s) => s.point.getDistance(alter.slashStart!) < 1e-3)).toHaveLength(2);
  });

  it("turns the dart as one, with the side seam it ends on", () => {
    const angle = alter.currentSpreadAngle;
    const hinge = alter.currentSpreadPivot!;
    const moved = paths().find((p) => !p.closed && p.segments.length > 2)!;
    const before = new paper.Path(dart).segments.map((s) => s.point);
    expect(moved.segments).toHaveLength(3);
    moved.segments.forEach((s, i) => expect(s.point.getDistance(before[i].rotate(angle, hinge))).toBeLessThan(1e-3));
  });
});
