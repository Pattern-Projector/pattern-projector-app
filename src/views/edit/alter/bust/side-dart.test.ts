import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";

const IN = 96;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);

describe.each([
  ["darted", true],
  ["darted", false],
  ["waist_darted", true],
  ["waist_darted", false],
] as const)("bust adjustment: %s, ending at the waist: %s", (type, endsAtWaist) => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2000));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    const waistDart: [number, number][] = type === "waist_darted" ? [[4.25, 17.5], [3.75, 11.5], [3.25, 17.5]] : [];
    const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], ...waistDart, [0, 17.5]];
    new scope.Path({ segments: outline.map(([x, y]) => at(x, y)), closed: true, strokeColor: "black" });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(type);
    AlterEngine.setBustEndsAtWaist(endsAtWaist);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    AlterEngine.updateBustHandle("waistCenter", at(0, 17.5));
    AlterEngine.updateBustHandle("waistSide", at(10, 17.5));
  });

  // With a waist dart the side moves out at the waist too, and the dart takes that up.
  const waistOut = type === "waist_darted" ? 1 : 0;

  it.each([["add", 1], ["remove", -0.5]] as const)("moves the side below the dart (%s), level with the centre front", (direction, by) => {
    const sideX = () => AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower.x;
    AlterEngine.applyBustAdjust(0, "in", direction);
    const before = sideX();
    AlterEngine.applyBustAdjust(Math.abs(by), "in", direction);
    const t = AlterEngine.alterState.bustTemplate!;
    const base = AlterEngine.alterState.baseBustTemplate!;
    expect(by * (sideX() - before)).toBeGreaterThan(0);
    expect((t.waistSide.x - base.waistSide.x) / IN).toBeCloseTo(by * waistOut, 2);
    expect(t.waistSide.y).toBeCloseTo(t.waistCenter.y, 1);
  });

  if (type === "waist_darted") {
    it("puts what the side adds at the waist into the waist dart", () => {
      const width = () => {
        const extras = AlterEngine.alterState.bustTemplate!.extraPoints!;
        return Math.abs(extras.waistDartRight.x - extras.waistDartLeft.x) / IN;
      };
      const before = width();
      AlterEngine.applyBustAdjust(1, "in", "add");
      expect(width() - before).toBeGreaterThan(0.9);
      expect(width() - before).toBeLessThan(1.1);
    });
  }

  it.each([["sideDartLower", 0.25], ["sideDartUpper", -0.25]] as const)("keeps a dragged dart leg where it was put (%s)", (leg, by) => {
    AlterEngine.applyBustAdjust(1, "in", "add");
    const before = AlterEngine.alterState.bustTemplate!.extraPoints![leg].clone();
    const target = before.add(new scope.Point(0, by * IN));
    AlterEngine.updateBustHandle(leg, target);
    const after = AlterEngine.alterState.bustTemplate!.extraPoints![leg];
    expect(after.getDistance(target) / IN).toBeLessThan(0.15);
  });
});

