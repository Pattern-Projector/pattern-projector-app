import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { lengthAlong } from "./true-up";
import { seamChange } from "./armhole";
import { outlineOf } from "./dart-geometry";

const P = (x: number, y: number) => new paper.Point(x, y);

/**
 * A sleeve 1200 wide at the underarms (y = 500), its cap's top at (600, 0), its hem 800 wide at
 * y = 2000, and a front bodice beside it with a curved armhole from (2300, 140) to (2450, 700).
 */
describe("Fit the sleeve cap", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const layer = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const shown = () => layer(alter.alteredLayerName!);
  const def = () => AlterEngine.openDefinition()!;

  function sleeve(open = false) {
    const piece = new scope.Layer({ name: "Sleeve" });
    const cap = [
      new scope.Segment(P(0, 500), P(0, 0), P(160, -30)),
      new scope.Segment(P(240, 300), P(-70, 90), P(70, -90)),
      new scope.Segment(P(600, 0), P(-220, 0), P(220, 0)),
      new scope.Segment(P(960, 300), P(-70, -90), P(70, 90)),
      new scope.Segment(P(1200, 500), P(-160, -30), P(0, 0)),
    ];
    const rest = [P(1000, 2000), P(200, 2000)];
    if (open) {
      new scope.Path({ segments: cap, strokeColor: "black", parent: piece });
      new scope.Path({ segments: [P(1200, 500), rest[0]], strokeColor: "black", parent: piece });
      new scope.Path({ segments: rest, strokeColor: "black", parent: piece });
      new scope.Path({ segments: [rest[1], P(0, 500)], strokeColor: "black", parent: piece });
    } else new scope.Path({ segments: [...cap, ...rest], closed: true, strokeColor: "black", parent: piece });
    return piece;
  }

  function bodice() {
    const piece = new scope.Layer({ name: "Front" });
    const outline = new scope.Path({ closed: true, strokeColor: "black", parent: piece });
    outline.add(P(2000, 100));
    outline.add(new scope.Segment(P(2300, 140), P(0, 0), P(-20, 300)));
    outline.add(new scope.Segment(P(2450, 700), P(-150, -20), P(0, 0)));
    outline.add(P(2450, 1500));
    outline.add(P(2000, 1500));
    return piece;
  }

  const pick = (name: string) => {
    layer(name).activate();
    Engine.settings.activeLayerName = name;
  };
  /** Folds half an inch out of the front's armhole, into a dart at the side. */
  function moveWedge() {
    pick("Front");
    AlterEngine.startAlteration("dart", "move");
    AlterEngine.setMovePart(1);
    const on = outlineOf(layer("Front"))!;
    // The apex square to the armhole from the wedge, so it closes without a step.
    const at = on.getNearestLocation(P(2330, 500));
    const into = at.normal.multiply(on.contains(at.point.add(at.normal.multiply(5))) ? 200 : -200);
    def().moveHandle!("apex", at.point.add(into));
    def().moveHandle!("source", at.point);
    def().moveHandle!("target", P(2450, 1100));
    alter.spreadAmount = 0.5;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    return scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
  }
  /** Starts it, with its marks still off the piece. */
  function begin(amount: number, direction: "add" | "remove" = "remove") {
    pick("Sleeve");
    AlterEngine.startAlteration("cap_fit");
    alter.spreadAmount = amount;
    alter.spreadDirection = direction;
    AlterEngine.refreshAlteration();
  }
  /** Starts it, and drags its marks onto the sleeve. */
  function fit(amount: number, direction: "add" | "remove" = "remove") {
    begin(amount, direction);
    for (const [key, at] of [["cap", P(600, 0)], ["left", P(0, 500)], ["right", P(1200, 500)], ["hem", P(600, 2000)]] as const) def().moveHandle!(key, at);
  }
  const mark = (key: string) => def().handles!().find((h) => h.key === key)!.point;
  const corner = (near: paper.Point) => outlineOf(shown())!.segments.map((s) => s.point).sort((a, b) => a.getDistance(near) - b.getDistance(near))[0];
  const capLength = (l: paper.Layer, right: paper.Point, left = P(0, 500)) => lengthAlong(outlineOf(l)!, left, P(600, 0), right)!;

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

  it("starts as a template on any sleeve, and does nothing until its marks are on and there's an amount", () => {
    sleeve();
    begin(0.5);
    expect(def().template!.area()).not.toBeNull();
    expect(AlterEngine.isAlterationReady()).toBe(false);
    fit(0);
    expect(def().template!.area()).toBeNull();
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  for (const [direction, sign] of [["remove", -1], ["add", 1]] as const) {
    it(`${direction}: changes one half by the amount, and leaves the cap's height, the other half and the hem`, () => {
      const piece = sleeve();
      fit(0.5, direction);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const underarm = corner(P(1200, 500));
      expect(underarm.y).toBeCloseTo(500, 3);
      expect(Math.sign(underarm.x - 1200)).toBe(sign);
      expect(capLength(shown(), underarm) - capLength(piece, P(1200, 500))).toBeCloseTo(48 * sign, 1);
      const [was, now] = [outlineOf(piece)!, outlineOf(shown())!];
      for (let d = 0; d <= 1; d += 0.1) {
        const at = was.getPointAt(was.getNearestLocation(P(600, 0)).offset * d);
        expect(now.getNearestPoint(at).getDistance(at)).toBeLessThan(0.05);
      }
      for (const pt of [P(600, 0), P(1000, 2000), P(200, 2000)]) expect(corner(pt).getDistance(pt)).toBeLessThan(0.01);
      // The underarm seams still match, within a 16th of an inch or so.
      expect(Math.abs(underarm.getDistance(P(1000, 2000)) - P(0, 500).getDistance(P(200, 2000)))).toBeLessThan(10);
    });
  }

  it("changes the other half instead, and a notch goes with its half", () => {
    const piece = sleeve();
    for (const x of [240, 960]) new scope.Group({ children: [new scope.Path.Line({ from: [x, 300], to: [x, 320], strokeColor: "black" })], data: { isNotch: true }, parent: piece });
    fit(0.5);
    AlterEngine.swapCapHalf();
    expect(corner(P(0, 500)).x).toBeGreaterThan(20);
    expect(corner(P(1200, 500)).getDistance(P(1200, 500))).toBeLessThan(0.01);
    const [left, right] = shown().getItems({ match: (i: paper.Item) => i.className === "Group" && !!i.data?.isNotch }).map((i) => i.bounds.center.x);
    expect(left).toBeGreaterThan(250);
    expect(right).toBeCloseTo(960, 6);
  });

  it("works on a sleeve drawn as separate lines", () => {
    const piece = sleeve(true);
    fit(0.5);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(capLength(shown(), corner(P(1200, 500))) - capLength(piece, P(1200, 500))).toBeCloseTo(-48, 1);
  });

  describe("marked by hand", () => {
    const drop = (key: string, at: paper.Point) => def().moveHandle!(key, at);
    /** The same size of sleeve, with underarms that curve from the cap into the seams. */
    function rounded() {
      const piece = new scope.Layer({ name: "Sleeve" });
      new scope.Path({
        segments: [
          new scope.Segment(P(0, 560), P(0, 60), P(0, -40)),
          new scope.Segment(P(240, 300), P(-70, 90), P(70, -90)),
          new scope.Segment(P(600, 0), P(-220, 0), P(220, 0)),
          new scope.Segment(P(960, 300), P(-70, -90), P(70, 90)),
          new scope.Segment(P(1200, 560), P(0, -40), P(0, 60)),
          P(1000, 2000),
          P(200, 2000),
        ],
        closed: true, strokeColor: "black", parent: piece,
      });
      return piece;
    }

    it("starts as a sleeve to drag onto one with rounded underarms, and fits its cap", () => {
      const piece = rounded();
      begin(0.5);
      expect(def().template!.area()).not.toBeNull();
      expect(alter.helperGroup!.children.some((c) => c.data?.isTemplateMove)).toBe(true);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      for (const [key, at] of [["cap", P(600, -10)], ["left", P(-8, 560)], ["right", P(1210, 560)], ["hem", P(600, 2010)]] as const) drop(key, at);
      expect(def().template!.area()).toBeNull();
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const on = outlineOf(shown())!;
      const underarm = on.segments.map((s) => s.point).filter((p) => p.x > 1000 && Math.abs(p.y - 560) < 1)[0];
      expect(underarm.x).toBeLessThan(1190);
      expect(capLength(shown(), underarm, P(0, 560)) - capLength(piece, P(1200, 560), P(0, 560))).toBeCloseTo(-48, 1);
      for (const pt of [P(0, 560), P(600, 0), P(1000, 2000), P(200, 2000)]) expect(corner(pt).getDistance(pt)).toBeLessThan(0.01);
      const before = underarm.x;
      AlterEngine.commitAlteration();
      const made = scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
      AlterEngine.reopenAlteration(made);
      expect(mark("hem").getDistance(P(600, 2000))).toBeLessThan(0.5);
      expect(outlineOf(shown())!.segments.some((s) => Math.abs(s.point.x - before) < 0.01)).toBe(true);
    });

    it("eases back to as it was at the hem mark, wherever that's put", () => {
      sleeve();
      fit(0.5);
      const hem = () => outlineOf(shown())!.getNearestPoint(P(1100, 1250)).getDistance(P(1100, 1250));
      const low = hem();
      drop("hem", P(1100, 1250));
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(low).toBeGreaterThan(10);
      expect(hem()).toBeLessThan(0.1);
      drop("hem", P(20, 490));
      expect(AlterEngine.isAlterationReady()).toBe(false);
    });

    it("goes back to the shape when a mark's dragged off, and turns and flips with it", () => {
      sleeve();
      fit(0.5);
      drop("hem", P(600, 1500));
      expect(AlterEngine.isAlterationReady()).toBe(false);
      const { template } = def();
      expect(template!.area()).not.toBeNull();
      const cap = mark("cap").clone();
      template!.flip(true);
      expect(mark("cap").y).toBeGreaterThan(cap.y);
      template!.flip(true);
      expect(mark("cap").getDistance(cap)).toBeLessThan(0.01);
    });

    it("opens one saved before the hem had a mark just as it was made", () => {
      sleeve();
      fit(0.5);
      const want = outlineOf(shown())!.segments.map((s) => s.point.round().toString());
      const saved = def().current() as { marks: { hem?: unknown } };
      delete saved.marks.hem;
      def().start(saved);
      expect(outlineOf(shown())!.segments.map((s) => s.point.round().toString())).toEqual(want);
    });
  });

  it("changes the cap by a lot when asked, and by as much as it can when that's less", () => {
    const layer = sleeve();
    const was = capLength(layer, P(1200, 500));
    fit(20, "add");
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const said = () => alter.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content);
    expect(said().some((s) => s.includes("this half gets"))).toBe(false);
    // Well past half as wide again, which used to be the most.
    const wide = outlineOf(shown())!;
    const underarm = wide.segments.map((s) => s.point).sort((a, b) => a.x - b.x || a.y - b.y);
    expect(Math.max(underarm[underarm.length - 1].x - 1200, -underarm[0].x)).toBeGreaterThan(600);
    expect(wide.getCrossings(wide)).toHaveLength(0);
    alter.spreadDirection = "remove";
    AlterEngine.refreshAlteration();
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(said().some((s) => s.includes("as short as this half gets"))).toBe(true);
    expect(outlineOf(shown())!.getCrossings(outlineOf(shown())!)).toHaveLength(0);
    // Shorter than it was, with the other half as it was.
    expect(Math.min(capLength(shown(), corner(P(1200, 500)), corner(P(0, 500))), was)).toBeLessThan(was);
  });

  it("takes the amount from an armhole a wedge has been folded out of", () => {
    sleeve();
    bodice();
    const front = moveWedge();
    fit(0);
    expect(AlterEngine.capFitPieces().map((l) => l.name)).toEqual([front.name]);
    AlterEngine.setCapFitPiece(front.name);
    expect(alter.spreadDirection).toBe("remove");
    expect(alter.spreadAmount).toBeGreaterThan(0.4);
    expect(alter.spreadAmount).toBeLessThan(0.6);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();
    const made = scope.project.layers.find((l) => l.name.startsWith("Sleeve") && AlterEngine.alterationSteps(l).length > 0)!;
    expect(AlterEngine.alterationSteps(made).map((s) => s.type)).toEqual(["cap_fit"]);
    // Opened again, it's as it was.
    AlterEngine.reopenAlteration(made);
    expect(alter.spreadAmount).toBeGreaterThan(0.4);
    expect(AlterEngine.isAlterationReady()).toBe(true);
  });

  it("measures the same whether the altered piece has been moved, turned or flipped since", () => {
    bodice();
    const front = moveWedge();
    const original = layer(AlterEngine.originalOf(front)!);
    const change = () => seamChange(front, original, null)!.change;
    const first = change();
    expect(first).toBeLessThan(-38);
    front.translate(P(-900, 300));
    front.rotate(130);
    expect(change()).toBeCloseTo(first, 1);
    front.scale(-1, 1);
    expect(change()).toBeCloseTo(first, 1);
  });

  it("measures the seam its mark is dragged to", () => {
    const original = bodice();
    const piece = original.clone({ insert: true }) as paper.Layer;
    expect(seamChange(piece, original, null)!.change).toBeCloseTo(0, 3);
    // The same piece with its side an inch longer.
    for (const s of outlineOf(piece)!.segments) if (s.point.y === 1500) s.point.y += 96;
    expect(seamChange(piece, original, null)!.change).toBeCloseTo(0, 3);
    expect(seamChange(piece, original, P(2460, 1200))!.change).toBeCloseTo(96, 3);
  });

  it("doesn't count what a dart in the armhole takes up, as it's sewn closed", () => {
    const original = bodice();
    const piece = original.clone({ insert: true }) as paper.Layer;
    const on = outlineOf(piece)!;
    const at = on.getNearestLocation(P(2330, 500)).offset;
    const tip = on.getPointAt(at).add(P(-250, 60));
    new scope.Path({ segments: [on.getPointAt(at - 24), tip, on.getPointAt(at + 24)], strokeColor: "black", parent: piece });
    expect(seamChange(piece, original, null)!.change).toBeCloseTo(-48, 0);
  });

  it("finds no change in an armhole a dart has been moved into", () => {
    const piece = bodice();
    new scope.Path({ segments: [P(2450, 870), P(2200, 900), P(2450, 930)], strokeColor: "black", parent: piece });
    pick("Front");
    AlterEngine.startAlteration("dart", "move");
    AlterEngine.setMovePart(1);
    const armhole = outlineOf(layer("Front"))!.getNearestLocation(P(2330, 500)).point;
    def().moveHandle!("apex", P(2180, 850));
    def().moveHandle!("source", P(2420, 900));
    def().moveHandle!("target", armhole);
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    const front = scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
    expect(seamChange(front, layer(AlterEngine.originalOf(front)!), null)!.change).toBeCloseTo(0, 0);
  });

  it("counts a bend left in the armhole as part of it", () => {
    const original = bodice();
    const piece = original.clone({ insert: true }) as paper.Layer;
    const on = outlineOf(piece)!;
    const before = on.length;
    // A nick out of the armhole, as a bust adjustment's hinge leaves: two sharp bends more.
    const curve = on.getLocationAt(on.getNearestLocation(P(2330, 500)).offset);
    const at = on.divideAt(curve).index;
    on.insert(at + 1, curve.point.add(curve.normal.multiply(8)));
    const found = seamChange(piece, original, null)!;
    expect(found.change).toBeCloseTo(on.length - before, 1);
    expect(found.middle.getDistance(P(2330, 450))).toBeLessThan(150);
  });

  it("compares a bodice after a bust adjustment and a dart in its armhole", () => {
    const at = (x: number, y: number) => P(60 + x * 96, 60 + y * 96);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const piece = new scope.Layer({ name: "Bodice" });
    const outline = new scope.Path({ closed: true, strokeColor: "black", parent: piece });
    outline.add(at(0, 3.5), at(2.1, 2.5), at(5.35, 0.9));
    outline.add(new scope.Segment(at(7.3, 3.8), P(0, 0), P(0, 288)));
    outline.add(new scope.Segment(at(10, 8.5), P(-192, 0), P(0, 0)));
    outline.add(at(10, 17.5), at(4.3, 17.5), at(3.75, 11.5), at(3.2, 17.5), at(0, 17.5));
    pick("Bodice");
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("waist_dart");
    AlterEngine.initBustTemplate(new scope.Rectangle(60, 60, 960, (17.5 * 96) / 0.85));
    AlterEngine.applyBustAdjust(0.75, "in", "add");
    AlterEngine.commitAlteration();
    const altered = () => scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
    const change = () => seamChange(altered(), layer(AlterEngine.originalOf(altered())!), null)!.change;
    const before = change();
    // The armhole's trued where the bust adjustment opened it, which takes out a little of the seam allowance's edge.
    expect(Math.abs(before)).toBeLessThan(5);
    pick(altered().name);
    AlterEngine.startAlteration("dart");
    // Not the waist dart that's there.
    AlterEngine.setDartOnPattern(false);
    def().moveHandle!("seam", outlineOf(altered())!.getNearestPoint(at(7.45, 5.2)));
    alter.spreadAmount = 0.5;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    expect(change() - before).toBeCloseTo(-48, 0);
  });

  it("says so when the piece is only part of what it was", () => {
    const original = bodice();
    const piece = new scope.Layer({ name: "Part" });
    new scope.Path({ segments: [P(2000, 100), P(2150, 120), P(2150, 700), P(2000, 700)], closed: true, strokeColor: "black", parent: piece });
    expect(seamChange(piece, original, null)).toBeNull();
  });
});
