/** A princess seam's two pieces, each altered by its own up and down, however they lie on the pattern. */
import { describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import type { BustPatternType } from "../types";
import { cornersOf } from "./in-parts";
import { freshPiece, otherSizes } from "./princess-sizes";

/** Works each adjustment out once, however many tests look at it. */
function once<A extends unknown[], R>(work: (...args: A) => R): (...args: A) => R {
  const done = new Map<string, R>();
  return (...args) => {
    const key = JSON.stringify(args);
    if (!done.has(key)) done.set(key, work(...args));
    return done.get(key)!;
  };
}

/** How far each piece is turned, and whether the centre front's outline runs the other way round, or has a point drawn twice. */
type Turns = { side?: number; centre?: number; reversed?: boolean; doubled?: boolean; /** How much shorter a small bust makes the panel seams. */ shorten?: number };

describe.each(["princess", "princess_shoulder"] as BustPatternType[])("a princess seam bust adjustment (%s) where the pieces lie different ways", (style) => {
  /** Adjusts both pieces, turned by these many degrees, and gives the centre front as it is turned back. */
  const adjust = once((direction: "add" | "remove", amount: number, { side: sideTurn = 0, centre: centreTurn = 0, reversed = false, doubled = false, shorten = 24 }: Turns, straightCentre = true) => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(2400, 1600));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const [aboutSide, aboutCentre] = [new scope.Point(900, 800), new scope.Point(1740, 800)];
    const centre = new scope.Layer({ name: "Centre front" });
    const centreEdge = straightCentre ? [[1950, 300], [1950, 1350]] : [[1950, 300], [[1950, 1350], [20, -300], [0, 0]]];
    const centreLine = new scope.Path({ segments: [[1520, 330], [1650, 300], ...centreEdge, [1510, 1350], [[1490, 800], [0, 200], [0, -200]]], closed: true, strokeColor: "black" });
    if (doubled) centreLine.insert(3, centreLine.segments[2].point);
    if (reversed) centreLine.reverse();
    centreLine.rotate(centreTurn, aboutCentre);
    const side = new scope.Layer({ name: "Side front" });
    Engine.settings.activeLayerName = side.name;
    new scope.Path({ segments: [[690, 300], [[900, 480], [-120, 0], [0, 0]], [1200, 540], [1200, 1350], [570, 1350], [[510, 840], [0, 180], [0, -180]]], closed: true, strokeColor: "black" }).rotate(sideTurn, aboutSide);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType(style);
    AlterEngine.choosePrincessCentreFront(centre);
    // The centre front piece is to the right of its panel seam: its template's flipped if it starts the other way round.
    const shape = AlterEngine.openDefinition()!.secondTemplate!;
    if (shape.area()!.bounds.center.x < AlterEngine.alterState.cfSeamWaist!.x) shape.flip(false);
    for (const [mark, x, y] of [["apex", 600, 810], ["armholePoint5", 690, 300], ["waistCenter", 570, 1350], ["waistSide", 1200, 1350], ["cfSeamWaist", 1510, 1350], ["cfSeamTop", 1520, 330]] as const) {
      const at = new scope.Point(x, y);
      AlterEngine.updateBustHandle(mark, mark.startsWith("cf") ? at.rotate(centreTurn, aboutCentre) : at.rotate(sideTurn, aboutSide));
    }
    AlterEngine.applyBustAdjust(0, "in", direction);
    const template = scope.project.getItems({ class: scope.Path, match: (i: paper.Path) => i.data?.isHelper && i.closed && i.fillColor && i.bounds.height > 500 }).map((i: paper.Item) => i.bounds.center);
    const before = AlterEngine.princessSeamLengths();
    AlterEngine.alterState.princessOverlapPx = direction === "remove" ? shorten : 0;
    AlterEngine.applyBustAdjust(amount, "in", direction);
    const altered = scope.project.layers.find((l) => l.name === AlterEngine.alterState.cfAlteredLayerName)!;
    const outline = (altered.getItems({ class: scope.Path }) as paper.Path[]).sort((a, b) => Math.abs(b.area) - Math.abs(a.area))[0].clone({ insert: false });
    outline.rotate(-centreTurn, aboutCentre);
    return { outline, before, seams: AlterEngine.princessSeamLengths(), template };
  });
  /** The furthest one outline is from the other, moved to the same place (the waist can stay, or the top). */
  const apart = (one: paper.Path, other: paper.Path) => {
    const to = other.clone({ insert: false });
    to.translate(one.bounds.bottomRight.subtract(to.bounds.bottomRight));
    return Math.max(...Array.from({ length: 200 }, (_, i) => one.getPointAt((one.length * i) / 200)).map((p) => to.getNearestPoint(p).getDistance(p)));
  };

  for (const [direction, amount] of [["add", 1], ["remove", 0.5]] as const) {
    const upright = () => adjust(direction, amount, {});
    it.each([{ side: 180 }, { side: 187.6 }, { centre: 180 }, { centre: 172 }, { side: 90 }, { reversed: true }, { side: 180, reversed: true }, { centre: 172, reversed: true }, { side: 180, doubled: true }] as Turns[])(`alters the centre front the same way (${direction}) turned %j`, (turns) => {
      const [was, now] = [upright(), adjust(direction, amount, turns)];
      expect(now.outline.bounds.height).toBeCloseTo(was.outline.bounds.height, 0);
      expect(apart(was.outline, now.outline)).toBeLessThan(1.5);
      if (direction === "remove") expect(now.seams!.centre!).toBeCloseTo(was.seams!.centre!, 0);
    });

    it(`goes by the way the seam runs where the centre edge isn't straight (${direction})`, () => {
      const [was, now] = [adjust(direction, amount, {}, false), adjust(direction, amount, { side: 180 }, false)];
      expect(now.outline.bounds.height).toBeCloseTo(was.outline.bounds.height, 0);
      expect(apart(was.outline, now.outline)).toBeLessThan(1.5);
    });
  }

  it.each([[0.25, 24], [0.5, 24], [1, 48], [0.25, 96], [0, 48]])("makes both panel seams shorter by what's asked, with %s in off the bust and %s off the seams", (amount, shorten) => {
    const { before, seams } = adjust("remove", amount, { shorten });
    expect(before!.side - seams!.side).toBeCloseTo(shorten, 0);
    expect(before!.centre! - seams!.centre!).toBeCloseTo(shorten, 0);
  });

  it.each([0, 4])("keeps the panel seams matching where taking them in makes one shorter than asked (%s)", (shorten) => {
    const { before, seams } = adjust("remove", 1, { shorten });
    const [side, centre] = [before!.side - seams!.side, before!.centre! - seams!.centre!];
    expect(side).toBeGreaterThan(shorten + 2);
    expect(centre).toBeCloseTo(side, 0);
  });

  it("draws the centre front's template over the centre front once it's flipped to match", () => {
    for (const turns of [{}, { side: 180 }]) expect(adjust("add", 1, turns).template.some((c) => c.x > 1520)).toBe(true);
  });
});