describe("bust adjustment with a side dart: the rest of the piece", () => {
  let scope: paper.PaperScope;
  const FRONT: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 21], [0, 21]];
  const piece = () => scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
  const line = (name: string) => piece().getItem({ match: (i: paper.Item) => i.data?.called === name }) as paper.Path;
  const draw = (name: string, points: [number, number][], closed: boolean) =>
    new scope.Path({ segments: points.map(([x, y]) => at(x, y)), closed, data: { called: name }, strokeColor: "black" });

  const front = (more: () => void) => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2200));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    draw("cut", FRONT, true);
    more();
    Engine.settings.activeLayerName = layer.name;
  };
  const adjust = (direction: "add" | "remove" = "add", amount = 1) => {
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("darted");
    AlterEngine.setBustEndsAtWaist(false);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    for (const [mark, x, y] of [["cfNeck", 0, 3.5], ["waistCenter", 0, 17.5], ["waistSide", 10, 17.5], ["armholePoint1", 10, 8.5], ["armholePoint5", 7.6, 6.6], ["apex", 4.5, 10.5]] as const) {
      AlterEngine.updateBustHandle(mark, at(x, y));
    }
    AlterEngine.settleBustMarks();
    AlterEngine.applyBustAdjust(amount, "in", direction);
  };

  it.each(["add", "remove"] as const)("alters the cutting line drawn twice the same both times (%s)", (direction) => {
    front(() => draw("again", FRONT, true));
    adjust(direction);
    const [cut, again] = [line("cut"), line("again")];
    for (let i = 0; i < 200; i++) {
      const pt = again.getPointAt((again.length * i) / 200);
      expect(cut.getNearestPoint(pt).getDistance(pt)).toBeLessThan(0.1);
    }
  });

  it("puts the dart on every size, and none crosses itself", () => {
    const smaller = FRONT.map(([x, y]): [number, number] => [x > 5 ? x - 1.5 : x, y > 20 ? y - 0.4 : y + 0.2]);
    front(() => draw("smaller", smaller, true));
    const points = 8;
    adjust("add", 1.5);
    for (const name of ["cut", "smaller"]) {
      expect(line(name).segments.length).toBeGreaterThanOrEqual(points + 3);
      expect(line(name).getIntersections(line(name), (c: paper.CurveLocation) => c.isCrossing())).toHaveLength(0);
    }
  });

  it("turns a notch by the armhole with its part, keeps a label's shape, and leaves the grainline", () => {
    front(() => {
      new scope.Group({ children: [draw("notch", [[8.8, 7.55], [8.6, 7.8]], false)], data: { isNotch: true } });
      new scope.PointText({ point: at(7, 14), content: "FRONT", data: { called: "label" } });
      new scope.Group({ children: [draw("grain", [[2, 6], [2, 16]], false)], data: { isGrainline: true } });
    });
    const label = () => piece().getItem({ match: (i: paper.Item) => i.data?.called === "label" });
    adjust("add", 0);
    const notch = line("notch").lastSegment.point.subtract(line("notch").firstSegment.point).angle;
    const [width, middle] = [label().bounds.width, label().bounds.center];
    AlterEngine.applyBustAdjust(1, "in", "add");
    const turned = line("notch").lastSegment.point.subtract(line("notch").firstSegment.point).angle - notch;
    expect(Math.abs(turned)).toBeGreaterThan(1);
    expect(label().bounds.width).toBeCloseTo(width, 3);
    // Below the bust, it goes down with the centre front.
    const { waistCenter } = AlterEngine.alterState.bustTemplate!;
    expect(waistCenter.y).toBeGreaterThan(at(0, 17.5).y + IN / 4);
    expect(label().bounds.center.y - middle.y).toBeCloseTo(waistCenter.y - at(0, 17.5).y, 1);
    expect(line("grain").firstSegment.point.getDistance(at(2, 6))).toBeLessThan(0.01);
  });

  it("puts the dart where the cut crosses a much smaller size", () => {
    const small = FRONT.map(([x, y]): [number, number] => [x > 5 ? x - 3.5 : x, y]);
    front(() => draw("small", small, true));
    adjust("add", 1.5);
    AlterEngine.updateBustHandle("sideDartUpper", at(10, 13.5));
    AlterEngine.updateBustHandle("sideDartLower", at(10, 14.5));
    const cap = line("small").segments.length;
    expect(cap).toBeGreaterThanOrEqual(11);
    expect(line("small").getIntersections(line("small"), (c: paper.CurveLocation) => c.isCrossing())).toHaveLength(0);
  });

  it("leaves a curved side seam curved", () => {
    /** How much longer the seam from the dart to the waist is than straight across. */
    const bow = (curved: boolean) => {
      front(() => {});
      if (curved) (scope.project.activeLayer.firstChild as paper.Path).insert(6, new scope.Segment(at(9, 14.5), new scope.Point(0, -150), new scope.Point(0, 150)));
      adjust();
      const seam = line("cut");
      const [leg, waist] = [AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower, seam.getNearestPoint(AlterEngine.alterState.bustTemplate!.waistSide)];
      const [a, b] = [leg, waist].map((p) => seam.getNearestLocation(p).offset);
      return Math.abs(b - a) - leg.getDistance(waist);
    };
    expect(bow(true)).toBeGreaterThan(bow(false) + 3);
  });

  it("leaves the piece alone until the template's on it", () => {
    front(() => {});
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("darted");
    AlterEngine.initBustTemplate(new scope.Rectangle(3000, 60, 10 * IN, (17 * IN) / 0.85));
    AlterEngine.applyBustAdjust(1, "in", "add");
    expect(line("cut").segments.map((s) => s.point.toString())).toEqual(FRONT.map(([x, y]) => at(x, y).toString()));
  });
});

