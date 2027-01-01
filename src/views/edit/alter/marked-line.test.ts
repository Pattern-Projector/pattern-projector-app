import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import { outlineOf } from "./dart-geometry";
import { cuttingLine } from "./utils";

describe("A line marked as the cutting line", () => {
  let scope: paper.PaperScope;
  let piece: paper.Layer;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Piece" });
    piece.activate();
  });
  afterEach(() => void scope.project.clear());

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

  it("is what alterations and sizes go by, not a bigger line round it", () => {
    new scope.Path.Rectangle({ from: [0, 0], to: [1000, 1000], strokeColor: "black", parent: piece });
    const cut = new scope.Path.Rectangle({ from: [200, 200], to: [700, 800], strokeColor: "black", parent: piece });
    expect(outlineOf(piece)!.bounds.width).toBe(1000);
    cut.data = { isCuttingLine: true };
    expect(outlineOf(piece)!.bounds.width).toBe(500);
    expect(cuttingLine(piece)!.bounds.width).toBe(500);
    expect(Engine.pieceSizesOf(piece)!.sizes[0].loop.bbox.minX).toBeCloseTo(200);
  });
});