// Both princess styles are altered by the same code, so one is enough here: each of these works out a lot of outlines.
describe("a princess seam bust adjustment on a piece with several sizes", () => {
  /** How much smaller each size is, in pattern units. */
  const SIZES = [0, 26, 52, 78];
  /** Adjusts pieces with these sizes, going by the marks on the first, and gives each size's line on both pieces. */
  const adjust = once((direction: "add" | "remove", amount: number, sizes: number[], hem: number, grouped: boolean = false) => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(2400, 2400));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const look = (size: number) => ({ closed: true, strokeColor: "black", data: { size, isCuttingLine: size === sizes[0] } });
    const centre = new scope.Layer({ name: "Centre front" });
    for (const d of sizes) new scope.Path({ segments: [[1520 + d, 330 + d], [1650 + d, 300 + d], [1950, 300 + d], [1950, hem], ...(hem > 1350 ? [[1510 + d, hem]] : []), [1510 + d, 1350], [[1490 + d, 800], [0, 200], [0, -200]]], ...look(d) });
    const side = new scope.Layer({ name: "Side front" });
    Engine.settings.activeLayerName = side.name;
    const lines = sizes.map((d) => new scope.Path({ segments: [[690, 300 + d], [[900 - d / 2, 480 + d], [-120, 0], [0, 0]], [1200 - d, 540 + d], [1200 - d, hem], ...(hem > 1350 ? [[570, hem]] : []), [570, 1350], [[510, 840], [0, 180], [0, -180]]], ...look(d) }));
    const label = new scope.Path.Rectangle({ point: [620, 420], size: [30, 10], strokeColor: "black", data: { label: true } });
    // A mark on each size's side seam, and one that's nowhere near it.
    const marks = [...sizes.map((d) => [1200 - d, d]), [950, -1]].map(([x, mark]) => new scope.Path.Circle({ center: [x, 1200], radius: 8, strokeColor: "black", data: { mark } }));
    if (grouped) new scope.Group([...lines, label, ...marks]);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("princess_shoulder");
    AlterEngine.choosePrincessCentreFront(centre);
    const [d] = sizes;
    for (const [mark, x, y] of [["apex", 600, 810], ["armholePoint5", 690, 300 + d], ["waistCenter", 570, 1350], ["waistSide", 1200 - d, 1350], ["cfSeamWaist", 1510 + d, 1350], ["cfSeamTop", 1520 + d, 330 + d]] as const) {
      AlterEngine.updateBustHandle(mark, new scope.Point(x, y));
    }
    AlterEngine.applyBustAdjust(0, "in", direction);
    AlterEngine.alterState.princessOverlapPx = direction === "remove" ? 24 : 0;
    AlterEngine.applyBustAdjust(amount, "in", direction);
    const state = AlterEngine.alterState;
    const on = (name: string | null) => scope.project.layers.find((l) => l.name === name)!.getItems({ class: scope.Path, match: (i: paper.Path) => !i.data?.isHelper }) as paper.Path[];
    const pieces = [on(state.alteredLayerName), on(state.cfAlteredLayerName)];
    return {
      lines: pieces.map((items) => new Map(items.filter((i) => i.data.size !== undefined).map((i) => [i.data.size as number, i]))),
      label: pieces[0].find((i) => i.data.label)!.bounds.center,
      marks: new Map(pieces[0].filter((i) => i.data.mark !== undefined).map((i) => [i.data.mark as number, i.bounds.center])),
    };
  });
  const apart = (one: paper.Path, other: paper.Path) => Math.max(...[[one, other], [other, one]].flatMap(([a, b]) => Array.from({ length: 200 }, (_, i) => b.getNearestPoint(a.getPointAt((a.length * i) / 200)).getDistance(a.getPointAt((a.length * i) / 200)))));

  describe.each([["add", 1], ["remove", 0.5]] as const)("(%s %s in)", (direction, amount) => {
    it.each([["first", SIZES], ["last", [...SIZES].reverse()], ["in the middle", [26, 0, 52, 78]]])("alters each size as it would on its own, marked on the %s", (_, sizes) => {
      const all = adjust(direction, amount, sizes, 1350);
      for (const size of sizes) {
        const alone = adjust(direction, amount, [size], 1350);
        for (const piece of [0, 1]) expect(apart(all.lines[piece].get(size)!, alone.lines[piece].get(size)!), `piece ${piece}, size ${size}`).toBeLessThan(1);
      }
    });

    it("moves what's in a group with the sizes the same as what isn't", () => {
      const [loose, grouped] = [adjust(direction, amount, SIZES, 1350), adjust(direction, amount, SIZES, 1350, true)];
      expect(loose.label.getDistance(new paper.Point(635, 425))).toBeGreaterThan(5);
      expect(grouped.label.getDistance(loose.label)).toBeLessThan(0.5);
    });
  });

  it.each([["a bodice", 1350, false], ["a dress", 2300, false], ["a dress with its lines in a group", 2300, true]])("moves the marks along each size's side seam in with it on %s", (_, hem, grouped) => {
    const { lines, marks } = adjust("add", 1, SIZES, hem, grouped);
    for (const size of SIZES) {
      const at = marks.get(size)!;
      expect(lines[0].get(size)!.getNearestPoint(at).getDistance(at), `size ${size}`).toBeLessThan(1);
      expect(1200 - size - at.x, `size ${size}`).toBeGreaterThan(40);
    }
    expect(marks.get(-1)!.getDistance(new paper.Point(950, 1200))).toBeLessThan(1);
  });

  describe.each([1, 2])("where the pieces carry on below the waist, spread by %s in", (amount) => {
    /** How sharply the side front's side seam turns between the bust and the hem, and how far in it comes. */
    const sideSeam = (line: paper.Path) => {
      const level = (y: number) => line.getIntersections(new paper.Path.Line({ from: [0, y], to: [2400, y], insert: false })).map((hit) => hit.point.x);
      const hem = cornersOf(line).filter((c) => c.y > 1350).reduce((a, b) => (b.x > a.x ? b : a));
      const places = Array.from({ length: Math.floor((hem.y - 20 - 850) / 10) }, (_, i) => new paper.Point(Math.max(...level(850 + i * 10)), 850 + i * 10));
      const turns = places.slice(2, -2).map((p, i) => Math.abs(p.subtract(places[i]).getDirectedAngle(places[i + 4].subtract(p))));
      return { sharpest: Math.max(...turns), inTo: Math.min(...places.map((p) => p.x)) };
    };

    it.each([["a dress", 2300], ["a tunic", 1700], ["a top that ends just below the waist", 1450]])("takes in the side seam without a corner at the waist on %s", (_, hem) => {
      const { lines } = adjust("add", amount, SIZES, hem);
      for (const size of SIZES) {
        const line = lines[0].get(size)!;
        const { sharpest, inTo } = sideSeam(line);
        expect(sharpest, `size ${size}`).toBeLessThan(8);
        // What the spread added at the waist comes off again.
        expect(Math.abs(inTo - (1200 - size - amount * 96)), `size ${size}`).toBeLessThan(2);
        expect(line.bounds.bottom - hem, `size ${size}`).toBeLessThan(amount * 96);
        expect(line.getIntersections(line).filter((hit) => Math.abs(hit.offset - hit.intersection!.offset) > 1 && line.length - Math.abs(hit.offset - hit.intersection!.offset) > 1)).toHaveLength(0);
      }
    });

    it.each([["a dress", 2300], ["a tunic", 1700], ["a top that ends just below the waist", 1450]])("trims the hem so the side seam's as long as it was on %s", (_, hem) => {
      const { lines } = adjust("add", amount, SIZES, hem);
      for (const size of SIZES) {
        const line = lines[0].get(size)!;
        const corners = cornersOf(line);
        const [underarm, sideHem] = [new paper.Point(1200 - size, 540 + size), new paper.Point(1200 - size, hem)].map((at) => corners.reduce((a, b) => (b.getDistance(at) < a.getDistance(at) ? b : a)));
        const along = Math.abs(line.getOffsetOf(sideHem) - line.getOffsetOf(underarm));
        expect(Math.abs(Math.min(along, line.length - along) - (hem - 540 - size)), `size ${size}`).toBeLessThan(1);
        // The panel seam's end of the hem stays, to match the centre front, and the hem runs smoothly to it.
        expect(line.bounds.bottom, `size ${size}`).toBeCloseTo(hem, 0);
        const hemLine = Array.from({ length: 21 }, (_, i) => line.getNearestPoint(new paper.Point(sideHem.x - 10 - i * 20, hem - 5)));
        const turns = hemLine.slice(1, -1).map((p, i) => Math.abs(p.subtract(hemLine[i]).getDirectedAngle(hemLine[i + 2].subtract(p))));
        expect(Math.max(...turns), `size ${size}`).toBeLessThan(8);
      }
    });
  });
});

