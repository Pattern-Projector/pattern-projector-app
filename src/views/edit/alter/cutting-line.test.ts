import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { dartsOn, outlineOf } from "./dart-geometry";
import { cuttingLine, outlinesOf } from "./utils";

describe("Set cutting line", () => {
  let scope: paper.PaperScope;
  let piece: paper.Layer;

  const line = (...points: [number, number][]) => new scope.Path({ segments: points, strokeColor: "black", strokeWidth: 1, parent: piece });
  const pt = (x: number, y: number) => new scope.Point(x, y);
  const active = () => Engine.getActiveLayer()!;
  const originals = (l: paper.Layer) => l.children.filter((c) => Engine.isOriginalLine(c));
  const start = () => {
    Engine.settings.activeLayerName = piece.name;
    AlterEngine.startAlteration("cutting_line");
  };
  /** Drags the loop's point nearest `from` to `to`. */
  const drag = (from: [number, number], to: [number, number]) => {
    const hit = AlterEngine.loopHitAt(pt(...from), 30)!;
    expect(hit.kind).toBe("point");
    AlterEngine.moveLoopPoint(hit.index, pt(...to), 12);
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Piece" });
    piece.activate();
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  /** Four sides that stop well short of each other: too far to be joined without being told. The right side is a curve. */
  function looseSides() {
    line([160, 100], [540, 100]);
    const side = line([600, 160], [600, 840]);
    side.firstSegment.handleOut = pt(80, 200);
    side.lastSegment.handleIn = pt(80, -200);
    line([540, 900], [160, 900]);
    line([100, 840], [100, 160]);
    return side;
  }
  /** The corner points of looseSides, drawn round it. */
  function drawRound() {
    AlterEngine.setCuttingLineWay("draw");
    // It starts at the piece's own corners, or its box's.
    const at = (AlterEngine.openDefinition()!.current() as { points: { at: { x: number; y: number } }[] }).points.map((p) => p.at);
    expect(at).toHaveLength(4);
    const to = [[100, 100], [600, 100], [600, 900], [100, 900]] as [number, number][];
    at.forEach((_, i) => AlterEngine.moveLoopPoint(i, pt(...to[i]), 0));
  }

  it("is what the piece is laid out by, and its sides are what can go on the fold", () => {
    const sheet = new scope.Path.Rectangle({ point: [0, 0], size: [1200, 1500], strokeColor: "black", parent: piece });
    const cut = new scope.Path.Rectangle({ point: [200, 200], size: [400, 800], strokeColor: "black", parent: piece });
    expect(Engine.getPieceOutline(piece)!.bounds.width).toBe(1200);
    cut.data = { isCuttingLine: true };
    expect(Engine.getPieceOutline(piece)!.bounds.width).toBe(400);
    const sides = Engine.getStraightLines(piece).filter((l) => l.outline);
    expect(sides).toHaveLength(4);
    expect(Math.max(...sides.map((l) => l.a.getDistance(l.b)))).toBeCloseTo(800, 3);
    // A seam allowance added round it is what's cut.
    new scope.Path.Rectangle({ point: [150, 150], size: [500, 900], strokeColor: "black", parent: piece, data: { isSeamAllowance: true } });
    expect(Engine.getPieceOutline(piece)!.bounds.width).toBe(500);
    expect(sheet.parent).toBe(piece);
  });

  it("draws the line of a piece made of loose lines, then a dart goes on it", () => {
    looseSides();
    expect(outlineOf(piece)).toBeNull();
    start();
    expect(AlterEngine.cuttingLineWay()).toBe("draw");
    drawRound();
    AlterEngine.commitAlteration();
    const made = active();
    const outline = outlineOf(made)!;
    expect(outline.data.isCuttingLine).toBe(true);
    expect(outline.closed).toBe(true);
    // The straight sides were on it, so they're kept as original lines.
    expect(originals(made).length).toBeGreaterThanOrEqual(3);
    expect(Engine.settings.patternLayers?.length).toBe(1);

    AlterEngine.startAlteration("dart");
    expect(AlterEngine.lacksCuttingLine()).toBe(false);
    AlterEngine.alterState.spreadAmount = 1;
    AlterEngine.openDefinition()!.refresh();
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();
    expect(AlterEngine.alterationSteps(active()).map((s) => s.type)).toEqual(["cutting_line", "dart"]);
    expect(dartsOn(active()).length).toBe(1);
    expect(originals(active()).length).toBeGreaterThanOrEqual(3);
  });

  it("follows a printed line between two points on it, curves and all", () => {
    const side = looseSides();
    start();
    AlterEngine.setCuttingLineWay("draw");
    const to = [[100, 100], [600, 160], [600, 840], [100, 900]] as [number, number][];
    to.forEach((p, i) => AlterEngine.moveLoopPoint(i, pt(...p), 0));
    AlterEngine.commitAlteration();
    const outline = outlineOf(active())!;
    for (let d = 1; d < side.length; d += 20) {
      const on = side.getPointAt(d);
      expect(outline.getNearestPoint(on).getDistance(on)).toBeLessThan(0.01);
    }
    // The curved side and the left one. The other two stop too far short of these points to be followed.
    expect(originals(active())).toHaveLength(2);
  });

  it("follows a line cut at each page, either way along it", () => {
    line([100, 100], [600, 100]);
    line([600, 100], [650, 500]);
    line([600, 900], [650, 501]);
    line([600, 900], [100, 900]);
    line([100, 900], [100, 100]);
    start();
    AlterEngine.setCuttingLineWay("draw");
    const to = [[100, 100], [600, 100], [600, 900], [100, 900]] as [number, number][];
    to.forEach((p, i) => AlterEngine.moveLoopPoint(i, pt(...p), 0));
    // A point added to it stays on it.
    const hit = AlterEngine.loopHitAt(pt(625, 300), 5)!;
    expect(hit.kind).toBe("line");
    AlterEngine.addLoopPoint(hit.index, pt(625, 300));
    AlterEngine.commitAlteration();
    for (const at of [pt(625, 300), pt(625, 700)]) expect(outlineOf(active())!.getNearestPoint(at).getDistance(at)).toBeLessThan(0.2);
  });

  it("snaps to where two lines that stop short of a corner would meet", () => {
    line([100, 100], [580, 100]);
    line([600, 120], [600, 900]);
    line([600, 900], [100, 900]);
    line([100, 900], [100, 100]);
    start();
    AlterEngine.setCuttingLineWay("draw");
    drag([580, 100], [597, 104]);
    const { points } = AlterEngine.openDefinition()!.current() as { points: { at: { x: number; y: number } }[] };
    expect(points.some(({ at }) => Math.hypot(at.x - 600, at.y - 100) < 0.01)).toBe(true);
  });

  it("chooses the right line when the app took a bigger one", () => {
    // A frame round the piece, and the piece in it.
    new scope.Path.Rectangle({ from: [0, 0], to: [1000, 1000], strokeColor: "black", parent: piece });
    new scope.Path.Rectangle({ from: [200, 200], to: [700, 800], strokeColor: "black", parent: piece });
    expect(outlineOf(piece)!.bounds.width).toBe(1000);
    start();
    expect(AlterEngine.cuttingLineWay()).toBe("choose");
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(AlterEngine.pickCuttingLine(pt(203, 500), 10)).toBe(true);
    AlterEngine.commitAlteration();
    expect(outlineOf(active())!.bounds.width).toBe(500);
    expect(cuttingLine(active())!.bounds.width).toBe(500);
    expect(Engine.pieceSizesOf(active())!.sizes[0].loop.bbox.minX).toBeCloseTo(200);
    // The frame wasn't replaced: it's still there.
    expect(outlinesOf(active())).toHaveLength(2);
  });

  it("chooses open lines that go round, and says when one doesn't", () => {
    new scope.Path.Rectangle({ from: [0, 0], to: [1000, 1000], strokeColor: "black", parent: piece });
    line([200, 200], [700, 200]);
    line([700, 200], [700, 800]);
    line([700, 800], [200, 800]);
    line([200, 800], [200, 200]);
    line([300, 400], [500, 500]);
    start();
    AlterEngine.pickCuttingLine(pt(400, 450), 10);
    expect(AlterEngine.cuttingLineOpen()).toBe(true);
    expect(AlterEngine.isAlterationReady()).toBe(false);
    AlterEngine.pickCuttingLine(pt(700, 500), 10);
    expect(AlterEngine.cuttingLineOpen()).toBe(false);
    AlterEngine.commitAlteration();
    expect(outlineOf(active())!.bounds.width).toBe(500);
    expect(originals(active())).toHaveLength(4);
  });

  it("chooses one line of a compound shape", () => {
    new scope.CompoundPath({
      children: [new scope.Path.Rectangle({ from: [0, 0], to: [900, 900] }), new scope.Path.Rectangle({ from: [200, 200], to: [700, 800] })],
      strokeColor: "black",
      parent: piece,
    });
    start();
    AlterEngine.pickCuttingLine(pt(200, 500), 10);
    AlterEngine.commitAlteration();
    expect(outlineOf(active())!.bounds.width).toBe(500);
  });

  it("leaves another size's line beside it alone", () => {
    line([100, 100], [600, 100]);
    line([600, 100], [600, 900]);
    line([600, 900], [100, 900]);
    const other = line([102, 100], [102, 900]);
    other.dashArray = [6, 4];
    line([100, 900], [100, 100]);
    start();
    AlterEngine.setCuttingLineWay("draw");
    AlterEngine.commitAlteration();
    expect(active().children.filter((c) => (c as paper.Path).dashArray?.length && !Engine.isOriginalLine(c))).toHaveLength(1);
    expect(originals(active())).toHaveLength(4);
  });

  it("opens again as it was, with a bend kept", () => {
    looseSides();
    start();
    drawRound();
    const side = AlterEngine.loopHitAt(pt(300, 100), 5)!;
    AlterEngine.bendLoop(side.index, pt(350, 60));
    AlterEngine.commitAlteration();
    const before = outlineOf(active())!.bounds.clone();
    expect(before.top).toBeCloseTo(60, 0);
    AlterEngine.changeStep(active(), 0);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();
    expect(outlineOf(active())!.bounds.equals(before)).toBe(true);
    expect(AlterEngine.alterationSteps(active())).toHaveLength(1);
  });

  it("says what to do while there's nothing chosen, and when the line tapped doesn't go round", () => {
    looseSides();
    start();
    const said = () => AlterEngine.alterState.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content);
    expect(said().some((s) => s.includes("Drag the points"))).toBe(true);
    AlterEngine.setCuttingLineWay("choose");
    expect(said().some((s) => s.includes("Select the line"))).toBe(true);
    AlterEngine.pickCuttingLine(pt(300, 100), 10);
    expect(said().some((s) => s.includes("all the way round"))).toBe(true);
  });

  it("deletes a point, but keeps three", () => {
    looseSides();
    start();
    drawRound();
    AlterEngine.selectLoopPoint(1);
    AlterEngine.removeLoopPoint();
    AlterEngine.selectLoopPoint(1);
    expect(AlterEngine.canRemoveLoopPoint()).toBe(false);
  });

  it("goes back to what couldn't find the line, and forgets it when cancelled", () => {
    looseSides();
    Engine.settings.activeLayerName = "Piece";
    AlterEngine.startAlteration("dart");
    expect(AlterEngine.lacksCuttingLine()).toBe(true);
    AlterEngine.startAlteration("cutting_line");
    AlterEngine.goBackAfterCuttingLine("dart", "add");
    AlterEngine.cancelAlteration();
    expect(AlterEngine.takeGoBack()).toBeNull();
    expect(active().name).toBe("Piece");
  });
});
