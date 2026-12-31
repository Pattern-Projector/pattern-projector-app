import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import type { AddDartSettings, ChangeDartSettings, DartSettings, MoveDartSettings } from "./types";

/** How a piece's cutting line can be drawn: closed, or as open lines that go round, as from a PDF. */
type Drawn = "closed" | "one open line" | "separate lines";
type At = [x: number, y: number];

const xy = ([x, y]: At) => ({ x, y });

/** A front bodice 96 to the inch, with a side dart 0.83" deep. */
const BODICE: At[] = [[100, 100], [300, 140], [450, 300], [450, 800], [100, 800]];
const SIDE_LEGS: [At, At] = [[450, 450], [450, 530]];
const SIDE_TIP: At = [330, 470];
/** The same with the dart cut into the side seam as a V. */
const BODICE_V: At[] = [[100, 100], [300, 140], [450, 300], SIDE_LEGS[0], SIDE_TIP, SIDE_LEGS[1], [450, 800], [100, 800]];

const add = (more: Partial<AddDartSettings> = {}): AddDartSettings => ({
  seamAt: xy([450, 490]), point: xy(SIDE_TIP), amount: 0.25, unit: "in", direction: "add", press: 0,
  marked: { legs: [xy(SIDE_LEGS[0]), xy(SIDE_LEGS[1])], found: true }, ...more,
});
const move = (more: Partial<MoveDartSettings> = {}): MoveDartSettings => ({
  kind: "move", source: xy([450, 490]), apex: xy([280, 460]), target: xy([280, 800]), wedge: 0, unit: "in", setBack: 0.5, press: 0,
  marked: { tip: xy(SIDE_TIP), legs: [xy(SIDE_LEGS[0]), xy(SIDE_LEGS[1])], found: true }, ...more,
});

/** Steps as the deepen and move tools save them, on a dart that's on the pattern. */
const SAVED: Record<string, AddDartSettings | MoveDartSettings> = {
  "deeper": add(),
  "deeper, pressed the other way": add({ press: 1 }),
  "shallower": add({ direction: "remove" }),
  "closed, asked for more than it has": add({ direction: "remove", amount: 2 }),
  "deeper, in cm": add({ amount: 1, unit: "cm" }),
  "deeper, keeping the seam's length": add({ keepLength: true }),
  "deeper, lengthened at the top": add({ keepLength: true, lengthenEnd: 0 }),
  "deeper, lengthened at the bottom": add({ keepLength: true, lengthenEnd: 1 }),
  "deeper, from before darts could be marked": add({ marked: undefined }),
  "deeper, marked by hand": add({ marked: { legs: [xy(SIDE_LEGS[0]), xy(SIDE_LEGS[1])], found: false } }),
  "moved": move(),
  "moved, pressed the other way": move({ press: 1 }),
  "moved, the other part turned": move({ swapSide: true }),
  "moved, from before darts could be marked": move({ marked: undefined }),
  "moved, marked by hand": move({ marked: { tip: xy(SIDE_TIP), legs: [xy(SIDE_LEGS[0]), xy(SIDE_LEGS[1])], found: false } }),
  "half moved": move({ part: 0.5 }),
  "half moved, both points set": move({ part: 0.5, setsOwnPoint: true }),
  "made shorter": move({ part: 0, setsOwnPoint: true, setBack: 1 }),
  "made longer": move({ part: 0, setsOwnPoint: true, setBack: 0.25 }),
};

