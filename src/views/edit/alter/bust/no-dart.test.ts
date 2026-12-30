import { describe, it, expect } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";

const IN = 96;
const at = (x: number, y: number) => new paper.Point(60 + x * IN, 60 + y * IN);
type XY = [number, number];

describe("bust adjustment with no dart", () => {
  let scope: paper.PaperScope;
  const FRONT: XY[] = [[0, 3.5], [2.1, 2.5], [5.35, 0.9], [7.3, 3.8], [7.6, 6.6], [10, 8.5], [10, 21], [0, 21]];
  const SMALLER = FRONT.map(([x, y]): XY => [x > 5 ? x - 1.5 : x, y > 20 ? y - 0.4 : y + 0.2]);
  const piece = () => scope.project.layers.find((l) => l.name === AlterEngine.alterState.alteredLayerName)!;
  const line = (name: string) => piece().getItem({ match: (i: paper.Item) => i.data?.called === name }) as paper.Path;
  const draw = (name: string, points: XY[], closed: boolean) =>
    new scope.Path({ segments: points.map(([x, y]) => at(x, y)), closed, data: { called: name }, strokeColor: "black" });
  const nearestTo = (name: string, pt: paper.Point) => line(name).getNearestPoint(pt).getDistance(pt);
  const crossings = (name: string) => line(name).getIntersections(line(name), (c: paper.CurveLocation) => c.isCrossing());

  const front = (more: () => void = () => {}) => {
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
  const adjust = (direction: "add" | "remove" = "add", amount = 1, endsAtWaist = false) => {
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("dartless");
    AlterEngine.setBustEndsAtWaist(endsAtWaist);
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 10 * IN, (17 * IN) / 0.85));
    for (const [mark, x, y] of [["cfNeck", 0, 3.5], ["waistCenter", 0, 17.5], ["waistSide", 10, 17.5], ["armholePoint1", 10, 8.5], ["armholePoint5", 7.6, 6.6], ["apex", 4.5, 10.5]] as const) {
      AlterEngine.updateBustHandle(mark, at(x, y));
    }
    AlterEngine.settleBustMarks();
    AlterEngine.applyBustAdjust(amount, "in", direction);
  };
  /** How far along a line it is from the underarm to the hem at the side. */
  const sideSeam = (name: string) => {
    const path = line(name);
    const hem = path.segments.reduce((a, b) => (b.point.x + b.point.y > a.point.x + a.point.y ? b : a)).point;
    const [a, b] = [AlterEngine.alterState.bustTemplate!.armholePoint1, hem].map((p) => path.getNearestLocation(p).offset);
    const along = Math.abs(a - b);
    return Math.min(along, path.length - along);
  };

  it.each(["add", "remove"] as const)("alters every size, and none crosses itself (%s)", (direction) => {
    front(() => draw("smaller", SMALLER, true));
    adjust(direction, 1.5);
    for (const [name, underarm] of [["cut", at(10, 8.5)], ["smaller", at(8.5, 8.7)]] as const) {
      expect(nearestTo(name, underarm)).toBeGreaterThan(IN / 4);
      expect(crossings(name)).toHaveLength(0);
    }
  });

  it.each(["add", "remove"] as const)("alters the cutting line drawn twice the same both times (%s)", (direction) => {
    front(() => draw("again", FRONT, true));
    adjust(direction);
    for (let i = 0; i < 200; i++) expect(nearestTo("cut", line("again").getPointAt((line("again").length * i) / 200))).toBeLessThan(0.1);
  });

  it("cuts at the neck, the shoulder and the middle of the armscye, and not above it", () => {
    front();
    adjust("add", 1);
    const marks = AlterEngine.alterState.helperGroup!.children.map((c) => c.data?.isBustHandle).filter(Boolean);
    expect(marks).toEqual(expect.arrayContaining(["neckPoint", "shoulderPoint", "armholePoint5"]));
    expect(marks).not.toContain("armholePoint4");
    // From the shoulder to the middle of the armscye turns as one: the armhole keeps its shape there.
    const [a, b] = [at(5.9, 1.72), at(7.45, 5.2)];
    const corner = line("cut").segments.map((s) => s.point).find((p) => p.getDistance(at(7.3, 3.8)) < IN)!;
    expect(corner).toBeDefined();
    expect(a.getDistance(at(7.3, 3.8)) - line("cut").getNearestPoint(a.add(corner).subtract(at(7.3, 3.8))).getDistance(corner)).toBeLessThan(2);
    expect(b.getDistance(at(7.3, 3.8)) - line("cut").getNearestPoint(b.add(corner).subtract(at(7.3, 3.8))).getDistance(corner)).toBeLessThan(2);
  });

  it.each(["add", "remove"] as const)("keeps the side seam's length where the piece goes on below the waist (%s)", (direction) => {
    front();
    adjust(direction, 0);
    const before = sideSeam("cut");
    AlterEngine.applyBustAdjust(1, "in", direction);
    expect(Math.abs(sideSeam("cut") - before)).toBeLessThan(2);
  });

  it("leaves the side of the waist where it is where the piece ends there, and moves the centre front", () => {
    front();
    adjust("add", 1, true);
    expect(nearestTo("cut", at(10, 17.5))).toBeLessThan(0.1);
    expect(nearestTo("cut", at(10, 21))).toBeLessThan(0.1);
    expect(nearestTo("cut", at(0, 21.5))).toBeLessThan(0.1);
  });

  it("curves the side seam toward its mark on every size, from the underarm to the waist", () => {
    front(() => draw("smaller", SMALLER, true));
    adjust("add", 1, true);
    const middle = AlterEngine.alterState.bustTemplate!.armholePoint1.add(at(10, 17.5)).multiply(0.5);
    AlterEngine.updateBustHandle("sideSeamControl", middle.add(new paper.Point(-IN, 0)));
    // A curve goes half as far as what it's drawn toward.
    expect(nearestTo("cut", middle.add(new paper.Point(-IN / 2, 0)))).toBeLessThan(2);
    expect(nearestTo("cut", at(10, 17.5))).toBeLessThan(0.1);
    expect(nearestTo("smaller", at(8.5, 17.5))).toBeLessThan(1);
    expect(crossings("smaller")).toHaveLength(0);
  });

  it("turns a notch by the armhole with its part, keeps a label's shape, and leaves the grainline", () => {
    front(() => {
      new scope.Group({ children: [draw("notch", [[8.8, 7.55], [8.6, 7.8]], false)], data: { isNotch: true } });
      new scope.PointText({ point: at(7, 14), content: "FRONT", data: { called: "label" } });
      new scope.Group({ children: [draw("grain", [[1, 6], [1, 16]], false)], data: { isGrainline: true } });
    });
    const label = () => piece().getItem({ match: (i: paper.Item) => i.data?.called === "label" });
    const way = () => line("notch").lastSegment.point.subtract(line("notch").firstSegment.point).angle;
    adjust("add", 0);
    const [angle, width] = [way(), label().bounds.width];
    AlterEngine.applyBustAdjust(1, "in", "add");
    expect(Math.abs(way() - angle)).toBeGreaterThan(1);
    expect(label().bounds.width).toBeCloseTo(width, 3);
    expect(line("grain").firstSegment.point.getDistance(at(1, 6))).toBeLessThan(0.01);
  });

  it("opens one saved with a mark at the upper armscye", () => {
    front();
    adjust("add", 1);
    AlterEngine.commitAlteration();
    const saved = scope.project.layers.find((l) => l.name === "Bodice (Altered)")!;
    const shape = () => (scope.project.layers.find((l) => l.name === "Bodice (Altered)")!.getItem({ match: (i: paper.Item) => i.data?.called === "cut" }) as paper.Path).pathData;
    const before = shape();
    const old = JSON.stringify(saved.data);
    expect(old).toContain('"armholePoint5"');
    saved.data = JSON.parse(old.replaceAll('"armholePoint5"', '"armholePoint4":{"x":760,"y":425},"armholePoint5"'));
    AlterEngine.reopenAlteration(saved);
    expect(AlterEngine.alterState.bustPatternType).toBe("dartless");
    AlterEngine.applyBustAdjust(1, "in", "add");
    AlterEngine.commitAlteration();
    expect(shape()).toBe(before);
  });
});
