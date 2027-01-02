import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { linesOf, outlineOf } from "./dart-geometry";
import { copiesAmong } from "./line-copies";

const P = (x: number, y: number) => new paper.Point(x, y);

describe("Lines drawn on top of themselves", () => {
  let scope: paper.PaperScope;
  const line = (points: paper.Point[], look: Partial<paper.Path> = {}) => new scope.Path({ segments: points, strokeColor: "black", strokeWidth: 1, ...look });
  const side = [P(0, 0), P(300, 20), P(600, 0)];

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 1100));
    Engine.setPaperScope(scope);
    Engine.resetHistory();
  });
  afterEach(() => AlterEngine.cancelAlteration());

  it("are copies whichever way they're drawn, and a hair apart", () => {
    const [first, back, apart] = [line(side), line([...side].reverse()), line(side.map((p) => p.add(0.3)), { strokeWidth: 1.001 })];
    expect([...copiesAmong([first, back, apart])]).toEqual([back, apart]);
  });

  it.each<[string, () => Partial<paper.Path>]>([
    ["another colour", () => ({ strokeColor: new paper.Color("#d00000") })],
    ["other dashes", () => ({ dashArray: [8, 4] })],
    ["another width", () => ({ strokeWidth: 3 })],
    ["another pattern layer", () => ({ data: { layer: "size-10" } })],
  ])("aren't copies with %s: they can be another size", (_name, look) => {
    expect(copiesAmong([line(side), line(side, look())]).size).toBe(0);
  });

  it("aren't copies when they only start and end at the same places", () => {
    expect(copiesAmong([line(side), line([P(0, 0), P(300, -20), P(600, 0)])]).size).toBe(0);
  });

  it("leave the one that's marked as the cutting line", () => {
    const [plain, marked] = [line(side), line(side, { data: { isCuttingLine: true } })];
    expect([...copiesAmong([plain, marked])]).toEqual([plain]);
    expect([...copiesAmong([marked, plain])]).toEqual([plain]);
  });

  /** A skirt drawn as four lines, each of them `times` over, the last ones in a group. */
  function skirt(times: number) {
    const corners = [P(100, 100), P(700, 100), P(700, 1000), P(100, 1000), P(100, 100)];
    const piece = new scope.Layer({ name: "Skirt" });
    for (let n = 0; n < times; n++) {
      const lines = [0, 1, 2, 3].map((i) => line([corners[i], corners[i + 1]], { strokeColor: new paper.Color("black") }));
      if (n === times - 1) new scope.Group({ children: lines, parent: piece });
      else piece.addChildren(lines);
    }
    Engine.settings.activeLayerName = piece.name;
    return piece;
  }
  const altered = () => scope.project.layers.find((l) => l.name === "Skirt (Altered)")!;

  it.each([1, 2, 4])("are altered as one: a dart leaves no old seam across it (drawn %s times)", (times) => {
    const piece = skirt(times);
    AlterEngine.startAlteration("dart");
    AlterEngine.openDefinition()!.moveHandle!("seam", P(400, 100));
    AlterEngine.openDefinition()!.moveHandle!("point", P(400, 400));
    AlterEngine.alterState.spreadAmount = 1;
    AlterEngine.refreshAlteration();
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();
    // Between the dart's legs, the only line near the old seam is the cap, which isn't on it.
    const across = linesOf(altered()).filter((l) => l.getNearestPoint(P(400, 100)).getDistance(P(400, 100)) < 0.5);
    expect(across).toHaveLength(0);
    expect(outlineOf(altered())!.bounds.height).toBeGreaterThan(899);
    // The piece as it was still has all of them.
    expect(linesOf(piece)).toHaveLength(4 * times);
  });

  it("don't lose the cutting line once the piece is shortened", () => {
    skirt(3);
    AlterEngine.startAlteration("slash_spread", "lengthen");
    AlterEngine.alterState.spreadAmount = 1;
    AlterEngine.alterState.spreadDirection = "remove";
    AlterEngine.refreshAlteration();
    AlterEngine.commitAlteration();
    expect(outlineOf(altered())!.bounds.height).toBeCloseTo(900 - 96, 0);
    expect(outlineOf(altered())!.bounds.width).toBeCloseTo(600, 0);
  });
});
