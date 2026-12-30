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
    Engine.resetHistory("Opened");
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    const outline: [number, number][] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 17.5], [0, 17.5]];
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

  it("keeps a dragged lower dart leg where it was put", () => {
    AlterEngine.applyBustAdjust(1, "in", "add");
    const before = AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower.clone();
    const target = before.add(new scope.Point(0, 0.25 * IN));
    AlterEngine.updateBustHandle("sideDartLower", target);
    const after = AlterEngine.alterState.bustTemplate!.extraPoints!.sideDartLower;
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
    Engine.resetHistory("Opened");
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
    expect(label().bounds.center.y - middle.y).toBeCloseTo(IN / 2, 1);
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
