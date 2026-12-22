import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import "../alterations/blend-sizes";
import { outlineOf } from "./dart-geometry";
import type { SavedAlteration, SlashSettings } from "./types";
import type { XY } from "./saved-points";

const P = (x: number, y: number) => new paper.Point(x, y);

/** A front 800 wide and 1600 tall with its centre on the left, and beside it a back 600 wide and 1500 tall. */
describe("Repeating a step on another piece", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const layer = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const steps = (start: string) => AlterEngine.alterationSteps(altered(start));
  const altered = (start: string) => scope.project.layers.find((l) => l.name.startsWith(start) && AlterEngine.alterationSteps(l).length > 0)!;

  /** A piece with a slanted side and a straight centre, on its left or right. */
  function draw(name: string, x: number, y: number, width: number, height: number, centre: "left" | "right" = "left") {
    const piece = new scope.Layer({ name });
    const at = (across: number, down: number) => P(centre === "left" ? x + across * width : x + width - across * width, y + down);
    new scope.Path({ segments: [at(0, 0), at(0.9, 0), at(1, height / 2), at(0.9, height), at(0, height)], closed: true, strokeColor: "black", parent: piece });
    return piece;
  }
  function pick(name: string) {
    layer(name).activate();
    Engine.settings.activeLayerName = name;
  }
  function apply(amount: number) {
    alter.spreadAmount = amount;
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
  }
  const heightOf = (name: string) => outlineOf(layer(name))!.bounds.height;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowanceUnit("in");
    AlterEngine.setSeamAllowance("0");
    draw("Front", 0, 0, 800, 1600);
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("repeats a lengthen at the same height from the bottom, as a step of its own", () => {
    draw("Back", 1000, 300, 600, 1500);
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(2);
    const front = altered("Front");
    expect(AlterEngine.repeatPieces(front).map((l) => l.name)).toEqual(["Back"]);
    const cut = steps("Front")[0].settings as SlashSettings;

    AlterEngine.repeatStep(front, 0, layer("Back"));
    expect(alter.mode).toBe("slash_spread");
    expect(alter.lengthen).toBe(true);
    expect(alter.spreadAmount).toBe(2);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(1800 - alter.slashStart!.y).toBeCloseTo(1600 - cut.slashStart!.y, 3);
    expect(heightOf(alter.alteredLayerName!)).toBeCloseTo(1500 + 192, 1);
    AlterEngine.commitAlteration();
    expect(steps("Back").map((s) => s.type)).toEqual(["slash_spread"]);

    // Separate: changing the back leaves the front.
    AlterEngine.changeStep(altered("Back"), 0);
    apply(1);
    expect(heightOf(altered("Back").name)).toBeCloseTo(1500 + 96, 1);
    expect(heightOf(altered("Front").name)).toBeCloseTo(1600 + 192, 1);
  });

  it("cancelled, leaves both pieces as they were", () => {
    draw("Back", 1000, 300, 600, 1500);
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(2);
    const names = scope.project.layers.map((l) => l.name);
    AlterEngine.repeatStep(altered("Front"), 0, layer("Back"));
    AlterEngine.cancelAlteration();
    expect(scope.project.layers.map((l) => l.name)).toEqual(names);
    expect(heightOf("Back")).toBeCloseTo(1500, 3);
    expect(layer("Back").visible).toBe(true);
  });

  it("turns a lengthen over for a piece facing the other way", () => {
    draw("Back", 1000, 0, 800, 1600, "right");
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(1);
    const front = outlineOf(altered("Front"))!;
    AlterEngine.repeatStep(altered("Front"), 0, layer("Back"));
    AlterEngine.commitAlteration();
    const back = outlineOf(altered("Back"))!;
    // The front turned over about the line between them is the back.
    for (const s of front.segments) expect(back.getNearestPoint(P(1800 - s.point.x, s.point.y)).getDistance(P(1800 - s.point.x, s.point.y))).toBeLessThan(0.5);
  });

  it("repeats a later step from the piece as it was before that step, on a piece that has steps of its own", () => {
    draw("Back", 1000, 0, 800, 1600);
    pick("Back");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(1);
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(3);
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(0.75);
    const before = scope.project.layers.length;
    AlterEngine.repeatStep(altered("Front"), 1, altered("Back"));
    expect(alter.mode).toBe("slash_spread");
    expect(alter.spreadAmount).toBe(0.75);
    AlterEngine.commitAlteration();
    expect(steps("Back").map((s) => s.type)).toEqual(["slash_spread", "slash_spread"]);
    expect(steps("Front")).toHaveLength(2);
    expect(scope.project.layers.length).toBe(before);
  });

  it("keeps the amount where the places don't fit, with the cut where a new one's would be", () => {
    draw("Back", 1000, 0, 800, 1600);
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(1);
    // Saved with both ends of its cut in one place.
    const front = altered("Front");
    const saved = AlterEngine.alterationSteps(front)[0];
    const settings = { ...(saved.settings as object), slashStart: { x: 0, y: 1500 }, slashEnd: { x: 0, y: 1500 } };
    front.data = { ...front.data, alterationSteps: [{ ...saved, settings } as SavedAlteration] };
    AlterEngine.repeatStep(front, 0, layer("Back"));
    expect(alter.spreadAmount).toBe(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
  });

  /** A piece from its corners, with a grainline from `a` to `b` if given. */
  function shape(name: string, corners: [number, number][], grain?: [[number, number], [number, number]]) {
    const piece = new scope.Layer({ name });
    new scope.Path({ segments: corners.map(([x, y]) => P(x, y)), closed: true, strokeColor: "black", parent: piece });
    if (grain) {
      const group = new scope.Group({ parent: piece });
      group.data = { isGrainline: true, grainlineArrows: "both" };
      new scope.Path.Line({ from: grain[0], to: grain[1], strokeColor: "black", parent: group });
    }
    return piece;
  }
  /** A bodice piece on its side, 800 across, its hem the straight end on the right at `hem`, narrower at its left end. */
  const sideways = (name: string, hem: number, y: number, length: number) =>
    shape(name, [[hem - length, y + 150], [hem - length + 300, y], [hem, y], [hem, y + 800], [hem - length, y + 800]], [[hem - length + 400, y + 400], [hem - 200, y + 400]]);
  /** A printed line straight across a sideways piece, `in` from its hem. */
  const printed = (piece: paper.Layer, hem: number, y: number, inFromHem: number) =>
    new scope.Path.Line({ from: [hem - inFromHem, y], to: [hem - inFromHem, y + 800], strokeColor: "black", parent: piece });
  /** Front's lengthen, set to its cut being from `start` to `end`, then repeated on Back. */
  function repeatCut(start: XY, end: XY) {
    pick("Front");
    AlterEngine.startAlteration("slash_spread", "lengthen");
    apply(1);
    const front = altered("Front");
    const saved = AlterEngine.alterationSteps(front)[0];
    front.data = { ...front.data, alterationSteps: [{ ...saved, settings: { ...(saved.settings as object), slashStart: start, slashEnd: end } } as SavedAlteration] };
    AlterEngine.repeatStep(front, 0, layer("Back"));
    return { start: alter.slashStart!, end: alter.slashEnd! };
  }

  describe("on pieces drawn on their side", () => {
    beforeEach(() => {
      layer("Front").remove();
      sideways("Front", 1600, 0, 1600);
    });

    it("goes as far from the hem along the grainline, across the whole piece", () => {
      sideways("Back", 3500, 1000, 1500);
      const cut = repeatCut({ x: 1300, y: -40 }, { x: 1300, y: 840 });
      expect(cut.start.x).toBeCloseTo(3200, 1);
      expect(cut.end.x).toBeCloseTo(3200, 1);
      expect(Math.min(cut.start.y, cut.end.y)).toBeLessThan(1000);
      expect(Math.max(cut.start.y, cut.end.y)).toBeGreaterThan(1800);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("goes on the other piece's printed lengthen line, where that's somewhere else", () => {
      printed(layer("Front"), 1600, 0, 400);
      printed(layer("Front"), 1600, 0, 370);
      const back = sideways("Back", 3500, 1000, 1500);
      printed(back, 3500, 1000, 500);
      printed(back, 3500, 1000, 470);
      // Halfway between the front's two lines.
      const cut = repeatCut({ x: 1215, y: -40 }, { x: 1215, y: 840 });
      expect(cut.start.x).toBeCloseTo(3015, 1);
      expect(cut.end.x).toBeCloseTo(3015, 1);
    });

    it("stays where it measures to when the cut wasn't on a printed line", () => {
      printed(layer("Front"), 1600, 0, 400);
      const back = sideways("Back", 3500, 1000, 1500);
      printed(back, 3500, 1000, 500);
      const cut = repeatCut({ x: 1000, y: -40 }, { x: 1000, y: 840 });
      expect(cut.start.x).toBeCloseTo(2900, 1);
    });
  });

  it("reaches across the other piece where it's wider at that height", () => {
    shape("Back", [[1000, 0], [1600, 0], [1600, 1500], [1000, 1500]]);
    const cut = repeatCut({ x: -10, y: 1500 }, { x: 760, y: 1500 });
    expect(cut.start.y).toBeCloseTo(1400, 1);
    expect(cut.start.x).toBeLessThan(1000);
    expect(cut.end.x).toBeGreaterThan(1600);
  });

  it("finds the edges and printed line of the size shown, drawn as open lines with two hem lengths", () => {
    // Size 6 is shown; a bigger size, drawn closed, is turned off.
    Engine.settings.patternLayers = [
      { id: "six", name: "Size 6", visible: true },
      { id: "big", name: "Size 20", visible: false },
    ];
    /** A bodice drawn as open lines, with a cropped hem 300 above the long one, and a printed line in two parts `printedAt` up from the long hem. */
    const bodice = (name: string, x: number, height: number, printedAt: number) => {
      const piece = new scope.Layer({ name });
      const line = (...points: [number, number][]) => {
        const path = new scope.Path({ segments: points.map(([px, py]) => P(x + px, py)), strokeColor: "black", parent: piece });
        path.data = { layer: "six" };
        return path;
      };
      line([0, 0], [0, height]);
      line([0, 0], [500, 0], [700, 200]);
      line([700, 200], [700, height]);
      line([0, height], [350, height + 20], [700, height]);
      line([0, height - 300], [350, height - 280], [700, height - 300]);
      // One printed line with a point partway along, as the app joins its parts.
      line([0, height - printedAt], [400, height - printedAt], [700, height - printedAt]);
      const big = new scope.Path.Rectangle({ point: [x - 200, -200], size: [1100, height + 400], strokeColor: "black", parent: piece });
      big.data = { layer: "big" };
      return piece;
    };
    layer("Front").remove();
    bodice("Front", 0, 1600, 600);
    bodice("Back", 1000, 1500, 700);
    // Just below the front's printed line.
    const cut = repeatCut({ x: -40, y: 1010 }, { x: 740, y: 1010 });
    expect(cut.start.y).toBeCloseTo(1500 - 700 + 10, 1);
    expect(cut.start.x).toBeLessThan(1000);
    expect(cut.start.x).toBeGreaterThan(1000 - 100);
    expect(cut.end.x).toBeGreaterThan(1700);
    expect(cut.end.x).toBeLessThan(1700 + 100);
  });

  it("is offered only for a lengthen or shorten and a blend between sizes", () => {
    const offered = (type: SavedAlteration["type"], settings: object, v = 1) => AlterEngine.canRepeat({ type, v, originalLayerName: "Front", settings });
    expect(offered("slash_spread", { lengthen: true })).toBe(true);
    expect(offered("blend_sizes", { lines: [], angle: 0 }, 3)).toBe(true);
    expect(offered("slash_spread", {})).toBe(false);
    expect(offered("dart", {})).toBe(false);
    expect(offered("tummy_adjustment", {})).toBe(false);
    expect(offered("bust_adjustment", {})).toBe(false);
  });
});
