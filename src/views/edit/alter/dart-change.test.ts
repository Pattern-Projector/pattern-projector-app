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

/** The tool a step opens in: the one that does what it did, or for one that did both, both. */
const opensIn = (s: AddDartSettings | MoveDartSettings) => (s.kind !== "move" || s.part === 0 ? "change" : s.setsOwnPoint ? "changeAndMove" : "move");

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
    expect(AlterEngine.dartKind()).toBe(opensIn(settings));
    expect(result()).toMatchSnapshot();
  });

  it.each(cases)("comes out the same again from what it saves: $name", ({ how, isV, settings }) => {
    draw(how, isV);
    open(settings);
    const was = result();
    const saved = JSON.parse(JSON.stringify(def().current())) as ChangeDartSettings;
    expect(saved.kind).toBe("change");
    open(saved);
    expect(AlterEngine.dartKind()).toBe(opensIn(settings));
    expect(result()).toEqual(was);
    expect(def().current()).toEqual(saved);
  });

  it("leaves a new dart and a wedge to the tools that make them", () => {
    draw("closed", false);
    open(add({ seamAt: xy([100, 400]), point: xy([300, 400]), marked: null }));
    expect(AlterEngine.dartKind()).toBe("add");
    open(move({ source: xy([200, 120]), marked: null, wedge: 0.5 }));
    expect(AlterEngine.dartKind()).toBe("wedge");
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

  it.each([
    { tool: "change", set: () => (alter.spreadAmount = 0.25), others: () => AlterEngine.setMovePart(0) },
    { tool: "move", set: () => AlterEngine.setMovePart(0.5), others: () => AlterEngine.setMoveSetBack(0.5) },
  ])("is applied as a step, and opens again in the tool that made it ($tool)", ({ tool, set, others }) => {
    draw("closed", false);
    AlterEngine.startAlteration("dart", tool);
    set();
    others();
    AlterEngine.refreshAlteration();
    const was = result();
    expect(was.ready).toBe(true);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
    AlterEngine.changeStep(piece, 0);
    expect(AlterEngine.dartKind()).toBe(tool);
    expect(result()).toEqual(was);
  });

  it("finds a dart the app drew, even one too short and wide to be taken for a dart on a pattern", () => {
    draw("closed", false);
    open(move({ apex: xy(SIDE_TIP), target: xy([200, 800]), setBack: 2.5 }));
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
    const [line] = piece.getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[];
    expect(line.firstSegment.point.getDistance(line.lastSegment.point)).toBeGreaterThan(line.segments[1].point.getDistance(line.firstSegment.point));
    piece.activate();
    Engine.settings.activeLayerName = piece.name;
    AlterEngine.startAlteration("dart", "change");
    expect(def().template!.area()).toBeNull();
    expect(def().handles!().some((h) => h.key === "apex" && h.point.getDistance(line.segments[1].point) < 0.5)).toBe(true);
  });

  it("starts Move a dart on the dart that was just added, not one the pattern came with", () => {
    draw("closed", false);
    open(add({ seamAt: xy([375, 220]), point: xy([280, 400]), marked: null }));
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
    piece.activate();
    Engine.settings.activeLayerName = piece.name;
    AlterEngine.startAlteration("dart", "move");
    expect(def().handles!().find((h) => h.key === "apex")!.point.getDistance(new paper.Point(280, 400))).toBeLessThan(0.5);
  });

  it("only changes the dart in Change a dart, and only moves it in Move a dart", () => {
    draw("closed", false);
    const keys = () => def().handles!().map((h) => h.key);
    AlterEngine.startAlteration("dart", "change");
    expect(keys()).toContain("newPoint");
    expect(keys()).not.toContain("target");
    AlterEngine.startAlteration("dart", "move");
    expect(keys()).toContain("target");
    expect(keys()).not.toContain("newPoint");
    // With none of it moved there's no new dart for the distance from the apex, or for the way it's pressed.
    AlterEngine.setMoveSetBack(0.5);
    AlterEngine.pressDartOtherWay();
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(AlterEngine.moveSetBack()).toBe(0.5);
    AlterEngine.setMovePart(0.5);
    expect(keys()).toContain("newPoint");
    expect(AlterEngine.dartPress()).toBe(1);
    // What's left where it was keeps its point.
    const left = (working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[]).map((p) => p.segments[1].point);
    expect(left.some((p) => p.getDistance(new paper.Point(SIDE_TIP)) < 0.5)).toBe(true);
  });

  describe("contour", () => {
    const legs = () => working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[];
    const line = () => (working().getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[])[0];
    const tip = new paper.Point(SIDE_TIP);
    /** How wide the dart drawn with `path` is halfway down. */
    const width = (path: paper.Path, [a, b]: paper.Point[] = [path.firstSegment.point, path.lastSegment.point], t = tip) => {
      const mid = a.add(b).divide(2).add(t).divide(2);
      const square = a.add(b).divide(2).subtract(t).normalize(200).rotate(90, new paper.Point(0, 0));
      const hits = path.getIntersections(new scope.Path.Line({ from: mid.subtract(square), to: mid.add(square), insert: false })).map((h) => h.point);
      const [one, other] = [1, -1].map((side) => hits.filter((h) => h.subtract(mid).dot(square) * side > 0).sort((p, q) => p.getDistance(mid) - q.getDistance(mid))[0]);
      return one.getDistance(other);
    };
    /** Within a pixel: the dart slants a little, so square across it isn't quite where the curve's measured. */
    const expectNear = (is: number, want: number) => expect(Math.abs(is - want)).toBeLessThan(1);
    const start = () => AlterEngine.startAlteration("dart", "change");
    /** Applies the step, and starts Change a dart on what it made. */
    const again = (preset = "change", mode = "dart") => {
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.filter((l) => l.name.endsWith("(Altered)")).at(-1)!;
      piece.activate();
      Engine.settings.activeLayerName = piece.name;
      AlterEngine.startAlteration(mode as "dart", preset);
      return piece;
    };
    const notes = () => (scope.project.getItems({ match: (i: paper.Item) => i.className === "PointText" }) as paper.PointText[]).map((n) => n.content).join(" ");
    const smooth = (path: paper.Path) => path.curves.every((c) => [0.2, 0.4, 0.6, 0.8].every((k) => Math.abs(c.getTangentAtTime(k).getDirectedAngle(c.getTangentAtTime(k - 0.1))) < 10));

    it.each(["closed", "one open line", "separate lines"] as const)("curves both legs the same, as much wider or narrower halfway down as it's set to, with their ends where they were (%s)", (how) => {
      draw(how, false);
      start();
      for (const by of [0.25, -0.125]) {
        AlterEngine.setDartContour(by);
        expect(AlterEngine.isAlterationReady()).toBe(true);
        const [dart, ...others] = legs();
        expect(others).toHaveLength(0);
        expectNear(width(dart), 40 + by * 96);
        expect(dart.segments[1].point.getDistance(tip)).toBeLessThan(0.01);
        expect([dart.firstSegment.point.y, dart.lastSegment.point.y].map(Math.round).sort()).toEqual([450, 530]);
        expect(smooth(dart)).toBe(true);
        for (const end of [dart.firstSegment, dart.lastSegment]) expect(line().getNearestPoint(end.point).getDistance(end.point)).toBeLessThan(0.01);
      }
      AlterEngine.setDartContour(0);
      expect(AlterEngine.isAlterationReady()).toBe(false);
    });

    it("keeps legs of the same length the same length", () => {
      draw("closed", false);
      start();
      // Made straight across the seam's square: both 120 along the middle.
      def().moveHandle!("tip", new paper.Point(330, 490));
      def().dropHandle!();
      AlterEngine.setDartContour(0.25);
      const [first, second] = legs()[0].curves;
      expect(first.length).toBeCloseTo(second.length, 3);
    });

    it("stops before the legs touch, and says so", () => {
      draw("closed", false);
      start();
      AlterEngine.setDartContour(-0.5);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expectNear(width(legs()[0]), 40 - 0.2 * 80);
      expect(legs()[0].curves[0].getIntersections(legs()[0].curves[1]).filter((h) => h.point.getDistance(legs()[0].segments[1].point) > 0.5)).toHaveLength(0);
      expect(notes()).toContain("as much as this dart can curve");
      AlterEngine.setDartContour(3);
      expect(notes()).toContain("as much as this dart can curve");
      expect(line().getCrossings(null as unknown as paper.PathItem)).toHaveLength(0);
    });

    it("curves the cutting line where the dart's a V in it", () => {
      draw("closed", true);
      start();
      AlterEngine.setDartContour(0.25);
      expect(legs()).toHaveLength(0);
      const ends = SIDE_LEGS.map((p) => new paper.Point(p));
      expectNear(width(line(), ends), 40 + 24);
      alter.spreadAmount = 0.25;
      AlterEngine.refreshAlteration();
      expectNear(width(line(), [new paper.Point(450, 438), new paper.Point(450, 542)]), 52 + 24);
    });

    it("is the new dart's once some of it moves, and the other keeps its share of the curve it had", () => {
      draw("closed", false);
      start();
      AlterEngine.setDartContour(0.25);
      again();
      def().moveHandle!("apex", new paper.Point(280, 480));
      AlterEngine.setMovePart(0.5);
      const found = () => ["side", "waist"].map((which) => legs().find((l) => l.firstSegment.point.y > 700 === (which === "waist"))!);
      const bow = (path: paper.Path) => width(path, undefined, path.segments[1].point) - path.firstSegment.point.getDistance(path.lastSegment.point) / 2;
      expect(bow(found()[0])).toBeCloseTo(12, 0);
      expect(bow(found()[1])).toBeCloseTo(12, 0);
      AlterEngine.setDartContour(-0.0625);
      expect(bow(found()[0])).toBeCloseTo(12, 0);
      expect(bow(found()[1])).toBeCloseTo(-6, 0);
    });

    it("is still a dart to the next step however much it curves: it says its shape, keeps it when it's deeper, and can be straight again", () => {
      draw("closed", false);
      start();
      AlterEngine.setDartContour(0.3);
      again();
      expect(def().handles!().map((h) => h.key)).toContain("apex");
      expect(AlterEngine.dartContour()).toBeCloseTo(0.3, 1);
      expect(AlterEngine.showsDartContour()).toBe(false);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      alter.spreadAmount = 0.125;
      AlterEngine.refreshAlteration();
      expect(legs()).toHaveLength(1);
      expectNear(width(legs()[0]), 46 + 28.8);
      alter.spreadAmount = 0;
      AlterEngine.setDartContour(0);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(legs()).toHaveLength(1);
      expect(legs()[0].hasHandles()).toBe(false);
    });

    it("keeps the way a curved dart's pressed", () => {
      draw("closed", false);
      start();
      AlterEngine.setDartContour(0.25);
      AlterEngine.pressDartOtherWay();
      expect(AlterEngine.dartPress()).toBe(1);
      again();
      expect(AlterEngine.dartPress()).toBe(1);
      AlterEngine.pressDartOtherWay();
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("folds flat: the cap's edge lies along the seam past the leg it's pressed toward", () => {
      draw("closed", false);
      start();
      def().moveHandle!("tip", new paper.Point(330, 490));
      def().dropHandle!();
      for (const by of [0.25, -0.125]) {
        AlterEngine.setDartContour(by);
        const dart = legs()[0];
        const upper = dart.curves.find((c) => [c.point1, c.point2].some((p) => Math.abs(p.y - 450) < 1))!;
        const leg = [upper.point1, upper.point2].find((p) => Math.abs(p.y - 450) < 1)!;
        const way = upper.getTangentAtTime(leg === upper.point1 ? 0 : 1);
        const cap = line().segments.map((s) => s.point).find((p) => p.y > 455 && p.y < 525)!;
        // Turned over the leg, the cap's on the side seam, which runs straight up from there.
        const off = cap.subtract(leg);
        expect(way.multiply(2 * off.dot(way)).subtract(off).x).toBeCloseTo(0, 1);
      }
    });

    it("keeps the curve of legs the pattern came with, but not in steps from before there was contour", () => {
      const curved = () => {
        draw("closed", false);
        for (const leg of scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed }) as paper.Path[]) {
          const out = leg.firstSegment.point.y < 490 ? -3.6 : 3.6;
          leg.firstSegment.handleOut = new paper.Point(-40, (leg.lastSegment.point.y - leg.firstSegment.point.y) / 3 + out);
          leg.lastSegment.handleIn = new paper.Point(40, (leg.firstSegment.point.y - leg.lastSegment.point.y) / 3 + out);
        }
      };
      curved();
      start();
      expect(AlterEngine.dartContour()).toBeGreaterThan(0.05);
      alter.spreadAmount = 0.25;
      AlterEngine.refreshAlteration();
      expect(legs()[0].hasHandles()).toBe(true);
      AlterEngine.cancelAlteration();
      scope.project.clear();
      curved();
      open(add());
      expect(legs()[0].hasHandles()).toBe(false);
    });

    it("opens again as it was saved, and replays the same after a step before it", () => {
      draw("closed", false);
      start();
      AlterEngine.setDartContour(0.25);
      alter.spreadAmount = 0.125;
      AlterEngine.refreshAlteration();
      const was = result();
      AlterEngine.commitAlteration();
      const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
      AlterEngine.changeStep(piece, 0);
      expect(AlterEngine.dartContour()).toBe(0.25);
      expect(result()).toEqual(was);
    });

    it("moves with its curve, leaving none of its old legs", () => {
      draw("closed", false);
      start();
      AlterEngine.setDartContour(0.4);
      again();
      def().moveHandle!("apex", new paper.Point(280, 480));
      AlterEngine.setMovePart(1);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(legs()).toHaveLength(1);
      expect(legs()[0].firstSegment.point.y).toBeGreaterThan(700);
      expect(legs()[0].hasHandles()).toBe(true);
    });

    describe("the Curve mark", () => {
      const at = (key: string) => def().handles!().find((h) => h.key === key)?.point;
      const mark = () => at("curve")!;
      /** Drags it this far down its leg toward the seam, and this far out from the dart. */
      const drag = (down: number, out: number, drop = true) => {
        const [tipAt, leg] = [new paper.Point(SIDE_TIP), new paper.Point(SIDE_LEGS.map((l) => new paper.Point(l)).sort((a, b) => a.getDistance(mark()) - b.getDistance(mark()))[0])];
        const along = leg.subtract(tipAt).normalize();
        const middle = new paper.Point(450, 490).subtract(tipAt);
        const square = middle.rotate(90, new paper.Point(0, 0)).normalize();
        const way = square.multiply(Math.sign(square.dot(leg.subtract(tipAt)) || 1));
        const from = mark();
        def().moveHandle!("curve", from);
        def().moveHandle!("curve", from.add(along.multiply(down)).add(way.multiply(out)));
        if (drop) def().dropHandle!();
      };
      /** How far each leg is off straight, at 20 places from the seam to the point. */
      const offs = (dart: paper.Path) =>
        dart.curves.map((c) => {
          const straight = new scope.Path.Line({ from: c.point1, to: c.point2, insert: false });
          return Array.from({ length: 19 }, (_, k) => c.getPointAtTime((k + 1) / 20)).map((p) => straight.getNearestPoint(p).getDistance(p));
        });

      beforeEach(() => {
        draw("closed", false);
        start();
      });

      it("is there while contour's on, clear of the other marks, and changes nothing when it's only taken hold of", () => {
        expect(at("curve")).toBeUndefined();
        AlterEngine.showDartContour(true);
        for (const { key, point } of def().handles!()) if (key !== "curve") expect(point.getDistance(mark())).toBeGreaterThanOrEqual(31.9);
        drag(0, 0);
        expect(AlterEngine.isAlterationReady()).toBe(false);
        AlterEngine.showDartContour(false);
        expect(at("curve")).toBeUndefined();
      });

      it("makes it fitted dragged out and looser dragged in, on both legs, and the amount follows", () => {
        AlterEngine.showDartContour(true);
        drag(0, 12);
        expect(AlterEngine.dartContour()).toBeCloseTo(0.25, 2);
        expectNear(width(legs()[0]), 40 + 24);
        drag(0, -15);
        expect(AlterEngine.dartContour()).toBeCloseTo(-0.0625, 2);
        const [one, other] = offs(legs()[0]);
        expect(Math.max(...one)).toBeCloseTo(Math.max(...other), 0);
      });

      it("moves where the dart's fullest along the leg, nearer the seam or the point, with the other leg the same", () => {
        AlterEngine.showDartContour(true);
        drag(0, 12);
        const fullest = () => offs(legs()[0]).map((off, which) => {
          const k = (off.indexOf(Math.max(...off)) + 1) / 20;
          return which === 0 ? 1 - k : k;
        });
        // The second leg runs from the point; the first runs to it.
        const [a, b] = [fullest()[0], fullest()[1]];
        expect([a, b].every((s) => Math.abs(s - 0.5) < 0.051)).toBe(true);
        for (const [down, want] of [[60, 0.65], [-120, 0.35]]) {
          drag(down, 0);
          for (const s of fullest()) expect(Math.abs(s - want)).toBeLessThan(0.051);
          expect(smooth(legs()[0])).toBe(true);
          expect(line().getCrossings(null as unknown as paper.PathItem)).toHaveLength(0);
        }
      });

      it("stops where the dart has no more room, without the legs crossing", () => {
        AlterEngine.showDartContour(true);
        for (const down of [0, 60, -120]) {
          drag(down, -200);
          const [one, other] = legs()[0].curves;
          expect(one.getIntersections(other).filter((h) => h.point.getDistance(tip) > 0.5)).toHaveLength(0);
          expect(notes()).not.toContain("as much as this dart can curve");
          drag(0, 400);
          expect(line().getCrossings(null as unknown as paper.PathItem)).toHaveLength(0);
        }
      });

      it("is saved, and found again as it is by the next step", () => {
        AlterEngine.showDartContour(true);
        drag(60, 12);
        const was = result();
        const saved = def().current() as ChangeDartSettings;
        expect(saved.contourAt).toBeCloseTo(0.67, 2);
        AlterEngine.commitAlteration();
        const piece = scope.project.layers.find((l) => l.name.endsWith("(Altered)"))!;
        AlterEngine.changeStep(piece, 0);
        expect(at("curve")).toBeDefined();
        expect(result()).toEqual(was);
        again();
        // Deeper by the next step, it's fullest in the same place.
        alter.spreadAmount = 0.125;
        AlterEngine.refreshAlteration();
        const [off] = offs(legs()[0]);
        const k = (off.indexOf(Math.max(...off)) + 1) / 20;
        expect(Math.abs(1 - k - 0.67)).toBeLessThan(0.06);
      });

      it("is on the new dart once some of it moves", () => {
        def().moveHandle!("apex", new paper.Point(280, 480));
        AlterEngine.setMovePart(1);
        AlterEngine.showDartContour(true);
        const [opened] = legs();
        expect(opened.getNearestPoint(mark()).getDistance(mark())).toBeLessThan(70);
        expect(mark().y).toBeGreaterThan(500);
        const from = mark();
        const out = from.subtract(opened.segments[0].point.add(opened.segments[2].point).add(opened.segments[1].point.multiply(2)).divide(4)).normalize(12);
        def().moveHandle!("curve", from);
        def().moveHandle!("curve", from.add(out));
        def().dropHandle!();
        expect(AlterEngine.dartContour()).toBeGreaterThan(0.1);
        expect(legs()[0].hasHandles()).toBe(true);
      });
    });
  });

  describe.each([false, true])("asked for too much, where the dart's a V: %s", (isV) => {
    const said = () => alter.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content).join(" ");
    const outline = () => (working().getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && (i as paper.Path).closed }) as paper.Path[])[0];
    beforeEach(() => {
      draw("closed", isV);
      AlterEngine.startAlteration("dart", "change");
    });

    it("stops New point short of the far edge, and says so", () => {
      const mark = () => def().handles!().find((h) => h.key === "newPoint")!.point;
      def().moveHandle!("newPoint", mark());
      def().moveHandle!("newPoint", mark().add(new scope.Point(-3000, -500)));
      def().dropHandle!();
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(said()).toContain("as long as the dart can go");
      const { apex } = def().current() as ChangeDartSettings;
      expect(apex.x).toBeGreaterThan(110);
      expect(apex.x).toBeLessThan(140);
      expect(outline().bounds.left).toBeCloseTo(100, 1);
    });

    it("is made only as deep as there's room for, keeping the piece's corners", () => {
      const area = Math.abs(outline().area);
      alter.spreadAmount = 30;
      AlterEngine.refreshAlteration();
      expect(AlterEngine.isAlterationReady()).toBe(true);
      expect(said()).toContain("as deep as the dart can go");
      expect(Math.abs(outline().area) / area).toBeGreaterThan(0.85);
      expect(outline().bounds.right).toBeLessThan(650);
      for (const at of [[450, 300], [450, 800]]) expect(outline().segments.some((s) => s.point.getDistance(new scope.Point(at)) < 1)).toBe(true);
      expect((def().current() as ChangeDartSettings).depth).toBeLessThan(3);
    });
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
