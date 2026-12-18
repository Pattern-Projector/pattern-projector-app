import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import type { MoveDartSettings } from "./types";

/**
 * A front bodice (96 to the inch): centre front at x = 100, the neck at the top, the shoulder out
 * to (300, 140), the armhole straight down to the underarm (450, 300), the side seam to the waist
 * at (450, 800). The apex is at (250, 400).
 */
describe("Moving a dart", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const apex = P(250, 400);
  const working = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
  const outline = () =>
    (working().getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[]).sort(
      (a, b) => b.bounds.area - a.bounds.area
    )[0];
  const corners = () => outline().segments.map((s) => s.point);
  const has = (x: number, y: number) => corners().some((pt) => pt.getDistance(P(x, y)) < 0.5);
  const legs = () =>
    (working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[]).map((p) => p.segments.map((s) => s.point));
  const def = () => AlterEngine.openDefinition()!;

  function bodice(points: [number, number][] = [[100, 100], [300, 140], [450, 300], [450, 800], [100, 800]]) {
    const piece = new scope.Layer({ name: "Front bodice" });
    piece.activate();
    new scope.Path({ segments: points, closed: true, strokeColor: "black", parent: piece });
    Engine.settings.activeLayerName = "Front bodice";
    return piece;
  }

  /** A wedge 1/2" deep at the middle of the armhole, moved to the side seam at y = 500. */
  function armholeWedge() {
    bodice();
    AlterEngine.startAlteration("dart", "move");
    def().moveHandle!("apex", apex);
    def().moveHandle!("source", P(375, 220));
    def().moveHandle!("target", P(460, 500));
    alter.spreadAmount = 0.5;
    AlterEngine.refreshAlteration();
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowanceUnit("in");
    AlterEngine.setSeamAllowance("0");
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("starts with its target square to the source from the apex, and does nothing until the wedge has a depth", () => {
    bodice();
    AlterEngine.startAlteration("dart", "move");
    expect(AlterEngine.dartKind()).toBe("move");
    expect(def().handles!().map((h) => h.key)).toEqual(["source", "apex", "target"]);
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("folds out armhole gaping into a dart at the side (p. 118): the underarm turns about the apex, the rest stays", () => {
    armholeWedge();
    expect(AlterEngine.isAlterationReady()).toBe(true);
    // Neck, shoulder, waist and centre front stay where they were.
    for (const [x, y] of [[100, 100], [300, 140], [450, 800], [100, 800]]) expect(has(x, y)).toBe(true);
    // The underarm turned about the apex, as far from it as before, toward the shoulder (closing the armhole).
    const underarm = corners().find((p) => p.getDistance(apex) > 0 && Math.abs(p.getDistance(apex) - P(450, 300).getDistance(apex)) < 0.01 && p.getDistance(P(450, 300)) > 1)!;
    expect(underarm).toBeDefined();
    expect(underarm.y).toBeLessThan(300);
    // The armhole is shorter by the wedge, closed up: one line from the shoulder to the underarm.
    const armhole = P(300, 140).getDistance(underarm);
    expect(armhole).toBeCloseTo(P(300, 140).getDistance(P(450, 300)) - 48, -0.5);
    // A new dart at the side seam, its legs either side of y = 500, its point an inch from the apex.
    const [dart] = legs();
    expect(dart).toHaveLength(3);
    expect(dart[1].getDistance(apex)).toBeCloseTo(96, 6);
    const gap = dart[0].getDistance(dart[2]);
    expect(gap).toBeGreaterThan(20);
    expect(dart.some((p) => p.getDistance(P(450, 500)) < 0.5)).toBe(true);
  });

  it("opens as wide at the side as it closes at the armhole, by angle", () => {
    armholeWedge();
    const [dart] = legs();
    const opened = dart[0].subtract(apex).getAngle(dart[2].subtract(apex));
    // The armhole's legs, 1/4" either side of the middle along the line.
    const along = P(450, 300).subtract(P(300, 140)).normalize(24);
    const closed = P(375, 220).subtract(along).subtract(apex).getAngle(P(375, 220).add(along).subtract(apex));
    expect(opened).toBeCloseTo(closed, 6);
  });

  it("turns the other part instead with Swap side: then the underarm stays and the shoulder and neck turn", () => {
    armholeWedge();
    AlterEngine.swapMoveSide();
    expect(has(450, 300)).toBe(true);
    expect(has(300, 140)).toBe(false);
    expect(has(100, 100)).toBe(false);
  });

  it("moves a side dart drawn on the piece to the waist, closing it where it was: the side below it turns up to close it", () => {
    // A side dart drawn as two lines from (450, 450) and (450, 530) to (330, 470).
    const piece = bodice();
    new scope.Path({ segments: [[450, 450], [330, 470]], strokeColor: "black", parent: piece });
    new scope.Path({ segments: [[450, 530], [330, 470]], strokeColor: "black", parent: piece });
    AlterEngine.startAlteration("dart", "move");
    expect(AlterEngine.moveSourceIsDart()).toBe(true);
    def().moveHandle!("apex", P(330, 470));
    def().moveHandle!("target", P(330, 810));
    expect(AlterEngine.isAlterationReady()).toBe(true);
    // The old legs are gone; the new dart opens at the waist.
    const all = legs();
    expect(all).toHaveLength(1);
    // One leg where the target was on the waist, the other its twin on the part that turned.
    expect(all[0].some((p) => p.getDistance(P(330, 800)) < 0.5)).toBe(true);
    expect(all[0][0].getDistance(P(330, 470))).toBeCloseTo(330, 6);
    expect(all[0][2].getDistance(P(330, 470))).toBeCloseTo(330, 6);
    const opened = all[0][0].subtract(P(330, 470)).getAngle(all[0][2].subtract(P(330, 470)));
    const was = P(450, 450).subtract(P(330, 470)).getAngle(P(450, 530).subtract(P(330, 470)));
    expect(opened).toBeCloseTo(was, 6);
    expect(working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isDartLegs && !i.data?.isHelper })).toHaveLength(0);
  });

  it("takes away the old dart's legs where they're in a group, as on an imported SVG", () => {
    const piece = bodice();
    new scope.Path({ segments: [[450, 450], [330, 470]], strokeColor: "black", parent: piece });
    new scope.Path({ segments: [[450, 530], [330, 470]], strokeColor: "black", parent: piece });
    new scope.Group({ children: piece.removeChildren(), parent: piece });
    AlterEngine.startAlteration("dart", "move");
    def().moveHandle!("apex", P(330, 470));
    def().moveHandle!("target", P(330, 810));
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isDartLegs && !i.data?.isHelper })).toHaveLength(0);
  });

  it("draws the new dart's legs as wide as the cutting line at any zoom", () => {
    bodice();
    scope.project.activeLayer.children[0].strokeScaling = false;
    AlterEngine.startAlteration("dart", "move");
    def().moveHandle!("apex", apex);
    def().moveHandle!("source", P(375, 220));
    def().moveHandle!("target", P(460, 500));
    alter.spreadAmount = 0.5;
    AlterEngine.refreshAlteration();
    const [dart] = working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs });
    expect(dart.strokeScaling).toBe(false);
    expect(dart.strokeWidth).toBe(outline().strokeWidth);
  });

  it("evens out the side seam where a dart with legs 3/8\" different in length closed", () => {
    const piece = bodice();
    const tip = P(250, 470);
    new scope.Path({ segments: [[450, 450], tip], strokeColor: "black", parent: piece });
    new scope.Path({ segments: [[450, 597], tip], strokeColor: "black", parent: piece });
    expect(P(450, 597).getDistance(tip) - P(450, 450).getDistance(tip)).toBeCloseTo(36, 0);
    AlterEngine.startAlteration("dart", "move");
    expect(AlterEngine.moveSourceIsDart()).toBe(true);
    def().moveHandle!("apex", tip);
    def().moveHandle!("target", P(250, 810));
    expect(AlterEngine.isAlterationReady()).toBe(true);

    // The sharpest turn from one short step to the next, within 1 1/4" of where it closed (the underarm corner is 1 1/2" up).
    const line = outline();
    const closed = line.getNearestLocation(P(450, 450)).offset;
    let sharpest = 0;
    for (let o = closed - 120; o < closed + 120; o += 2) {
      const at = (d: number) => line.getTangentAt((d + line.length) % line.length);
      sharpest = Math.max(sharpest, Math.abs(at(o).getDirectedAngle(at(o + 2))));
    }
    expect(sharpest).toBeLessThan(10);
    // The underarm is still a corner.
    expect(corners().some((pt) => Math.abs(pt.getDistance(tip) - P(450, 300).getDistance(tip)) < 0.5)).toBe(true);
  });

  it("can't put the new dart where the source is, or pivot about a point off the piece", () => {
    armholeWedge();
    def().moveHandle!("target", P(375, 215));
    expect(AlterEngine.isAlterationReady()).toBe(false);
    def().moveHandle!("target", P(460, 500));
    def().moveHandle!("apex", P(600, 400));
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("is saved as a move, and opens again as one", () => {
    armholeWedge();
    AlterEngine.setMoveSetBack(1.5);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Front bodice (Altered)")!;
    const saved = AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as MoveDartSettings;
    expect(saved).toMatchObject({ kind: "move", apex: { x: 250, y: 400 }, wedge: 0.5, setBack: 1.5 });
    AlterEngine.changeStep(piece, 0);
    expect(AlterEngine.dartKind()).toBe("move");
    expect(legs()[0][1].getDistance(apex)).toBeCloseTo(144, 6);
  });
});
