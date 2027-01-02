import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { outlineOf, type FoundDart } from "./dart-geometry";
import { planDart } from "./dart-depth";
import type { DartSettings } from "./types";

/**
 * A skirt 10" wide and 20" long (96 to the inch), its waist along the top at y = 100, from
 * x = 100 to 1060. With a waist dart drawn as two lines, or cut into the waist as a V, or none.
 */
describe("A dart", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const working = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
  const outline = () =>
    (working().getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[]).sort(
      (a, b) => b.bounds.area - a.bounds.area
    )[0];
  const has = (pts: paper.Point[], x: number, y: number) => pts.some((pt) => pt.getDistance(P(x, y)) < 0.5);
  const corners = () => outline().segments.map((s) => s.point);
  const openLines = () => working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[];

  function skirt(points: [number, number][] = [[100, 100], [1060, 100], [1060, 2020], [100, 2020]]) {
    const piece = new scope.Layer({ name: "Skirt front" });
    piece.activate();
    new scope.Path({ segments: points, closed: true, strokeColor: "black", parent: piece });
    Engine.settings.activeLayerName = "Skirt front";
    return piece;
  }

  /** A dart 1" wide at the waist (530 to 630) and 4" long, drawn as two lines. */
  function drawnDart(piece: paper.Layer) {
    new scope.Path({ segments: [[530, 100], [580, 484]], strokeColor: "black", parent: piece });
    new scope.Path({ segments: [[630, 100], [580, 484]], strokeColor: "black", parent: piece });
  }

  const deepen = (inches: number, direction: "add" | "remove" = "add") => {
    alter.spreadAmount = inches;
    alter.spreadDirection = direction;
    AlterEngine.refreshAlteration();
  };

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

  it("starts in the middle of the top edge, 3\" long, and isn't made until it has a depth", () => {
    skirt();
    AlterEngine.startAlteration("dart");
    const handles = Object.fromEntries(AlterEngine.openDefinition()!.handles!().map((h) => [h.key, h.point]));
    expect(handles.seam.round()).toEqual(P(580, 100));
    expect(handles.point.round()).toEqual(P(580, 388));
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(openLines()).toHaveLength(0);
  });

  it("is added to a piece that has a line with no points, as some patterns do", () => {
    new scope.Path({ strokeColor: "black", parent: skirt() });
    AlterEngine.startAlteration("dart");
    expect(() => deepen(1)).not.toThrow();
    expect(has(corners(), 532, 100)).toBe(true);
  });

  it("adds a dart with its legs the depth apart and a cap that lies on the seam when it's folded closed", () => {
    skirt();
    AlterEngine.startAlteration("dart");
    deepen(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const pts = corners();
    expect(has(pts, 532, 100)).toBe(true);
    expect(has(pts, 628, 100)).toBe(true);
    // The cap stands out of the waist on the dart's middle line.
    const cap = pts.find((p) => p.y < 99)!;
    expect(cap.x).toBeCloseTo(580, 6);
    // Folded closed toward the first leg (the cap turned over that leg's line), it's on the waist.
    const tip = P(580, 388);
    const leg = pts.find((p) => p.getDistance(P(532, 100)) < 0.5)!;
    const along = leg.subtract(tip).normalize();
    const folded = tip.add(along.multiply(2 * cap.subtract(tip).dot(along))).subtract(cap.subtract(tip));
    expect(folded.y).toBeCloseTo(100, 6);
    // Its legs are drawn.
    const legs = openLines();
    expect(legs).toHaveLength(1);
    expect(legs[0].segments.map((s) => s.point.round())).toEqual([P(532, 100), P(580, 388), P(628, 100)].map((p) => p.round()));
  });

  it("presses the other way when asked, with the cap folded over the other leg", () => {
    skirt();
    AlterEngine.startAlteration("dart");
    const settings = { ...(AlterEngine.openDefinition()!.current() as DartSettings), amount: 1, press: 1 as const };
    AlterEngine.openDefinition()!.start(settings);
    const pts = corners();
    const cap = pts.find((p) => p.y < 99)!;
    const tip = P(580, 388);
    const leg = pts.find((p) => p.getDistance(P(628, 100)) < 0.5)!;
    const along = leg.subtract(tip).normalize();
    const folded = tip.add(along.multiply(2 * cap.subtract(tip).dot(along))).subtract(cap.subtract(tip));
    expect(folded.y).toBeCloseTo(100, 6);
  });

  it("is pressed the other way from the toolbar, shown by an arrow toward that leg", () => {
    skirt();
    AlterEngine.startAlteration("dart");
    // Slanting: pressed one way or the other, the cap's a different shape.
    AlterEngine.openDefinition()!.moveHandle!("point", P(700, 388));
    deepen(1);
    // Between the legs (532 and 628): pressed toward the shorter leg, it dips into the piece, so the longer leg's trimmed to match.
    const cap = () => corners().find((p) => p.x > 540 && p.x < 620)!.clone();
    const before = cap();
    expect(AlterEngine.dartPress()).toBe(0);
    AlterEngine.pressDartOtherWay();
    expect(AlterEngine.dartPress()).toBe(1);
    expect(before.y).toBeLessThan(100);
    expect(cap().y).toBeGreaterThan(100);
    // Folded over the second leg, it's on the waist.
    const tip = P(700, 388);
    const along = P(628, 100).subtract(tip).normalize();
    const c = cap().subtract(tip);
    expect(tip.add(along.multiply(2 * c.dot(along))).subtract(c).y).toBeCloseTo(100, 6);
    const marks = alter.helperGroup!.children.filter((c) => c.data?.isBustHandle);
    expect(marks.map((m) => m.data.isBustHandle).sort()).toEqual(["point", "seam"]);
  });

  it("says why it can't be made, with its point off the piece", () => {
    skirt();
    AlterEngine.startAlteration("dart");
    AlterEngine.openDefinition()!.moveHandle!("point", P(580, 50));
    deepen(1);
    expect(AlterEngine.isAlterationReady()).toBe(false);
    const texts = alter.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content);
    expect(texts.some((s) => s.includes("inside the piece"))).toBe(true);
  });

  describe("asked for too much", () => {
    const at = (key: string) => AlterEngine.openDefinition()!.handles!().find((h) => h.key === key)!.point;
    const says = (words: string) => alter.helperGroup!.children.some((c) => c.className === "PointText" && (c as paper.PointText).content.includes(words));
    const whole = 960 * 1920;

    it("stops a point dragged past the far edge just short of it, and says so", () => {
      skirt();
      AlterEngine.startAlteration("dart");
      deepen(1);
      AlterEngine.openDefinition()!.moveHandle!("point", P(580, 5000));
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(at("point").round()).toEqual(P(580, 1996));
      expect(says("as long as the dart can go")).toBe(true);
      const saved = AlterEngine.openDefinition()!.current() as { point: { x: number; y: number } };
      expect(P(saved.point.x, saved.point.y).round()).toEqual(P(580, 1996));
      AlterEngine.openDefinition()!.moveHandle!("point", P(580, 1000));
      expect(at("point").round()).toEqual(P(580, 1000));
      expect(says("as long as the dart can go")).toBe(false);
    });

    it("makes one that's short and wide already deeper still, but not by a lot", () => {
      const seam = new paper.Path({ segments: [[100, 100], [1060, 100], [1060, 2020], [100, 2020]], closed: true, insert: false });
      const dart = { point: P(580, 220), legs: [P(450, 100), P(710, 100)], drawn: "lines" } as FoundDart;
      expect(planDart(seam, dart, 24, 0)?.depth).toBe(24);
      expect(planDart(seam, dart, 480, 0)?.depth).toBeLessThan(100);
    });

    it("isn't stopped by its own seam drawn twice", () => {
      skirt([[100, 100], [1060, 100], [1060, 2020], [100, 2020], [100, 100], [100, 112], [1060, 112], [1060, 100]]);
      AlterEngine.startAlteration("dart");
      AlterEngine.openDefinition()!.moveHandle!("point", P(580, 600));
      expect(at("point").round()).toEqual(P(580, 600));
    });

    it("stops where the piece does on the way to a point that's on it again farther on", () => {
      // A bite out of the right side, as at a crotch.
      skirt([[100, 100], [1060, 100], [1060, 800], [400, 800], [400, 1200], [1060, 1200], [1060, 2020], [100, 2020]]);
      AlterEngine.startAlteration("dart");
      deepen(1);
      AlterEngine.openDefinition()!.moveHandle!("point", P(580, 1600));
      expect(at("point").round()).toEqual(P(580, 776));
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it.each([6, 12, 20, 50])("is only as deep as there's room for when it's %s\" deep, and is saved as deep as it is", (inches) => {
      skirt();
      AlterEngine.startAlteration("dart");
      deepen(inches);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(says("as deep as the dart can go")).toBe(true);
      // The piece keeps its corners and its size, and the cap stays by the seam.
      for (const [x, y] of [[100, 100], [1060, 100], [1060, 2020], [100, 2020]]) expect(has(corners(), x, y)).toBe(true);
      expect(Math.abs(outline().area) / whole).toBeCloseTo(1, 1);
      const [a, , b] = openLines()[0].segments.map((s) => s.point);
      expect(100 - outline().bounds.top).toBeLessThanOrEqual(a.getDistance(b));
      const saved = AlterEngine.openDefinition()!.current() as { amount: number };
      expect(saved.amount * 96).toBeCloseTo(a.getDistance(b), 1);
      const shape = outline().pathData;
      AlterEngine.openDefinition()!.start(saved);
      expect(outline().pathData).toBe(shape);
    });

    it("keeps to its own seam near a corner, but goes over a notch", () => {
      skirt([[100, 100], [700, 100], [700, 112], [712, 112], [712, 100], [1060, 100], [1060, 2020], [100, 2020]]);
      AlterEngine.startAlteration("dart");
      const { moveHandle } = AlterEngine.openDefinition()!;
      moveHandle!("seam", P(640, 100));
      moveHandle!("point", P(640, 1500));
      deepen(3);
      expect(openLines()[0].segments[2].point.x).toBeGreaterThan(720);
      moveHandle!("seam", P(960, 100));
      deepen(6);
      expect(has(corners(), 1060, 100)).toBe(true);
      expect(openLines()[0].segments[2].point.y).toBeCloseTo(100, 1);
      expect(says("as deep as the dart can go")).toBe(true);
    });
  });

  it("follows its seam handle along the edge, with its point coming along", () => {
    skirt();
    AlterEngine.startAlteration("dart");
    AlterEngine.openDefinition()!.moveHandle!("seam", P(300, 90));
    const handles = Object.fromEntries(AlterEngine.openDefinition()!.handles!().map((h) => [h.key, h.point.round()]));
    expect(handles.seam).toEqual(P(300, 100));
    expect(handles.point).toEqual(P(300, 388));
  });

  it("makes a dart drawn on the piece deeper, half each way, with its old legs drawn again", () => {
    drawnDart(skirt());
    AlterEngine.startAlteration("dart", "change");
    const handles = Object.fromEntries(AlterEngine.openDefinition()!.handles!().map((h) => [h.key, h.point.round()]));
    expect([handles.leg0.x, handles.leg1.x].sort()).toEqual([530, 630]);
    // Its tip is under the apex until they're apart.
    expect(handles.apex).toEqual(P(580, 484));
    deepen(0.5);
    expect(has(corners(), 506, 100)).toBe(true);
    expect(has(corners(), 654, 100)).toBe(true);
    const legs = openLines();
    expect(legs).toHaveLength(1);
    expect(legs[0].data.isDartLegs).toBe(true);
    expect(has(legs[0].segments.map((s) => s.point), 580, 484)).toBe(true);
  });

  it("makes a dart drawn on the piece shallower, and closes it when asked for more than it has", () => {
    drawnDart(skirt());
    AlterEngine.startAlteration("dart", "change");
    deepen(0.5, "remove");
    expect(has(corners(), 554, 100)).toBe(true);
    expect(has(corners(), 606, 100)).toBe(true);
    deepen(1.5, "remove");
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(openLines()).toHaveLength(0);
    expect(outline().length).toBeCloseTo(2 * (960 + 1920));
    expect(alter.helperGroup!.children.some((c) => c.className === "PointText" && (c as paper.PointText).content.includes("closed completely"))).toBe(true);
  });

  it("closes a V cut into the waist, and shortens the seam by no more than the dart when it keeps its length", () => {
    skirt([[100, 100], [530, 100], [580, 484], [630, 100], [1060, 100], [1060, 2020], [100, 2020]]);
    AlterEngine.startAlteration("dart", "change");
    deepen(1.5, "remove");
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(outline().length).toBeCloseTo(2 * (960 + 1920));
    AlterEngine.openDefinition()!.start({ ...(AlterEngine.openDefinition()!.current() as DartSettings), keepLength: true } as DartSettings);
    expect(outline().bounds.width).toBeCloseTo(960);
    expect(corners().filter((p) => Math.abs(p.y - 100) < 1).reduce((w, p) => Math.max(w, p.x), 0) - Math.min(...corners().filter((p) => Math.abs(p.y - 100) < 1).map((p) => p.x))).toBeCloseTo(860, 0);
  });

  it("goes past the end of a line onto the next, on a piece drawn as open lines", () => {
    const piece = skirt();
    piece.removeChildren();
    const at = [[100, 100], [600, 100], [1060, 100], [1060, 2020], [100, 2020]];
    at.forEach((from, i) => new scope.Path({ segments: [from, at[(i + 1) % at.length]], strokeColor: "black", parent: piece }));
    AlterEngine.startAlteration("dart");
    AlterEngine.openDefinition()!.moveHandle!("seam", P(1040, 100));
    AlterEngine.openDefinition()!.moveHandle!("point", P(900, 400));
    deepen(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(has(corners(), 992, 100)).toBe(true);
    expect(has(corners(), 1060, 128)).toBe(true);
  });

  it("can't make a dart shallower where there isn't one", () => {
    skirt();
    AlterEngine.startAlteration("dart");
    deepen(0.5, "remove");
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("opens a V cut into the waist along the waist, keeping it a V", () => {
    skirt([[100, 100], [530, 100], [580, 484], [630, 100], [1060, 100], [1060, 2020], [100, 2020]]);
    AlterEngine.startAlteration("dart", "change");
    deepen(0.5);
    const pts = corners();
    expect(has(pts, 506, 100)).toBe(true);
    expect(has(pts, 654, 100)).toBe(true);
    expect(has(pts, 580, 484)).toBe(true);
    expect(has(pts, 530, 100)).toBe(false);
    expect(pts.some((p) => p.y < 99)).toBe(false);
    expect(openLines()).toHaveLength(0);
  });

  it("is saved with where it is and how deep, and opens again as it was", () => {
    drawnDart(skirt());
    AlterEngine.startAlteration("dart", "change");
    deepen(0.5);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Skirt front (Altered)")!;
    const step = AlterEngine.alterationSteps(piece)[0];
    expect(step.type).toBe("dart");
    const saved = AlterEngine.settingsOf(step) as DartSettings;
    expect(saved).toMatchObject({ kind: "change", marked: { tip: { x: 580, y: 484 }, found: true }, depth: 0.5, direction: "add", part: 0 });
    alter.spreadAmount = 0;
    AlterEngine.changeStep(piece, 0);
    expect(alter.mode).toBe("dart");
    expect(alter.spreadAmount).toBe(0.5);
    expect(has(corners(), 506, 100)).toBe(true);
  });

  describe("on a cutting line drawn as open lines, as from a PDF", () => {
    /** The skirt as four lines (waist, right side, hem, left side), with the waist dart. */
    function openSkirt() {
      const piece = new scope.Layer({ name: "Skirt front" });
      piece.activate();
      const corner: [number, number][] = [[100, 100], [1060, 100], [1060, 2020], [100, 2020]];
      corner.forEach((from, i) => new scope.Path({ segments: [from, corner[(i + 1) % 4]], strokeColor: "black", parent: piece }));
      drawnDart(piece);
      Engine.settings.activeLayerName = "Skirt front";
    }
    const lineAt = (x: number, y: number) => openLines().find((l) => l.getNearestPoint(P(x, y)).getDistance(P(x, y)) < 0.5)!;
    const points = (line: paper.Path) => line.segments.map((s) => s.point);

    it("deepens the dart as on a closed outline, changing only the waist line", () => {
      openSkirt();
      AlterEngine.startAlteration("dart", "change");
      const handles = Object.fromEntries(AlterEngine.openDefinition()!.handles!().map((h) => [h.key, h.point.round()]));
      expect([handles.leg0.x, handles.leg1.x].sort()).toEqual([530, 630]);
      // Its tip is under the apex until they're apart.
    expect(handles.apex).toEqual(P(580, 484));
      deepen(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const waist = points(lineAt(300, 100));
      expect(has(waist, 100, 100)).toBe(true);
      expect(has(waist, 506, 100)).toBe(true);
      expect(has(waist, 654, 100)).toBe(true);
      expect(has(waist, 1060, 100)).toBe(true);
      expect(waist.some((p) => p.y < 99)).toBe(true);
      // Four sides and the dart's legs, drawn again where they are now.
      expect(openLines()).toHaveLength(5);
      const legs = openLines().filter((l) => l.data.isDartLegs);
      expect(legs).toHaveLength(1);
      expect(has(points(legs[0]), 506, 100)).toBe(true);
      expect(has(points(legs[0]), 580, 484)).toBe(true);
    });

    it("keeps the seam's length by moving both lines that meet at its end", () => {
      openSkirt();
      AlterEngine.startAlteration("dart", "change");
      deepen(0.5);
      AlterEngine.setDartKeepsSeamLength(true);
      const end = AlterEngine.openDefinition()!.handles!().find((h) => h.key === "end")!.point;
      expect(Math.abs(end.x - 580)).toBeGreaterThan(500);
      const meeting = openLines().filter((l) => !l.data.isDartLegs && has(points(l), end.x, end.y));
      expect(meeting).toHaveLength(2);
    });

    it("makes the lines one when they'd not be found to go round the piece any more", () => {
      const piece = new scope.Layer({ name: "Skirt front" });
      piece.activate();
      // The waist is only just shorter than the right side, until it has the dart. A short line starts nearer its end than the side does.
      const lines = [[[100, 100], [1060, 100]], [[1060, 110], [1060, 1072]], [[1060, 1072], [100, 1072]], [[100, 1072], [100, 118]], [[1062, 100], [1090, 60]]];
      for (const segments of lines) new scope.Path({ segments, strokeColor: "black", parent: piece });
      drawnDart(piece);
      Engine.settings.activeLayerName = "Skirt front";
      AlterEngine.startAlteration("dart", "change");
      deepen(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const found = outlineOf(working());
      expect(found?.bounds.width).toBeCloseTo(960, 0);
      expect(found?.bounds.bottom).toBeCloseTo(1072, 0);
    });

    it("moves the dart, joining the lines into one outline", () => {
      openSkirt();
      AlterEngine.startAlteration("dart", "change");
      AlterEngine.setMovePart(1);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(outline().bounds.height).toBeGreaterThan(1900);
    });
  });

  it("keeping the waist's length, takes a dart on the side seam along with the side seam", () => {
    const piece = skirt();
    drawnDart(piece);
    new scope.Path({ segments: [[1060, 600], [760, 648]], strokeColor: "black", parent: piece });
    new scope.Path({ segments: [[1060, 696], [760, 648]], strokeColor: "black", parent: piece });
    AlterEngine.startAlteration("dart", "change");
    deepen(1);
    AlterEngine.setDartKeepsSeamLength(true);
    AlterEngine.openDefinition()!.moveHandle!("end", P(1060, 100));
    // The waist's end went out 1"; the side seam swings from the hem, and the dart goes with it.
    const at = (y: number) => 1060 + 96 * (1 - (y - 100) / 1920);
    expect(has(corners(), 1156, 100)).toBe(true);
    const side = openLines().filter((l) => l.bounds.center.y > 500).flatMap((l) => l.segments.map((s) => s.point));
    expect(has(side, at(600), 600)).toBe(true);
    expect(has(side, at(696), 696)).toBe(true);
    expect(has(side, 760 + at(648) - 1060, 648)).toBe(true);
  });

  describe("keeping the seam's length (back neck gaping, p. 84)", () => {
    /**
     * A back bodice: its neckline curving up from centre back to the neck (200, 100), its shoulder from there to the shoulder point (500, 160), then
     * the armhole curving down to the underarm (560, 420), the side, the hem and centre back.
     */
    function backBodice() {
      const piece = new scope.Layer({ name: "Back bodice" });
      piece.activate();
      const outline = new scope.Path({ closed: true, strokeColor: "black", parent: piece });
      // The neckline comes up to the neck from below, square to the shoulder there.
      outline.add(new scope.Segment(P(200, 100), P(-10, 40), P(0, 0)));
      outline.add(new scope.Segment(P(500, 160), P(0, 0), P(-10, 120)));
      outline.add(new scope.Segment(P(560, 420), P(-40, -40), P(0, 0)));
      outline.add(P(560, 900), P(100, 900), P(100, 110));
      Engine.settings.activeLayerName = "Back bodice";
    }
    const neck = P(200, 100);
    /** The shoulder's length once the dart is sewn: neck to the first leg, and the second leg to the shoulder point. */
    const sewnShoulder = () => {
      const legs = openLines()[0].segments.map((s) => s.point);
      const shoulderPoint = outline().segments[(outline().segments.findIndex((s) => s.point.getDistance(legs[2]) < 0.5) + 1) % outline().segments.length].point;
      return { length: neck.getDistance(legs[0]) + legs[2].getDistance(shoulderPoint), shoulderPoint };
    };

    function shoulderDart() {
      backBodice();
      AlterEngine.startAlteration("dart");
      AlterEngine.openDefinition()!.moveHandle!("seam", P(300, 118));
      deepen(0.5);
    }

    it("is off to start with: the shoulder is shorter by the dart", () => {
      shoulderDart();
      expect(AlterEngine.dartKeepsSeamLength()).toBe(false);
      expect(sewnShoulder().length).toBeCloseTo(P(500, 160).getDistance(neck) - 48, 0);
    });

    it("lengthens the shoulder at the shoulder point, the end farther from the dart, so it's as long sewn as it was", () => {
      shoulderDart();
      AlterEngine.setDartKeepsSeamLength(true);
      const { length, shoulderPoint } = sewnShoulder();
      expect(length).toBeCloseTo(P(500, 160).getDistance(neck), 1);
      // Out along the shoulder's line, and the armhole carries on from it to the same underarm.
      expect(shoulderPoint.getDistance(P(500, 160))).toBeGreaterThan(40);
      expect(Math.abs(shoulderPoint.subtract(neck).cross(P(500, 160).subtract(neck)))).toBeLessThan(1e-6 * 1e4);
      expect(has(corners(), 560, 420)).toBe(true);
      expect(has(corners(), 200, 100)).toBe(true);
      // Its end can be dragged.
      expect(AlterEngine.openDefinition()!.handles!().find((h) => h.key === "end")!.point.getDistance(shoulderPoint)).toBeLessThan(0.01);
    });

    it("lengthens it at the neck instead when its end mark is dragged there, and is saved that way", () => {
      shoulderDart();
      AlterEngine.setDartKeepsSeamLength(true);
      AlterEngine.openDefinition()!.moveHandle!("end", P(210, 95));
      expect(has(corners(), 500, 160)).toBe(true);
      expect(has(corners(), 200, 100)).toBe(false);
      const saved = AlterEngine.openDefinition()!.current() as DartSettings;
      expect(saved).toMatchObject({ keepLength: true, lengthenEnd: 0 });
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name === "Back bodice (Altered)")!;
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.dartKeepsSeamLength()).toBe(true);
      expect(has(corners(), 500, 160)).toBe(true);
    });
  });

  describe("marked by hand", () => {
    const def = () => AlterEngine.openDefinition()!;
    const mark = (tip: paper.Point, a: paper.Point, b: paper.Point) => {
      def().moveHandle!("leg0", a);
      def().moveHandle!("leg1", b);
      def().moveHandle!("tip", tip);
      def().dropHandle!();
    };
    const texts = () => alter.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content);
    /** Drawn with a gap at the point too wide for the app to take it for a dart. */
    function missedDart(piece: paper.Layer) {
      new scope.Path({ segments: [[530, 100], [566, 440]], strokeColor: "black", parent: piece });
      new scope.Path({ segments: [[630, 100], [594, 440]], strokeColor: "black", parent: piece });
    }

    it("offers a shape to drag onto one that was missed", () => {
      missedDart(skirt());
      AlterEngine.startAlteration("dart", "change");
      expect(def().handles!().map((h) => h.key)).toEqual(["leg0", "leg1", "tip"]);
      expect(def().template!.area()).not.toBeNull();
      expect(alter.helperGroup!.children.some((c) => c.data?.isTemplateMove)).toBe(true);
      expect(texts().some((s) => s.includes("Drag the legs"))).toBe(true);
      // Nothing changes until it's on a dart.
      deepen(0.5);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      expect(openLines()).toHaveLength(2);
    });

    for (const direction of ["add", "remove"] as const) {
      it(`makes a missed dart ${direction === "add" ? "deeper" : "shallower"}, as one that was found, with its old legs gone`, () => {
        drawnDart(skirt());
        AlterEngine.startAlteration("dart", "change");
        deepen(0.5, direction);
        const want = corners().map((p) => p.round().toString());
        AlterEngine.cancelAlteration();
        scope.project.clear();

        missedDart(skirt());
        AlterEngine.startAlteration("dart", "change");
        // A little off: the legs go onto the edge, where the drawn ones meet it.
        mark(P(580, 484), P(534, 92), P(627, 107));
        expect(def().template!.area()).toBeNull();
        expect(alter.helperGroup!.children.filter((c) => c.data?.isReplacedLeg)).toHaveLength(2);
        deepen(0.5, direction);
        expect(AlterEngine.isAlterationReady()).toBe(true);
        expect(corners().map((p) => p.round().toString()).sort()).toEqual(want.sort());
        expect(openLines()).toHaveLength(1);
        expect(openLines()[0].data.isDartLegs).toBe(true);
      });
    }

    it("goes to where the legs would meet when they stop short, near the end of just one, and stays where it's placed after that", () => {
      missedDart(skirt());
      AlterEngine.startAlteration("dart", "change");
      // Under the apex, once the dart's marked.
      const tip = () => def().handles!().find((h) => h.key === "tip" || h.key === "apex")!.point;
      const drop = (key: string, at: paper.Point) => {
        def().moveHandle!(key, at);
        def().dropHandle!();
      };
      drop("leg0", P(530, 100));
      drop("leg1", P(630, 100));
      drop("tip", P(592, 442));
      expect(tip().getDistance(P(580, 572.2))).toBeLessThan(1);
      drop("leg1", P(800, 100));
      drop("tip", P(566, 440));
      expect(tip().round()).toEqual(P(566, 440));
      // Both legs are on theirs again, but the tip's been placed.
      drop("leg1", P(630, 100));
      expect(tip().round()).toEqual(P(566, 440));
    });

    it("goes onto a V in the cutting line, which stays a V", () => {
      skirt([[100, 100], [530, 100], [580, 484], [630, 100], [1060, 100], [1060, 2020], [100, 2020]]);
      AlterEngine.startAlteration("dart", "change");
      mark(P(300, 400), P(200, 100), P(300, 100));
      mark(P(583, 480), P(533, 100), P(628, 100));
      deepen(0.5);
      expect(has(corners(), 506, 100)).toBe(true);
      expect(has(corners(), 654, 100)).toBe(true);
      expect(openLines()).toHaveLength(0);
    });

    it("can be dragged off a dart that was found, and stays off it", () => {
      drawnDart(skirt());
      AlterEngine.startAlteration("dart", "change");
      def().moveHandle!("leg1", P(700, 100));
      def().moveHandle!("tip", P(590, 440));
      def().moveHandle!("tip", P(581, 483));
      def().dropHandle!();
      const at = Object.fromEntries(def().handles!().map((h) => [h.key, h.point.round()]));
      expect([at.leg0.x, at.leg1.x].sort()).toContain(700);
      expect(at.apex).toEqual(P(580, 484));
    });

    it("leaves the tip where it was placed when a leg's dropped, and the legs when the tip is", () => {
      const piece = skirt();
      drawnDart(piece);
      new scope.Path({ segments: [[800, 100], [850, 400]], strokeColor: "black", parent: piece });
      new scope.Path({ segments: [[900, 100], [850, 400]], strokeColor: "black", parent: piece });
      AlterEngine.startAlteration("dart", "change");
      const at = (key: string) => def().handles!().find((h) => h.key === key)!.point.clone();
      const drop = (key: string, pt: paper.Point) => {
        def().moveHandle!(key, pt);
        const rest = ["leg0", "leg1"].filter((k) => k !== key).map((k) => [k, at(k)] as const);
        def().dropHandle!();
        for (const [k, was] of rest) expect(at(k), k).toEqual(was);
      };
      drop("leg0", P(700, 100));
      // On the point of a dart that was found: its legs aren't taken, as one's been placed.
      drop("tip", P(850, 401));
      drop("tip", P(580, 485));
      drop("leg1", P(750, 100));
    });

    it("takes the legs of another dart found, when its tip's dropped on that one", () => {
      const piece = skirt();
      drawnDart(piece);
      new scope.Path({ segments: [[800, 100], [850, 400]], strokeColor: "black", parent: piece });
      new scope.Path({ segments: [[900, 100], [850, 400]], strokeColor: "black", parent: piece });
      AlterEngine.startAlteration("dart", "change");
      const tip = def().handles!().find((h) => h.key === "apex")!.point.x;
      const [x, legs] = Math.abs(tip - 580) < 1 ? [850, [800, 900]] : [580, [530, 630]];
      def().moveHandle!("tip", P(x, x === 850 ? 401 : 485));
      def().dropHandle!();
      expect(def().handles!().filter((h) => h.key.startsWith("leg")).map((h) => Math.round(h.point.x)).sort()).toEqual(legs);
    });

    it("adds a new dart beside one that's drawn, leaving that one alone", () => {
      drawnDart(skirt());
      AlterEngine.startAlteration("dart");
      def().moveHandle!("seam", P(700, 100));
      deepen(0.5);
      expect(has(corners(), 676, 100)).toBe(true);
      expect(openLines()).toHaveLength(3);
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name === "Skirt front (Altered)")!;
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.dartKind()).toBe("add");
    });

    it("takes away curved and dashed legs, and leaves a line down the middle and one across a leg", () => {
      const piece = skirt();
      new scope.Path({ segments: [new scope.Segment(P(530, 100), undefined, P(25, 125)), P(566, 440)], strokeColor: "black", parent: piece });
      for (const [from, to] of [[0, 0.2], [0.3, 0.5], [0.6, 0.85]]) {
        const at = (k: number) => P(630 - 50 * k, 100 + 384 * k);
        new scope.Path({ segments: [at(from), at(to)], strokeColor: "black", parent: piece });
      }
      const middle = new scope.Path({ segments: [[580, 100], [580, 484]], strokeColor: "black", parent: piece });
      const tick = new scope.Path({ segments: [[540, 250], [560, 246]], strokeColor: "black", parent: piece });
      AlterEngine.startAlteration("dart", "change");
      mark(P(580, 484), P(530, 100), P(630, 100));
      deepen(0.5);
      const left = openLines().filter((l) => !l.data.isDartLegs).map((l) => l.length).sort();
      expect(left).toEqual([tick.length, middle.length].sort());
    });

    it("is saved with its marks, and opens again on them; the shape turns and flips until it's placed", () => {
      missedDart(skirt());
      AlterEngine.startAlteration("dart", "change");
      const tip = () => def().handles!().find((h) => h.key === "tip")!.point;
      const before = tip().clone();
      def().template!.flip(true);
      expect(tip().y).toBeLessThan(before.y);
      def().template!.turn(180, def().template!.area()!.bounds.center);
      expect(tip().getDistance(before)).toBeLessThan(1);
      def().template!.move(P(10, 5));
      expect(tip().getDistance(before.add(P(10, 5)))).toBeLessThan(1);
      mark(P(580, 484), P(530, 100), P(630, 100));
      deepen(0.5);
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name === "Skirt front (Altered)")!;
      expect(AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0])).toMatchObject({ marked: { found: false } });
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.dartKind()).toBe("change");
      expect(has(corners(), 506, 100)).toBe(true);
    });

    it("opens a dart saved before there were marks as it did", () => {
      drawnDart(skirt());
      AlterEngine.startAlteration("dart", "change");
      const old = { seamAt: { x: 575, y: 100 }, point: { x: 580, y: 484 }, amount: 0.5, unit: "in", direction: "add", press: 0 };
      def().start(old);
      expect(has(corners(), 506, 100)).toBe(true);
      def().start({ ...old, seamAt: { x: 900, y: 100 }, point: { x: 900, y: 388 } });
      expect(AlterEngine.dartKind()).toBe("add");
      expect(has(corners(), 876, 100)).toBe(true);
    });
  });
});