describe("a princess seam bust adjustment however its sizes are drawn", () => {
  const SIZES = [0, 26, 52];
  const HEM = 1350;
  type Drawn = "closed" | "in open lines" | "in open lines, told apart by colour" | "with the hem shared" | "with the hem and centre front shared" | "with the smaller sizes hidden";
  /** Adjusts pieces with these sizes, drawn this way, and gives every line on both pieces, and then on both as they were. */
  const adjust = once((direction: "add" | "remove", drawn: Drawn, sizes: number[] = SIZES) => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(2400, 2400));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const byColour = drawn === "in open lines, told apart by colour";
    Engine.settings.patternLayers = byColour ? [] : SIZES.map((d, i) => ({ id: `size${d}`, name: `Size ${14 - i * 2}`, visible: drawn !== "with the smaller sizes hidden" || d === 0 })) as typeof Engine.settings.patternLayers;
    const line = (segments: paper.Segment[], d: number | null, closed = false) =>
      new scope.Path({ segments: segments.map((s) => s.clone()), closed, strokeColor: byColour ? ["#000000", "#ff0000", "#0000ff"][SIZES.indexOf(d ?? 0)] : "black", data: d === null ? { shared: true } : { size: d, ...(byColour ? {} : { layer: `size${d}` }) } });
    /** One size's outline. The edges from corner `shared` on (`edges` of them) can be drawn once, for every size. */
    const draw = (d: number, points: object[], shared: number, edges = 1) => {
      const { segments } = new scope.Path({ segments: points, insert: false });
      const from = (k: number, count: number) => Array.from({ length: count }, (_, i) => segments[(k + i) % segments.length]);
      if (drawn.startsWith("in open lines")) segments.forEach((_, i) => line(from(i, 2), d));
      else if (drawn === "with the hem shared" || drawn === "with the hem and centre front shared") {
        line(from(shared + edges, segments.length + 1 - edges), d);
        if (d === sizes[0]) line(from(shared, edges + 1), null);
      } else line(segments, d, true);
    };
    const both = drawn === "with the hem and centre front shared";
    const centre = new scope.Layer({ name: "Centre front" });
    for (const d of sizes) draw(d, [[1520 + d, 330 + d], [1650 + d, 300 + d], [1950, 300 + d], [1950, HEM], [1510 + d, HEM], [[1490 + d, 800], [0, 200], [0, -200]]], both ? 2 : 3, both ? 2 : 1);
    const side = new scope.Layer({ name: "Side front" });
    Engine.settings.activeLayerName = side.name;
    for (const d of sizes) draw(d, [[690, 300 + d], [[900 - d / 2, 480 + d], [-120, 0], [0, 0]], [1200 - d, 540 + d], [1200 - d, HEM], [570, HEM], [[510 + d / 2, 840], [0, 180], [0, -180]]], 3);
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("princess_shoulder");
    AlterEngine.choosePrincessCentreFront(centre);
    const [d] = sizes;
    for (const [mark, x, y] of [["apex", 600 + d / 2, 810], ["armholePoint5", 690, 300 + d], ["waistCenter", 570, HEM], ["waistSide", 1200 - d, HEM], ["cfSeamWaist", 1510 + d, HEM], ["cfSeamTop", 1520 + d, 330 + d]] as const) AlterEngine.updateBustHandle(mark, new scope.Point(x, y));
    AlterEngine.applyBustAdjust(0, "in", direction);
    AlterEngine.alterState.princessOverlapPx = direction === "remove" ? 24 : 0;
    AlterEngine.applyBustAdjust(direction === "add" ? 1 : 0.5, "in", direction);
    const state = AlterEngine.alterState;
    return [state.alteredLayerName, state.cfAlteredLayerName, state.originalLayerName, state.cfOriginalLayerName].map((name) => scope.project.layers.find((l) => l.name === name)!.getItems({ class: scope.Path, match: (i: paper.Path) => !i.data?.isHelper }) as paper.Path[]);
  });
  const furthest = (line: paper.Path, from: paper.Path) => Math.max(...Array.from({ length: 200 }, (_, i) => line.getPointAt((line.length * i) / 200)).map((p) => from.getNearestPoint(p).getDistance(p)));
  const colourOf = (line: paper.Path) => line.strokeColor!.toCSS(true);

  describe.each(["add", "remove"] as const)("(%s)", (direction) => {
    it.each(["in open lines", "in open lines, told apart by colour", "with the hem shared", "with the hem and centre front shared"] as Drawn[])("alters every size drawn %s as if it were one closed line", (drawn) => {
      const [whole, pieces] = [adjust(direction, "closed"), adjust(direction, drawn)];
      for (const piece of [0, 1]) {
        expect(pieces[piece], `piece ${piece}`).toHaveLength(SIZES.length);
        for (const [i, size] of SIZES.entries()) {
          const right = whole[piece].find((l) => l.data.size === size)!;
          const line = pieces[piece].find((l) => (drawn.endsWith("colour") ? colourOf(l) === ["#000000", "#ff0000", "#0000ff"][i] : l.data.layer === `size${size}`))!;
          expect(Math.max(furthest(line, right), furthest(right, line)), `piece ${piece}, size ${size}`).toBeLessThan(2);
        }
      }
    });

    it("leaves hidden sizes where they are", () => {
      const pieces = adjust(direction, "with the smaller sizes hidden");
      const alone = adjust(direction, "closed", [0]);
      for (const piece of [0, 1]) {
        const on = (size: number) => pieces[piece].find((l) => l.data.size === size)!;
        expect(furthest(on(0), alone[piece][0]), `piece ${piece}`).toBeLessThan(1);
        for (const size of SIZES.slice(1)) expect(on(size).pathData, `piece ${piece}, size ${size}`).toBe(pieces[piece + 2].find((l) => l.data.size === size)!.pathData);
      }
    });
  });

  it("keeps notches drawn across the edge out of the outline it draws for a size in open lines", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(2400, 2400));
    Engine.setPaperScope(scope);
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    Engine.settings.patternLayers = SIZES.map((d, i) => ({ id: `size${d}`, name: `Size ${14 - i * 2}`, visible: true })) as typeof Engine.settings.patternLayers;
    const side = new scope.Layer({ name: "Side front" });
    Engine.settings.activeLayerName = side.name;
    for (const d of SIZES) {
      const draw = (pathData: string, data: object = {}) => new scope.Path({ pathData, strokeColor: "black", data: { layer: `size${d}`, ...data } });
      draw(`M570 ${HEM} L${510 + d / 2} 840 L690 ${300 + d} L${1200 - d} ${540 + d} L${1200 - d} ${HEM}`);
      draw(`M${1194 - d} 1100 h12`, { notch: d });
      draw(`M${504 + d / 2} 840 h12`, { notch: d });
    }
    new scope.Path({ pathData: `M570 ${HEM} H1200`, strokeColor: "black" });
    AlterEngine.startBustAdjustment();
    const piece = freshPiece(AlterEngine.alterState.originalLayerName, AlterEngine.alterState.alteredLayerName)!;
    const sizes = [piece.outline, ...otherSizes(piece.layer, piece.outline)];
    expect(sizes).toHaveLength(SIZES.length);
    for (const line of sizes) for (const { point } of line.segments) expect(line.segments.filter((s) => s.point.getDistance(point) < 15), line.pathData).toHaveLength(1);
    expect(piece.layer.getItems({ match: (i: paper.Item) => i.data?.notch !== undefined })).toHaveLength(SIZES.length * 2);
  });

  it("moves each size's marks by the panel seam with it on a small bust", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(2400, 2400));
    Engine.setPaperScope(scope);
    Engine.settings.patternLayers = [];
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    const centre = new scope.Layer({ name: "Centre front" });
    const far = [0, 150];
    for (const d of far) new scope.Path({ segments: [[1520 + d, 330], [1950, 300], [1950, HEM], [1510 + d, HEM]], closed: true, strokeColor: "black", data: { size: d } });
    for (const d of far) new scope.Path.Circle({ center: [1514 + d, 800], radius: 6, strokeColor: "black", data: { mark: d } });
    const side = new scope.Layer({ name: "Side front" });
    Engine.settings.activeLayerName = side.name;
    new scope.Path({ segments: [[690, 300], [1200, 540], [1200, HEM], [570, HEM], [[510, 840], [0, 180], [0, -180]]], closed: true, strokeColor: "black" });
    AlterEngine.startBustAdjustment();
    AlterEngine.setBustPatternType("princess_shoulder");
    AlterEngine.choosePrincessCentreFront(centre);
    for (const [mark, x, y] of [["apex", 600, 810], ["armholePoint5", 690, 300], ["waistCenter", 570, HEM], ["waistSide", 1200, HEM], ["cfSeamWaist", 1510, HEM], ["cfSeamTop", 1520, 330]] as const) AlterEngine.updateBustHandle(mark, new scope.Point(x, y));
    AlterEngine.applyBustAdjust(0.5, "in", "remove");
    const items = scope.project.layers.find((l) => l.name === AlterEngine.alterState.cfAlteredLayerName)!.getItems({ class: scope.Path, match: (i: paper.Path) => !i.data?.isHelper }) as paper.Path[];
    for (const d of far) {
      const at = items.find((i) => i.data.mark === d)!.bounds.center;
      expect(at.x - 1514 - d, `size ${d}`).toBeGreaterThan(15);
      expect(items.find((i) => i.data.size === d)!.getNearestPoint(at).getDistance(at), `size ${d}`).toBeLessThan(3);
    }
  });
});
