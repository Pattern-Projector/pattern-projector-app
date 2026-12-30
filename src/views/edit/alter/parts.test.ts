import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { moveParts, type PartsPlan } from "./parts";

const P = (x: number, y: number) => new paper.Point(x, y);

/** What's on a piece when it's cut across at y = 500 and what's above moves up an inch: the same for every alteration that uses this. */
describe("Cutting a piece into parts and moving them", () => {
  let scope: paper.PaperScope;
  let piece: paper.Layer;
  const plan = (): PartsPlan => ({
    cuts: [[P(-1000, 500), P(2000, 500)]],
    partAt: (pt) => (pt.y < 500 ? 1 : 0),
    moves: [new paper.Matrix(), new paper.Matrix().translate(0, -96)],
  });
  const box = (item: paper.Item) => [item.bounds.top, item.bounds.bottom].map(Math.round);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 1100));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Piece" });
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("moves labels and notches whole, with the part they're on", () => {
    const above = new scope.PointText({ point: [100, 300], content: "Front", parent: piece });
    const below = new scope.PointText({ point: [100, 800], content: "Cut 2", parent: piece });
    // A notch right on the cut, mostly below it.
    const notch = new scope.Path.Line({ from: [0, 495], to: [0, 515], strokeColor: "black", parent: piece });
    notch.data.isNotch = true;
    const were = [above, below, notch].map(box);
    moveParts(piece, plan());
    expect(box(above)).toEqual(were[0].map((y) => y - 96));
    expect([box(below), box(notch)]).toEqual(were.slice(1));
  });

  it("leaves a printed line on the cut on both edges", () => {
    new scope.Path.Line({ from: [100, 502], to: [400, 502], strokeColor: "black", parent: piece });
    moveParts(piece, plan());
    expect(piece.children.map((i) => Math.round(i.bounds.top)).sort((a, b) => a - b)).toEqual([406, 502]);
  });

  it("leaves a size that's hidden as it was", () => {
    const sizes = ["8", "10"].map((layer) => {
      const line = new scope.Path.Rectangle({ point: [0, 0], size: [400, 1000], strokeColor: "black", parent: piece });
      line.data.layer = layer;
      return line;
    });
    Engine.settings.patternLayers = [{ id: "8", name: "8", visible: false }, { id: "10", name: "10", visible: true }] as typeof Engine.settings.patternLayers;
    moveParts(piece, plan());
    expect(sizes.map(box)).toEqual([[0, 1000], [-96, 1000]]);
  });

  it("cuts a rectangle kept as a shape", () => {
    new scope.Shape.Rectangle({ point: [0, 0], size: [400, 1000], strokeColor: "black", parent: piece });
    moveParts(piece, plan());
    expect(box(piece.children[0])).toEqual([-96, 1000]);
    expect(piece.children).toHaveLength(1);
  });

  it("trues a seam a cut opened when asked, and leaves the opening as it is when not", () => {
    // The far side moves up and over, so the slanted seam steps where it was cut.
    const cut = (trues: boolean) => {
      piece.removeChildren();
      const seam = new scope.Path({ segments: [[100, 0], [300, 1000]], strokeColor: "black", parent: piece });
      moveParts(piece, { ...plan(), trues });
      return seam;
    };
    expect(cut(false).segments).toHaveLength(4);
    const trued = cut(true);
    for (let d = 20; d < trued.length - 20; d += 20) expect(Math.abs(trued.getTangentAt(d).getDirectedAngle(trued.getTangentAt(d + 20)))).toBeLessThan(3);
  });

  it("leaves a line drawn open, open, when its ends all but touch", () => {
    const line = new scope.Path({ segments: [[0, 0], [400, 0], [400, 1000], [0, 1000], [0, 1]], strokeColor: "black", parent: piece });
    moveParts(piece, { ...plan(), trues: true });
    expect(line.closed).toBe(false);
    expect(line.firstSegment.point.getDistance(P(0, -96))).toBeLessThan(2);
    expect(line.lastSegment.point.getDistance(line.firstSegment.point)).toBeLessThan(2);
  });
});
