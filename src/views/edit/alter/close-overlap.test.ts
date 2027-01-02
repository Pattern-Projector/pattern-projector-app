import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { outlineOf } from "./dart-geometry";
import { joinedOutline } from "./utils";
import { seamNear } from "./true-up";

const P = (x: number, y: number) => new paper.Point(x, y);

/** A piece made shorter by overlapping it: its seams stop at the overlap, and don't double back on themselves. */
describe("Taking out an overlap", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const working = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
  const outline = () => outlineOf(working())!;
  const points = () => outline().segments.map((s) => s.point);
  const has = (x: number, y: number) => points().some((p) => p.getDistance(P(x, y)) < 0.01);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 1100));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowance("0");
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  function piece(segments: [number, number][]) {
    const layer = new scope.Layer({ name: "Piece" });
    new scope.Path({ segments, closed: true, strokeColor: "#ff0000", parent: layer });
    Engine.settings.activeLayerName = "Piece";
    return layer;
  }
  /** A cut across at y = 500: what's above it moves. */
  function cut() {
    AlterEngine.startAlteration("slash_spread", "lengthen");
    AlterEngine.performSlash(P(-300, 500), P(900, 500), []);
  }
  const shorten = (inches: number) => AlterEngine.applySpread(inches, "in", "remove");
  const RECTANGLE: [number, number][] = [[0, 0], [600, 0], [600, 1000], [0, 1000]];
  /** A side with a point every 10, as in a PDF, in from `top` to `bottom` across from the middle (300). */
  const flared = (top: number, bottom: number): [number, number][] => {
    const half = (y: number) => top + ((bottom - top) * y) / 1000;
    const ys = Array.from({ length: 101 }, (_, i) => i * 10);
    return [...ys.map((y): [number, number] => [300 + half(y), y]), ...ys.reverse().map((y): [number, number] => [300 - half(y), y])];
  };
  /** The right side's points from top to bottom go steadily down. */
  const runsDown = () => {
    const path = outline();
    const [a, b] = [path.bounds.top, path.bounds.bottom].map((y) => path.getOffsetOf(path.getNearestPoint(P(2000, y))));
    // The shorter way round is down the side; the outline can start partway along it.
    const ahead = (b - a + path.length) % path.length;
    const run = ahead < path.length / 2 ? ahead : ahead - path.length;
    const ys = Array.from({ length: 300 }, (_, i) => path.getPointAt((a + (run * i) / 299 + path.length) % path.length).y);
    return ys.every((y, i) => i === 0 || y >= ys[i - 1] - 1e-6);
  };
  const crossesItself = () => outline().getIntersections(outline(), (c: paper.CurveLocation) => c.isCrossing()).length > 0;

  it("leaves a rectangle a shorter rectangle", () => {
    piece(RECTANGLE);
    cut();
    shorten(1);
    expect(outline().length).toBeCloseTo(2 * 600 + 2 * (1000 - 96), 3);
    expect(Math.abs(outline().area)).toBeCloseTo(600 * (1000 - 96), 1);
  });

  it("trues a slanted seam with many points, leaving it as it was away from the cut", () => {
    piece(flared(200, 400));
    cut();
    shorten(1);
    expect(runsDown()).toBe(true);
    expect(crossesItself()).toBe(false);
    // Its corners, and 4" from the cut, where they were or moved to.
    for (const [x, y] of [[500, 96], [520, 196], [680, 900], [700, 1000]]) expect(has(x, y)).toBe(true);
    // No step: it never turns more than a few degrees along the side.
    const side = points().filter((p) => p.x > 300);
    const turns = side.slice(2).map((p, i) => Math.abs(side[i + 1].subtract(side[i]).getDirectedAngle(p.subtract(side[i + 1]))));
    expect(Math.max(...turns)).toBeLessThan(6);
  });

  it("goes back and forth between amounts and spreading without anything being left behind", () => {
    piece(flared(200, 400));
    cut();
    shorten(1);
    const once = outline().pathData;
    shorten(2);
    AlterEngine.applySpread(1, "in", "add");
    const spread = outline().pathData;
    shorten(1);
    expect(outline().pathData).toBe(once);
    AlterEngine.applySpread(1, "in", "add");
    expect(outline().pathData).toBe(spread);
    AlterEngine.applySpread(0, "in", "add");
    expect(outline().bounds.height).toBeCloseTo(1000);
  });

  it("stops short of a corner near the cut", () => {
    // The side turns 90° out at y = 600.
    piece([[0, 0], [500, 0], [550, 600], [700, 600], [700, 1000], [0, 1000]]);
    cut();
    shorten(1);
    for (const [x, y] of [[500, 96], [550, 600], [700, 600]]) expect(has(x, y)).toBe(true);
    expect(crossesItself()).toBe(false);
  });

  it("takes in a notch drawn in the outline that's in the overlap", () => {
    piece([[0, 0], [600, 0], [600, 520], [580, 525], [600, 530], [600, 1000], [0, 1000]]);
    cut();
    shorten(1);
    expect(crossesItself()).toBe(false);
    expect(runsDown()).toBe(true);
  });

  it.each<[string, [number, number][]]>([
    ["below", [[0, 0], [1200, 0], [1200, 1000], [500, 1000], [500, 500.3], [0, 500.3]]],
    ["above", [[500, 0], [1200, 0], [1200, 1000], [0, 1000], [0, 499.7], [500, 499.7]]],
  ])("leaves nothing sticking out where a long edge runs beside the cut, just %s it", (_name, segments) => {
    piece(segments);
    AlterEngine.startAlteration("slash_spread", "lengthen");
    AlterEngine.performSlash(P(-300, 500), P(1500, 500), []);
    shorten(1);
    // It never turns straight back on itself.
    const pts = points().filter((p, i, all) => p.getDistance(all[(i + 1) % all.length]) > 0.01);
    const turns = pts.map((p, i) => Math.abs(p.subtract(pts.at(i - 1)!).getDirectedAngle(pts[(i + 1) % pts.length].subtract(p))));
    expect(Math.max(...turns)).toBeLessThan(170);
    expect(crossesItself()).toBe(false);
  });

  it("does the same to a line inside the piece", () => {
    const layer = piece(RECTANGLE);
    new scope.Path({ segments: [[300, 200], [300, 480], [300, 520], [300, 800]], strokeColor: "#00ff00", parent: layer });
    cut();
    shorten(1);
    const inside = working().getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isHelper })[0] as paper.Path;
    expect(inside.length).toBeCloseTo(600 - 96);
  });

  it("carries on along the next line where a seam is drawn in pieces", () => {
    // Each side is in two lines, meeting just below the cut, and one of them is drawn upwards.
    const layer = new scope.Layer({ name: "Piece" });
    for (const segments of [[[100, 505], [100, 0], [500, 0], [530, 505]], [[100, 505.5], [100, 1000], [600, 1000], [530, 505.5]]]) {
      new scope.Path({ segments, strokeColor: "#ff0000", parent: layer });
    }
    Engine.settings.activeLayerName = "Piece";
    cut();
    shorten(1);
    // Still in two lines, meeting where the overlap was.
    const lines = working().getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[];
    expect(lines.map((l) => l.closed)).toEqual([false, false]);
    expect(outline().bounds.height).toBeCloseTo(1000 - 96, 0);
    expect(runsDown()).toBe(true);
    expect(crossesItself()).toBe(false);
    AlterEngine.applySpread(1, "in", "add");
    expect(outline().bounds.height).toBeCloseTo(1000 + 96, 3);
  });

  it("a pivot overlaps at its far end only", () => {
    piece(flared(300, 300));
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.performSlash(P(-20, 500), P(620, 500), []);
    shorten(1);
    expect(runsDown()).toBe(true);
    // The hinged side keeps its length, and the other loses about an inch.
    const lost = 2 * 600 + 2 * 1000 - outline().length;
    expect(lost).toBeGreaterThan(80);
    expect(lost).toBeLessThan(100);
    expect(crossesItself()).toBe(false);
  });

  it("several cuts each lose their share", () => {
    piece(flared(200, 400));
    AlterEngine.startAlteration("slash_spread");
    alter.spreadType = "parallel";
    AlterEngine.performSlash(P(-300, 700), P(900, 700), []);
    AlterEngine.setSeveralCuts(true);
    alter.slashSeveral = { cuts: 3, apart: 200 };
    shorten(1.5);
    expect(outline().bounds.height).toBeCloseTo(1000 - 144, 3);
    expect(runsDown()).toBe(true);
    expect(crossesItself()).toBe(false);
  });
});

