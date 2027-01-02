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
    AlterEngine.startAlteration("dart", "wedge");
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
    AlterEngine.startAlteration("dart", "wedge");
    expect(AlterEngine.dartKind()).toBe("wedge");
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

  it("turns the other part for a step saved that way: the underarm stays and the shoulder and neck turn", () => {
    armholeWedge();
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
    (AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as { swapSide?: boolean }).swapSide = true;
    AlterEngine.changeStep(piece, 0);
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
    def().moveHandle!("apex", P(330, 470));
    def().moveHandle!("target", P(330, 810));
    AlterEngine.setMovePart(1);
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
    AlterEngine.setMovePart(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isDartLegs && !i.data?.isHelper })).toHaveLength(0);
  });

  it("draws the new dart's legs as wide as the cutting line at any zoom", () => {
    bodice();
    scope.project.activeLayer.children[0].strokeScaling = false;
    AlterEngine.startAlteration("dart", "wedge");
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
    def().moveHandle!("apex", tip);
    def().moveHandle!("target", P(250, 810));
    AlterEngine.setMovePart(1);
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

  describe("moving part of a dart", () => {
    const tip = P(330, 470);
    const opening = (line: paper.Point[], at = line[1]) => line[0].subtract(at).getAngle(line[2].subtract(at));
    const was = P(450, 450).subtract(tip).getAngle(P(450, 530).subtract(tip));
    /** The dart left at the side, and the new one at the waist. */
    const both = () => {
      const all = legs();
      expect(all).toHaveLength(2);
      const left = all.find((l) => l[1].getDistance(tip) < 0.01)!;
      return { left, moved: all.find((l) => l !== left)! };
    };

    /** A side dart drawn as two lines, moved to the waist from its own point. */
    function sideDart(part: number) {
      const piece = bodice();
      new scope.Path({ segments: [[450, 450], tip], strokeColor: "black", parent: piece });
      new scope.Path({ segments: [[450, 530], tip], strokeColor: "black", parent: piece });
      AlterEngine.startAlteration("dart", "move");
      def().moveHandle!("apex", tip);
      def().moveHandle!("target", P(330, 810));
      AlterEngine.setMovePart(part);
    }

    it.each([0.25, 0.5, 0.8])("splits its angle between the old dart and the new one (%d of it)", (part) => {
      sideDart(part);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const { left, moved } = both();
      expect(opening(moved, tip)).toBeCloseTo(was * part, 6);
      expect(opening(left) + opening(moved, tip)).toBeCloseTo(was, 6);
      // Both darts' legs end on the cutting line, at its corners.
      for (const p of [left[0], left[2], moved[0], moved[2]]) expect(has(p.x, p.y)).toBe(true);
      // The old dart's own lines are gone.
      expect(working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isDartLegs && !i.data?.isHelper })).toHaveLength(0);
    });

    it("draws the smaller dart's cap so it lies along the seam once it's folded and pressed", () => {
      sideDart(0.5);
      const { left } = both();
      const line = outline();
      const at = (p: paper.Point) => line.segments.findIndex((s) => s.point.getDistance(p) < 0.01);
      const [a, b] = [at(left[0]), at(left[2])];
      const n = line.segments.length;
      // One point between the legs: the cap, in the middle of the dart.
      expect((b - a + n) % n).toBe(2);
      const cap = line.segments[(a + 1) % n].point;
      expect(cap.subtract(tip).getAngle(left[0].subtract(tip))).toBeCloseTo(opening(left) / 2, 6);
      // Folded over its first leg, the cap lies back along the side seam.
      const turn = left[0].subtract(tip).getDirectedAngle(cap.subtract(tip));
      const folded = cap.rotate(-2 * turn, tip);
      const before = line.segments[(a - 1 + n) % n].point;
      expect(Math.abs(folded.subtract(left[0]).getDirectedAngle(before.subtract(left[0])))).toBeLessThan(0.01);
    });

    it("leaves a smaller V where the dart was a V in the cutting line", () => {
      bodice([[100, 100], [300, 140], [450, 300], [450, 450], [330, 470], [450, 530], [450, 800], [100, 800]]);
      AlterEngine.startAlteration("dart", "move");
      def().moveHandle!("apex", tip.add(P(-1, 0)));
      def().moveHandle!("target", P(330, 810));
      AlterEngine.setMovePart(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      // Only the new dart has legs drawn; the V is still in the cutting line, half as wide.
      expect(legs()).toHaveLength(1);
      const line = outline();
      const v = line.segments.find((s) => s.point.getDistance(tip) < 1)!;
      expect(v).toBeDefined();
      const left = v.previous.point.subtract(v.point).getAngle(v.next.point.subtract(v.point));
      expect(left / was).toBeCloseTo(0.5, 1);
    });

    it("keeps the old dart's point in the middle where the apex is past it", () => {
      sideDart(0.5);
      def().moveHandle!("apex", P(250, 480));
      const left = legs().find((l) => l[1].getDistance(tip) < 10)!;
      expect(left).toBeDefined();
      expect(left[1].getDistance(P(250, 480))).toBeCloseTo(tip.getDistance(P(250, 480)), 6);
      expect(opening(left)).toBeLessThan(was);
    });

    it("is saved with how much moved, and opens again with it", () => {
      sideDart(0.5);
      const before = both();
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name === "Front bodice (Altered)")!;
      const step = AlterEngine.alterationSteps(piece)[0];
      expect(AlterEngine.settingsOf(step)).toMatchObject({ kind: "change", part: 0.5 });
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.movePart()).toBe(0.5);
      expect(both().left[0].getDistance(before.left[0])).toBeLessThan(0.01);
      AlterEngine.setMovePart(1);
      expect(legs()).toHaveLength(1);
      expect(def().current()).toMatchObject({ part: 1 });
    });
  });

  describe("with none of the dart moved, as it starts", () => {
    const tip = P(330, 470);
    const box = () => outline().bounds;
    /** A side dart drawn as two lines, open in Change a dart. */
    function sideDart(tool = "change") {
      const piece = bodice();
      new scope.Path({ segments: [[450, 450], tip], strokeColor: "black", parent: piece });
      new scope.Path({ segments: [[450, 530], tip], strokeColor: "black", parent: piece });
      AlterEngine.startAlteration("dart", tool);
    }

    it("leaves the piece as it is, with no new dart", () => {
      sideDart();
      expect(AlterEngine.movePart()).toBe(0);
      expect(AlterEngine.moveSetBack()).toBe(0);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      expect(legs()).toHaveLength(0);
    });

    it("starts on the dart that's on the cutting line, not another size's, and moves one that stops short of a corner of it", () => {
      const piece = bodice();
      // A smaller size's dart, drawn first: its upper leg stops short of the corner at (450, 300).
      const inner = [P(415, 300), P(415, 360)];
      for (const [legs, to] of [[inner, P(300, 330)], [[P(450, 450), P(450, 530)], tip]] as const) for (const leg of legs) new scope.Path({ segments: [leg, to], strokeColor: "black", parent: piece });
      AlterEngine.startAlteration("dart", "change");
      const handle = (key: string) => def().handles!().find((h) => h.key === key)!.point;
      expect(handle("leg0").x).toBeCloseTo(450, 0);
      // The other one, by dragging Dart onto it.
      def().moveHandle!("source", P(415, 330));
      expect(handle("leg0").x).toBeCloseTo(415, 0);
      def().moveHandle!("target", P(300, 800));
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("has the mark for where it'd go from the start, and dragging that moves all of it", () => {
      sideDart("move");
      const target = () => def().handles!().find((h) => h.key === "target")!.point;
      const names = () => alter.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content);
      expect(names()).toContain("Drag to move the dart");
      def().moveHandle!("target", P(300, 820));
      expect(target().y).toBeCloseTo(800, 0);
      expect(AlterEngine.movePart()).toBe(1);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(names()).toContain("New dart");
      // A part that's been chosen is kept.
      AlterEngine.setMovePart(0.5);
      def().moveHandle!("target", P(250, 820));
      expect(AlterEngine.movePart()).toBe(0.5);
    });

    it("says how far the point is from the apex only once that's set", () => {
      sideDart();
      const summary = () => def().summary!(def().current());
      expect(summary()).toBe("");
      AlterEngine.setMoveSetBack(0.5);
      expect(summary()).toBe("1/2 in");
      AlterEngine.setMovePart(0.5);
      expect(summary()).toBe("50%");
    });

    it("makes the dart shorter by how far its point is from the apex, with its legs where they were on the seam", () => {
      sideDart();
      AlterEngine.setMoveSetBack(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const [dart, ...others] = legs();
      expect(others).toHaveLength(0);
      expect(dart[1].getDistance(tip)).toBeCloseTo(48, 6);
      expect(dart[1].x).toBeGreaterThan(tip.x);
      expect([dart[0].y, dart[2].y].sort()).toEqual([450, 530]);
      // The rest of the piece hasn't moved, and the lines it was drawn with are gone.
      for (const [x, y] of [[100, 100], [300, 140], [450, 300], [450, 800], [100, 800]]) expect(has(x, y)).toBe(true);
      expect(working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isDartLegs && !i.data?.isHelper })).toHaveLength(0);
    });

    it("makes it longer, up to an apex that's put past its point", () => {
      sideDart();
      def().moveHandle!("apex", P(234, 470));
      expect(AlterEngine.moveSetBack()).toBeCloseTo(1, 6);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      AlterEngine.setMoveSetBack(0.25);
      const [dart] = legs();
      expect(dart[1].getDistance(P(234, 470))).toBeCloseTo(24, 6);
    });

    it("changes the length of a V in the cutting line", () => {
      bodice([[100, 100], [300, 140], [450, 300], [450, 450], [330, 470], [450, 530], [450, 800], [100, 800]]);
      AlterEngine.startAlteration("dart", "change");
      const area = Math.abs(outline().area);
      AlterEngine.setMoveSetBack(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(has(330, 470)).toBe(false);
      expect(has(450, 450) && has(450, 530)).toBe(true);
      // Less is cut away, and it's as big as it was.
      expect(Math.abs(outline().area)).toBeGreaterThan(area + 500);
      expect([box().width, box().height]).toEqual([350, 700]);
    });

    it("is saved, and opens again the same, with a new dart once some of it moves", () => {
      sideDart();
      AlterEngine.setMoveSetBack(0.5);
      const before = legs()[0];
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name === "Front bodice (Altered)")!;
      expect(AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0])).toMatchObject({ kind: "change", part: 0, setBack: 0.5, setsOwnPoint: true });
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.movePart()).toBe(0);
      expect(legs()).toHaveLength(1);
      legs()[0].forEach((p, i) => expect(p.getDistance(before[i])).toBeLessThan(0.01));
      AlterEngine.setMovePart(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(legs()).toHaveLength(2);
      // Both points are as far from the apex.
      for (const dart of legs()) expect(dart[1].getDistance(tip)).toBeCloseTo(48, 1);
    });
  });

  describe("a dart marked by hand", () => {
    const openLines = () => working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isDartLegs && !i.data?.isHelper });
    const keys = () => def().handles!().map((h) => h.key);
    const at = (key: string) => def().handles!().find((h) => h.key === key)!.point;
    const drop = (key: string, pt: paper.Point) => {
      def().moveHandle!(key, pt);
      def().dropHandle!();
    };
    const shape = () => corners().map((p) => p.round().toString()).sort();
    const leg = (piece: paper.Layer, segments: unknown[]) => new scope.Path({ segments, strokeColor: "black", parent: piece } as object);
    const found = (piece: paper.Layer, y = 450) => [y, y + 80].forEach((end) => leg(piece, [[450, end], [330, y + 20]]));
    /** Its legs stop too far short of the point to be found. */
    function missed(piece: paper.Layer) {
      leg(piece, [[450, 450], [375, 462.5]]);
      leg(piece, [[450, 530], [375, 492.5]]);
    }

    it("moves the same as one that was found, with its old legs gone", () => {
      found(bodice());
      AlterEngine.startAlteration("dart", "move");
      def().moveHandle!("target", P(330, 810));
      AlterEngine.setMovePart(1);
      const want = shape();
      AlterEngine.cancelAlteration();
      scope.project.clear();

      missed(bodice());
      AlterEngine.startAlteration("dart", "move");
      // Just the dart to mark, until it's marked.
      expect(keys()).toEqual(["leg0", "leg1", "tip"]);
      expect(def().template!.area()).not.toBeNull();
      expect(AlterEngine.isAlterationReady()).toBe(false);
      drop("leg0", P(455, 448));
      drop("leg1", P(446, 533));
      drop("tip", P(330, 470));
      expect(def().template!.area()).toBeNull();
      expect(at("apex").getDistance(P(330, 470))).toBeLessThan(1);
      def().moveHandle!("target", P(330, 810));
      AlterEngine.setMovePart(1);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(shape()).toEqual(want);
      expect(openLines()).toHaveLength(0);

      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name === "Front bodice (Altered)")!;
      expect(AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0])).toMatchObject({ kind: "change", marked: { found: false } });
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.dartKind()).toBe("move");
      expect(shape()).toEqual(want);
    });

    it("can be dragged off one that was found, and the tip shows once the apex is apart from it", () => {
      found(bodice());
      AlterEngine.startAlteration("dart", "move");
      AlterEngine.setMovePart(0.5);
      expect(keys()).toEqual(["apex", "target", "leg0", "leg1", "newPoint"]);
      drop("apex", P(250, 480));
      expect(keys()).toContain("tip");
      drop("leg0", P(450, 400));
      expect(at("leg0").y).toBeCloseTo(400, 3);
      expect(at("apex").x).toBe(250);
    });

    it("goes onto another dart that was found, and a wedge stays off them", () => {
      const piece = bodice();
      found(piece);
      found(piece, 640);
      AlterEngine.startAlteration("dart", "change");
      const other = at("source").y < 600 ? 680 : 490;
      drop("source", P(445, other));
      expect(at("source").y).toBeCloseTo(other, 3);
      expect(at("apex").y).toBeCloseTo(other - 20, 3);
      AlterEngine.startAlteration("dart", "wedge");
      drop("source", P(450, 492));
      expect(at("source").y).toBeCloseTo(492, 3);
      expect(AlterEngine.isAlterationReady()).toBe(false);
    });

    it("opens one saved before darts could be marked as it did", () => {
      found(bodice());
      AlterEngine.startAlteration("dart", "change");
      const old = { kind: "move", source: { x: 450, y: 488 }, apex: { x: 330, y: 470 }, target: { x: 330, y: 800 }, wedge: 0, unit: "in", setBack: 1, press: 0 };
      def().start(old);
      expect(AlterEngine.dartKind()).toBe("move");
      expect(AlterEngine.isAlterationReady()).toBe(true);
      def().start({ ...old, source: { x: 375, y: 220 }, wedge: 0.5 });
      expect(AlterEngine.dartKind()).toBe("wedge");
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });
  });

  it.each([0.25, 0.5, 0.75])("isn't needed for a wedge: adding a dart %s\" deep and moving all of it does the same", (amount) => {
    const made = () => scope.project.layers.filter((l) => l.visible && l.name.endsWith("(Altered)")).pop()!;
    const lines = () => (made().getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[]).map((p) => p.clone({ insert: false }) as paper.Path);
    const moveTo = (key: string, at: paper.Point) => def().moveHandle!(key, at);
    const curvedArmhole = () => {
      const [line] = bodice().children as paper.Path[];
      line.segments[1].handleOut = P(-20, 90);
      line.segments[2].handleIn = P(-70, 0);
    };

    curvedArmhole();
    AlterEngine.startAlteration("dart", "wedge");
    for (const [key, at] of [["apex", apex], ["source", P(330, 250)], ["target", P(460, 500)]] as const) moveTo(key, at);
    alter.spreadAmount = amount;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    const wedge = lines();
    scope.project.clear();

    curvedArmhole();
    AlterEngine.startAlteration("dart");
    for (const [key, at] of [["seam", P(330, 250)], ["point", apex]] as const) moveTo(key, at);
    alter.spreadAmount = amount;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    const piece = made();
    piece.activate();
    Engine.settings.activeLayerName = piece.name;
    AlterEngine.startAlteration("dart", "move");
    for (const [key, at] of [["apex", apex], ["target", P(460, 500)]] as const) moveTo(key, at);
    AlterEngine.commitAlteration();
    const moved = lines();

    expect(moved).toHaveLength(wedge.length);
    const apart = (a: paper.Path, b: paper.Path) => Math.max(...Array.from({ length: 200 }, (_, i) => a.getPointAt((a.length * i) / 200)).map((p) => b.getNearestPoint(p).getDistance(p)));
    for (const line of wedge) expect(Math.min(...moved.map((m) => Math.max(apart(line, m), apart(m, line))))).toBeLessThan(0.01);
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
    expect(AlterEngine.dartKind()).toBe("wedge");
    expect(legs()[0][1].getDistance(apex)).toBeCloseTo(144, 6);
  });
});
