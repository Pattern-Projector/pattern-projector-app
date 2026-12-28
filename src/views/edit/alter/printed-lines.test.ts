import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

const P = (x: number, y: number) => new paper.Point(x, y);

/** A piece 400 wide and 500 tall, with its top left at 100, 50. */
describe("Lengthen on a line printed on the piece", () => {
  let scope: paper.PaperScope;
  let piece: paper.Layer;
  const alter = AlterEngine.alterState;
  const line = (from: [number, number], to: [number, number]) => new scope.Path.Line({ from: P(...from), to: P(...to), strokeColor: "black", parent: piece });
  const level = (y: number) => line([100, y], [500, y]);
  const label = (content: string, y: number) => new scope.PointText({ point: P(200, y), content, fontSize: 12, parent: piece });
  const start = () => AlterEngine.startAlteration("slash_spread", "lengthen");
  const depths = () => [alter.slashStart!.y, alter.slashEnd!.y];

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    piece = new scope.Layer({ name: "Front" });
    piece.activate();
    Engine.settings.activeLayerName = "Front";
    new scope.Path.Rectangle({ point: [100, 50], size: [400, 500], strokeColor: "black", parent: piece });
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("starts on the upper of two printed lines, reaching past both edges", () => {
    level(380);
    level(400);
    start();
    expect(depths()).toEqual([380, 380]);
    expect(alter.slashStart!.x).toBeLessThan(100);
    expect(alter.slashEnd!.x).toBeGreaterThan(500);
  });

  it("starts on the labelled line, not a pair that's nearer the middle", () => {
    level(290);
    level(300);
    level(450);
    label("Lengthen or shorten here", 446);
    start();
    expect(depths()).toEqual([450, 450]);
  });

  it("finds the line on a piece drawn in several sizes, whose lines would join up across them", () => {
    piece.removeChildren();
    const draw = (layer: string, ...segments: number[][]) => new scope.Path({ segments, strokeColor: "black", parent: piece, data: { layer } } as object);
    // The centre front is shared, but each size's lines end nearer the next size's than they do its top.
    draw("all", [100, 30], [100, 550]);
    const insets = [0, 12, 24, 36];
    Engine.settings.patternLayers = insets.map((inset, i) => ({ id: `size-${inset}`, name: `${20 - 2 * i}`, visible: true }));
    for (const inset of insets) {
      draw(`size-${inset}`, [100, 50 + inset], [500 - inset, 50 + inset], [500 - inset, 550], [100, 550]);
      draw(`size-${inset}`, [100, 400], [500 - inset, 400]);
    }
    label("Lengthen or shorten here", 396);
    start();
    expect(depths()).toEqual([400, 400]);
    expect(alter.slashStart!.x).toBeLessThan(100);
    expect(alter.slashEnd!.x).toBeGreaterThan(500);
  });

  it("doesn't take a single line with no label, which could be the waist", () => {
    level(400);
    start();
    expect(depths()[0]).not.toBeCloseTo(400);
  });

  it("goes on a line that's selected, as it's drawn", () => {
    line([100, 400], [500, 410]);
    start();
    expect(AlterEngine.pickCutLineAt(P(300, 407), 10)).toBe(true);
    const { slashStart: a, slashEnd: b } = alter;
    expect((b!.y - a!.y) / (b!.x - a!.x)).toBeCloseTo(10 / 400);
    expect(a!.x).toBeLessThan(b!.x);
  });

  it("isn't moved by selecting an edge, the grainline or nothing", () => {
    new scope.Group({ children: [line([300, 150], [300, 450])], data: { isGrainline: true }, parent: piece });
    start();
    const was = depths();
    expect(AlterEngine.pickCutLineAt(P(300, 550), 10)).toBe(false);
    expect(AlterEngine.pickCutLineAt(P(300, 200), 10)).toBe(false);
    expect(AlterEngine.pickCutLineAt(P(200, 200), 10)).toBe(false);
    expect(depths()).toEqual(was);
  });

  it("finds a line on the part that's been moved where it's shown", () => {
    level(150);
    level(450);
    start();
    alter.spreadAmount = 1;
    AlterEngine.refreshAlteration();
    const move = alter.currentSpreadTranslation!;
    expect(Math.abs(move.y)).toBeCloseTo(96);
    // The one on the side that moved is an inch from where it was printed.
    const moved = move.y < 0 ? 150 : 450;
    expect(AlterEngine.pickCutLineAt(P(300, moved), 10)).toBe(false);
    expect(AlterEngine.pickCutLineAt(P(300, moved + move.y), 10)).toBe(true);
    expect(depths()).toEqual([moved, moved]);
  });

  it("leaves a slash and spread to be placed by hand", () => {
    level(400);
    AlterEngine.startAlteration("slash_spread");
    expect(AlterEngine.pickCutLineAt(P(300, 400), 10)).toBe(false);
  });
});