describe("Changing a dart on the pattern", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const def = () => AlterEngine.openDefinition()!;
  const working = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowance("0");
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  /** The bodice with its side dart drawn as two lines, or as a V in its cutting line. */
  function draw(how: Drawn, isV: boolean) {
    const layer = new scope.Layer({ name: "Front" });
    layer.activate();
    Engine.settings.activeLayerName = "Front";
    const points = isV ? BODICE_V : BODICE;
    const style = { strokeColor: "black", parent: layer };
    if (how === "closed") new scope.Path({ segments: points, closed: true, ...style });
    else if (how === "one open line") new scope.Path({ segments: [...points, points[0]], ...style });
    else points.forEach((p, i) => new scope.Path({ segments: [p, points[(i + 1) % points.length]], ...style }));
    if (!isV) for (const leg of SIDE_LEGS) new scope.Path({ segments: [leg, SIDE_TIP], ...style });
  }

  /** The lines on the working copy, to 1/1000 of an inch or so, and whether Apply is on. */
  const result = () => ({
    ready: AlterEngine.isAlterationReady(),
    lines: (working().getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[]).map(
      (p) => `${p.data?.isDartLegs ? "legs " : ""}${p.closed ? "closed " : ""}${p.segments.map((s) => [s.point, s.handleIn, s.handleOut].map((q, i) => (i > 0 && q.isZero() ? "" : `${(q.x + 0).toFixed(1)},${(q.y + 0).toFixed(1)}`)).join("|").replace(/\|+$/, "")).join(" ")}`.replace(/-0\.0(?!\d)/g, "0.0"),
    ),
  });

  function open(settings: DartSettings) {
    AlterEngine.startAlteration("dart");
    def().start(settings);
  }

  const cases = (["closed", "one open line", "separate lines"] as const).flatMap((how) => [false, true].flatMap((isV) => Object.entries(SAVED).map(([name, settings]) => ({ name: `${name}, ${isV ? "a V" : "two lines"}, ${how}`, how, isV, settings }))));

  it.each(cases)("a step saved by the old tools comes out as it did: $name", ({ how, isV, settings }) => {
    draw(how, isV);
    open(settings);
    expect(AlterEngine.dartKind()).toBe("change");
    expect(result()).toMatchSnapshot();
  });

  it.each(cases)("comes out the same again from what it saves: $name", ({ how, isV, settings }) => {
    draw(how, isV);
    open(settings);
    const was = result();
    const saved = JSON.parse(JSON.stringify(def().current())) as ChangeDartSettings;
    expect(saved.kind).toBe("change");
    open(saved);
    expect(AlterEngine.dartKind()).toBe("change");
    expect(result()).toEqual(was);
    expect(def().current()).toEqual(saved);
  });

  it("leaves a new dart and a wedge to the tools that make them", () => {
    draw("closed", false);
    open(add({ seamAt: xy([100, 400]), point: xy([300, 400]), marked: null }));
    expect(AlterEngine.dartKind()).toBe("add");
    open(move({ source: xy([200, 120]), marked: null, wedge: 0.5 }));
    expect(AlterEngine.dartKind()).toBe("move");
    expect(AlterEngine.isAlterationReady()).toBe(true);
    // Nor when no dart's found where one saved before there were marks says it was.
    open(add({ seamAt: xy([100, 400]), point: xy([300, 400]), marked: undefined }));
    expect(AlterEngine.dartKind()).toBe("add");
  });

  describe("several changes at once", () => {
    const change = (more: Partial<ChangeDartSettings>): ChangeDartSettings => ({
      kind: "change", marked: { tip: xy(SIDE_TIP), legs: [xy(SIDE_LEGS[0]), xy(SIDE_LEGS[1])], found: true },
      depth: 0, direction: "add", apex: xy([280, 480]), target: xy([280, 800]), part: 0, setBack: 0.5, press: 0, unit: "in", ...more,
    });
    const made = (more: Partial<ChangeDartSettings>) => open(change(more));
    const P = (p: At) => new paper.Point(p);
    const apex = P([280, 480]);
    const legs = () => (working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[]).map((p) => p.segments.map((s) => s.point));
    /** The new dart, along the waist, and what's left of the one in the side. */
    const waist = () => legs().find((d) => d[0].y > 700)!;
    const side = () => legs().find((d) => d[0].y < 700)!;
    const mouth = (d: paper.Point[]) => d[0].getDistance(d[2]);
    const angle = (d: paper.Point[]) => d[0].subtract(apex).getAngle(d[2].subtract(apex));
    const outline = () => (working().getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[])[0];

    /** Where the cutting line crosses itself. */
    const crossings = () => outline().getCrossings(null as unknown as paper.PathItem);

    it.each(["closed", "one open line", "separate lines"] as const)("makes the dart deeper and longer together: the legs the depth apart, the point the distance from the apex (%s)", (how) => {
      draw(how, false);
      made({ depth: 0.25, setsOwnPoint: true });
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(legs()).toHaveLength(1);
      expect(mouth(side())).toBeCloseTo(80 + 24, 4);
      expect(side()[1].getDistance(apex)).toBeCloseTo(48, 4);
      // The old legs are gone, and the cutting line meets the new ones.
      for (const leg of [side()[0], side()[2]]) expect(outline().getNearestPoint(leg).getDistance(leg)).toBeLessThan(0.01);
      expect(working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isDartLegs && !i.data?.isHelper })).toHaveLength(0);
    });

    it.each(["add", "remove"] as const)("moves half of the dart as it is once it's changed, not as it was (%s)", (direction) => {
      draw("closed", false);
      made({ depth: 0.25, direction });
      const whole = angle(side());
      made({ depth: 0.25, direction, part: 0.5 });
      expect(legs()).toHaveLength(2);
      expect(angle(waist())).toBeCloseTo(whole / 2, 4);
      expect(angle(side())).toBeCloseTo(whole / 2, 4);
      expect(waist()[1].getDistance(apex)).toBeCloseTo(48, 4);
    });

    it("moves all of a dart that was made deeper, leaving none where it was", () => {
      draw("closed", false);
      made({ depth: 0.25 });
      const whole = angle(side());
      made({ depth: 0.25, part: 1 });
      expect(legs()).toHaveLength(1);
      expect(angle(waist())).toBeCloseTo(whole, 4);
      expect(crossings()).toHaveLength(0);
    });

    it("does the same to a V, which stays one", () => {
      draw("closed", true);
      made({ depth: 0.25, part: 0.5, setsOwnPoint: true });
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(legs()).toHaveLength(1);
      expect(outline().segments.filter((s) => Math.abs(s.point.getDistance(apex) - 48) < 0.01)).toHaveLength(1);
      expect(crossings()).toHaveLength(0);
    });

    it("keeps the seam's length by the depth only, however much moves", () => {
      draw("closed", false);
      // From the dart's lower leg to the end of the seam at the waist, which turns about the apex with the part below the dart.
      const below = () => {
        const line = outline();
        const [leg, end] = [side()[2].y > side()[0].y ? side()[2] : side()[0], line.segments.map((s) => s.point).sort((a, b) => b.x + b.y - a.x - a.y)[0]];
        return leg.getDistance(end);
      };
      made({ depth: 0.25, part: 0.5 });
      const without = below();
      for (const part of [0, 0.5]) {
        made({ depth: 0.25, part, keepLength: true });
        expect(below()).toBeCloseTo(without + 24, 1);
        // Its mark is on the end, wherever that's turned to.
        const end = def().handles!().find((h) => h.key === "end")!.point;
        expect(outline().segments.some((s) => s.point.getDistance(end) < 0.5)).toBe(true);
      }
    });

    it("closes the dart when it's made shallower than it is deep, and says there's none to move", () => {
      draw("closed", false);
      made({ depth: 2, direction: "remove", part: 0.5 });
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(legs()).toHaveLength(0);
      const notes = scope.project.getItems({ match: (i: paper.Item) => i.className === "PointText" }) as paper.PointText[];
      expect(notes.map((n) => n.content).join(" ")).toContain("none of it left to move");
    });

    it("keeps the dart pressed as it was drawn, until it's pressed the other way", () => {
      draw("closed", false);
      // Narrow enough to be found as a dart again.
      made({ depth: 0.125, direction: "remove", ownPress: 1 });
      const down = result();
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
      piece.activate();
      Engine.settings.activeLayerName = piece.name;
      AlterEngine.startAlteration("dart", "change");
      expect(AlterEngine.dartPress()).toBe(1);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      AlterEngine.pressDartOtherWay();
      expect(AlterEngine.dartPress()).toBe(0);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(result().lines).not.toEqual(down.lines);
      AlterEngine.pressDartOtherWay();
      expect(AlterEngine.isAlterationReady()).toBe(false);
    });
  });

  it("starts on the dart that's found and leaves the piece as it is, and asks for the marks where none is", () => {
    draw("separate lines", false);
    AlterEngine.startAlteration("dart", "change");
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(AlterEngine.movePart()).toBe(0);
    expect(result().lines).toHaveLength(BODICE.length + 2);
    AlterEngine.cancelAlteration();
    scope.project.clear();
    draw("closed", false);
    for (const line of scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed })) line.remove();
    AlterEngine.startAlteration("dart", "change");
    expect(AlterEngine.dartKind()).toBe("change");
    expect(def().handles!().map((h) => h.key).sort()).toEqual(["leg0", "leg1", "tip"]);
  });

  it("is applied as a step, and opens again to change", () => {
    draw("closed", false);
    AlterEngine.startAlteration("dart", "change");
    alter.spreadAmount = 0.25;
    AlterEngine.setMovePart(0.5);
    const was = result();
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
    AlterEngine.changeStep(piece, 0);
    expect(AlterEngine.dartKind()).toBe("change");
    expect(result()).toEqual(was);
  });

  describe("the New point mark", () => {
    const at = (key: string) => def().handles!().find((h) => h.key === key)?.point;
    const tip = new paper.Point(SIDE_TIP);
    const middle = new paper.Point(450, 490);
    /** Drags it by this far along the dart's middle, toward the seam or, less than nought, away from it. */
    const drag = (by: number, drop = true) => {
      def().moveHandle!("newPoint", at("newPoint")!);
      def().moveHandle!("newPoint", at("newPoint")!.add(middle.subtract(tip).normalize(by)));
      if (drop) def().dropHandle!();
    };
    const point = () => (working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[])[0]?.segments[1].point;

    beforeEach(() => {
      draw("closed", false);
      AlterEngine.startAlteration("dart", "change");
    });

    it("starts clear of the apex, along the dart, and changes nothing when it's only taken hold of", () => {
      expect(at("newPoint")!.getDistance(at("apex")!)).toBeGreaterThan(20);
      drag(0);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      expect(AlterEngine.moveSetBack()).toBe(0);
    });

    it("makes the dart shorter, with the apex where it was", () => {
      drag(48);
      expect(AlterEngine.moveSetBack()).toBeCloseTo(0.5, 6);
      expect(at("apex")!.getDistance(tip)).toBeLessThan(0.01);
      expect(point().getDistance(tip)).toBeCloseTo(48, 4);
      // Clear of the apex now, it's on the dart's point.
      expect(at("newPoint")!.getDistance(point())).toBeLessThan(0.01);
    });

    it("makes it longer where there's no apex to go to, taking the apex along, and puts that back when it's dragged back", () => {
      drag(-60, false);
      expect(point().getDistance(tip)).toBeCloseTo(60, 4);
      expect(point().getDistance(middle)).toBeGreaterThan(tip.getDistance(middle));
      expect(at("apex")!.getDistance(point())).toBeLessThan(0.01);
      expect(AlterEngine.moveSetBack()).toBe(0);
      def().moveHandle!("newPoint", at("newPoint")!.add(middle.subtract(tip).normalize(84)));
      def().dropHandle!();
      expect(at("apex")!.getDistance(tip)).toBeLessThan(0.01);
      expect(AlterEngine.moveSetBack()).toBeCloseTo(0.25, 6);
    });

    it("is on the new dart once some of it moves, and stops at the apex", () => {
      def().moveHandle!("apex", new paper.Point(280, 480));
      AlterEngine.setMovePart(1);
      const from = at("newPoint")!;
      const mouth = (working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[])[0].segments;
      expect(from.getDistance(mouth[1].point)).toBeLessThan(0.01);
      const down = mouth[0].point.add(mouth[2].point).divide(2);
      def().moveHandle!("newPoint", from.add(from.subtract(down).normalize(300)));
      def().dropHandle!();
      expect(AlterEngine.moveSetBack()).toBe(0);
      expect(at("apex")!.getDistance(new paper.Point(280, 480))).toBeLessThan(0.01);
    });

    it("goes when the dart's closed", () => {
      alter.spreadAmount = 2;
      alter.spreadDirection = "remove";
      AlterEngine.refreshAlteration();
      expect(at("newPoint")).toBeUndefined();
    });
  });
});