/** Lines that join up end to end are a piece's outline, whatever number of them there are. */
describe("An outline drawn as separate lines", () => {
  beforeEach(() => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 1100));
    Engine.setPaperScope(scope);
  });

  it.each<[string, [number, number][]]>([
    ["one line", [[0, 4]]],
    ["two", [[0, 2], [2, 4]]],
    ["three", [[0, 1], [1, 2], [2, 4]]],
    ["four", [[0, 1], [1, 2], [2, 3], [3, 4]]],
  ])("is found in %s", (_name, cuts) => {
    // A rectangle, each line from one of its corners to another.
    const corners = [P(0, 0), P(600, 0), P(600, 1000), P(0, 1000), P(0, 2)];
    const lines = cuts.map(([from, to]) => new paper.Path({ segments: corners.slice(from, to + 1), insert: false }));
    expect(Math.abs(joinedOutline(lines)!.outline.area)).toBeCloseTo(600 * 1000, -3);
  });

  it("isn't a line drawn twice or three times over", () => {
    const line = () => new paper.Path({ segments: [P(0, 0), P(0, 1000)], insert: false });
    expect(joinedOutline([line(), line()])).toBeNull();
    expect(joinedOutline([line(), line(), line(), line()])).toBeNull();
  });

  it.each([2, 4])("is found with every line drawn %s times, one on top of the other", (times) => {
    const sides = [[P(0, 0), P(600, 0), P(600, 1000)], [P(600, 1000), P(0, 1000), P(0, 0)]];
    const draw = (segments: paper.Point[]) => new paper.Path({ segments, insert: false });
    // All the lines, then all of them again: the last of the other side's copies, or of the first's own, can come next.
    const lines = Array.from({ length: times }, () => sides.map(draw)).flat();
    for (const order of [lines, [...lines].reverse(), [...lines, draw(sides[0])]]) {
      const { outline, ring } = joinedOutline(order)!;
      expect(Math.abs(outline.area)).toBeCloseTo(600 * 1000, -3);
      expect(ring).toHaveLength(2);
    }
  });

  it("is found when the longest line on the piece doesn't go round it", () => {
    const stray = new paper.Path({ segments: [P(-100, -100), P(900, -100), P(900, 1100)], insert: false });
    const sides = [[P(0, 0), P(600, 0), P(600, 1000)], [P(600, 1000), P(0, 1000), P(0, 0)]].map((segments) => new paper.Path({ segments, insert: false }));
    expect(Math.abs(joinedOutline([stray, ...sides])!.outline.area)).toBeCloseTo(600 * 1000, -3);
    // A sliver between two sizes that don't close isn't the piece.
    const sizes = [0, 30].map((by) => new paper.Path({ segments: [P(0, by), P(600 - by, by), P(600 - by, 1000)], insert: false }));
    expect(joinedOutline([stray, ...sizes])).toBeNull();
  });

  // Two sizes, one inside the other, each with a small gap at its top right corner, where the other size's line is nearer.
  const sizes = (looks: ((line: paper.Path) => void)[]) =>
    looks.flatMap((look, i) => {
      const [right, bottom] = [600 - i * 20, 1000 - i * 20];
      const top = new paper.Path({ segments: [P(0, 0), P(590 - i * 5, 0)], insert: false });
      const rest = new paper.Path({ segments: [P(right, i * 4), P(right, bottom), P(0, bottom), P(0, 2)], insert: false });
      [top, rest].forEach(look);
      return [top, rest];
    });
  const areaOf = (lines: paper.Path[]) => Math.abs(joinedOutline(lines)!.outline.area);

  it("keeps to one size's lines, by their pattern layer or by what they're drawn like", () => {
    const layers = ["a", "b"].map((layer) => (line: paper.Path) => void (line.data = { layer }));
    expect(areaOf(sizes(layers))).toBeCloseTo(600 * 1000, -4);
    const colours = ["#d00000", "#0000d0"].map((colour) => (line: paper.Path) => void (line.strokeColor = new paper.Color(colour)));
    expect(areaOf(sizes(colours))).toBeCloseTo(600 * 1000, -4);
  });

  it("goes round by another layer's line where the size has none of its own", () => {
    const [top, rest] = sizes([() => {}]);
    top.data = { layer: "shared" };
    rest.data = { layer: "a" };
    expect(areaOf([top, rest])).toBeCloseTo(600 * 1000, -4);
  });

  it("doesn't join another size to a line that goes round the piece by itself", () => {
    // Two sizes in one colour that share a corner: one in a single line, the other in dashes, its top running on from there.
    const line = (segments: paper.Point[], dashArray: number[]) => new paper.Path({ segments, strokeColor: "#000000", dashArray, insert: false });
    const round = line([P(100, 0), P(600, 0), P(600, 1000), P(100, 1000), P(100, 0)], []);
    expect(seamNear([round, line([P(100, 0), P(0, 0)], [6, 2]), line([P(0, 0), P(0, 1100)], [6, 2])], P(300, 0))!.bounds.left).toBeCloseTo(100);
  });

  it("carries a seam on along the line drawn like it, where two sizes' lines start", () => {
    const line = (from: paper.Point, to: paper.Point, dashArray: number[]) => new paper.Path({ segments: [from, to], strokeColor: "#000000", dashArray, insert: false });
    const lines = [line(P(0, 0), P(300, 0), [6, 2]), line(P(300, 0), P(600, 40), []), line(P(301, 0), P(500, 0), [6, 2])];
    expect(seamNear(lines, P(100, 0))!.bounds.bottom).toBeCloseTo(0);
  });

  it("doesn't carry a seam on into another size's line", () => {
    const half = (from: number, to: number, layer: string) => new paper.Path({ segments: [P(from, 0), P(to, 0)], data: { layer } });
    const lines = [half(0, 300, "a"), half(302, 600, "b"), half(310, 500, "a")];
    expect(seamNear(lines, P(100, 0))!.bounds.right).toBeCloseTo(500);
  });
});