describe.each(["darted", "waist_darted"] as const)("bust adjustment (%s): the bust gets the whole amount above the dart too", (type) => {
  let scope: paper.PaperScope;
  const piece = () => scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
  const called = (name: string) => piece().getItem({ match: (i: paper.Item) => i.data?.called === name });
  /** A front with a side dart `wide` across, and dots just above its cut by the bust point and below its dart, adjusted. */
  const adjust = (wide: number, direction: "add" | "remove", amount: number) => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2200));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    const [upper, lower, tip] = [at(10, 11), at(10, 11 + wide), at(5.5, 11 + wide / 2)];
    const outline = [at(0, 3.5), at(2.1, 2.5), at(5.35, 0.9), at(7.3, 3.8), at(7.6, 6.6), at(10, 8.5), upper, tip, lower, at(10, 17.5), at(0, 17.5)];
    new scope.Path({ segments: outline, closed: true, strokeColor: "black", data: { called: "cut" } });
    const above = at(4.7, 10.4);
    new scope.Path.Circle({ center: above, radius: 2, strokeColor: "black", data: { called: "above" } });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(type);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    const marks: [string, paper.Point][] = [
      ["cfNeck", at(0, 3.5)], ["waistCenter", at(0, 17.5)], ["waistSide", at(10, 17.5)], ["armholePoint1", at(10, 8.5)], ["armholePoint5", at(7.6, 6.6)], ["apex", at(4.5, 10.5)],
      ["sideDartUpper", upper], ["sideDartLower", lower], ["sideDartPoint", tip],
    ];
    for (const [mark, pt] of marks) AlterEngine.updateBustHandle(mark, pt);
    AlterEngine.settleBustMarks();
    AlterEngine.applyBustAdjust(amount, "in", direction);
    const t = AlterEngine.alterState.bustTemplate!;
    const cut = called("cut") as paper.Path;
    return {
      above: (called("above")!.bounds.center.x - above.x) / IN,
      below: (t.extraPoints!.sideDartLower.x - lower.x) / IN,
      dart: t.extraPoints!.sideDartUpper.getDistance(t.extraPoints!.sideDartLower) / IN,
      drop: (t.waistCenter.y - at(0, 17.5).y) / IN,
      crossings: cut.getIntersections(cut, (c: paper.CurveLocation) => c.isCrossing()).length,
    };
  };

  it.each([["add", 0.5], ["add", 1], ["remove", 0.5]] as const)("moves both sides of the dart by the amount, and the dart changes to match (%s %s)", (direction, amount) => {
    const by = direction === "add" ? amount : -amount;
    const now = adjust(2, direction, amount);
    expect(Math.abs(now.above - by)).toBeLessThan(0.1);
    expect(now.below).toBeCloseTo(by, 1);
    expect(now.crossings).toBe(0);
    if (direction === "add") expect(now.dart).toBeGreaterThan(2 + amount);
    else expect(now.dart).toBeLessThan(2 - amount);
  });

  it("keeps the dart's legs on the side seam where the marks put the armhole's cut by the underarm", () => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 2200));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    const cut = new scope.Path({ segments: [at(0, 0), at(5.2, 0), at(10.4, 2.6), at(10.4, 10.4), at(0, 10.4)], closed: true, strokeColor: "black", data: { called: "cut" } });
    Engine.settings.activeLayerName = layer.name;
    AlterEngine.startBustAdjustment();
    AlterEngine.initBustTemplate(cut.bounds.clone());
    AlterEngine.setBustPatternType(type);
    AlterEngine.updateBustHandle("sideDartPoint", at(6.8, 5.75));
    AlterEngine.updateBustHandle("sideDartUpper", at(10.4, 5));
    AlterEngine.updateBustHandle("sideDartLower", at(10.4, 6.5));
    for (const amount of [0.5, 1, 1.5]) {
      AlterEngine.applyBustAdjust(amount, "in", "add");
      const { sideDartUpper, sideDartLower } = AlterEngine.alterState.bustTemplate!.extraPoints!;
      const line = called("cut") as paper.Path;
      for (const leg of [sideDartUpper, sideDartLower]) expect(line.segments.some((seg) => seg.point.getDistance(leg) < 0.01)).toBe(true);
    }
  });

  it.each([1, 1.5])("keeps the marks on the piece where the dart's shut (%s in)", (amount) => {
    adjust(1, "remove", amount);
    const t = AlterEngine.alterState.bustTemplate!;
    const cut = called("cut") as paper.Path;
    for (const mark of [t.armscyeSide, t.armholePoint1, t.extraPoints!.sideDartCentre, t.sideSeamControlUpper!]) {
      expect(cut.getNearestPoint(mark).getDistance(mark)).toBeLessThan(5);
    }
    const wedge = scope.project.getItem({ match: (i: paper.Item) => i.data?.isDartWedge })!;
    expect(wedge.bounds.right).toBeLessThan(cut.bounds.right + 5);
  });

  it.each(["Upper", "Lower"] as const)("shapes the side seam by hand where the dart's shut (%s)", (which) => {
    adjust(1, "remove", 1.5);
    const mark = AlterEngine.alterState.bustTemplate![`sideSeamControl${which}`]!;
    const to = mark.add(new paper.Point(40, 0));
    const off = () => (called("cut") as paper.Path).getNearestPoint(to).getDistance(to);
    const was = off();
    AlterEngine.updateBustHandle(`sideSeamControl${which}`, to);
    expect(off()).toBeLessThan(was - 10);
    const cut = called("cut") as paper.Path;
    expect(cut.getIntersections(cut, (c: paper.CurveLocation) => c.isCrossing())).toHaveLength(0);
  });

  it("puts the marks back where they were when the amount goes back to 0", () => {
    adjust(1, "add", 1);
    AlterEngine.applyBustAdjust(0, "in", "add");
    const { bustTemplate: t, baseBustTemplate: base } = AlterEngine.alterState;
    for (const mark of ["armscyeSide", "armholePoint1", "waistSide", "apex"] as const) expect(t![mark].getDistance(base![mark])).toBeLessThan(0.01);
  });

  it("shuts a dart that's taken in by more than it was, and brings the waist up no further", () => {
    const [one, more] = [1, 1.5].map((amount) => adjust(1, "remove", amount));
    for (const { dart, crossings } of [one, more]) {
      expect(dart).toBeLessThan(0.01);
      expect(crossings).toBe(0);
    }
    expect(more.below).toBeCloseTo(-1.5, 1);
    expect(more.drop).toBeCloseTo(one.drop, 2);
    AlterEngine.commitAlteration();
    expect(scope.project.getItems({ match: (i: paper.Item) => i.data?.dartType === "side" })).toHaveLength(0);
  });
});
