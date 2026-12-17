import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import type { FishEyeDartSettings } from "./types";

/** A dress back 10" wide (96 to the inch), its waist seam along the top at y = 100, from x = 100 to 1060. */
describe("A fish-eye dart", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const P = (x: number, y: number) => new paper.Point(x, y);
  const working = () => scope.project.layers.find((l) => l.name === alter.alteredLayerName)!;
  const outline = () =>
    (working().getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper && !i.data?.isDartLegs }) as paper.Path[]).sort(
      (a, b) => b.bounds.area - a.bounds.area
    )[0];
  const marked = () => working().getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[];
  const def = () => AlterEngine.openDefinition()!;

  /** A fish-eye from (580, top) to (580, 500), 1" wide. */
  function fishEye(top: number) {
    const piece = new scope.Layer({ name: "Dress back" });
    piece.activate();
    new scope.Path({ segments: [[100, 100], [1060, 100], [1060, 1060], [100, 1060]], closed: true, strokeColor: "black", parent: piece });
    Engine.settings.activeLayerName = "Dress back";
    AlterEngine.startAlteration("dart", "fishEye");
    def().moveHandle!("end0", P(580, top));
    def().moveHandle!("end1", P(580, 500));
    alter.spreadAmount = 1;
    AlterEngine.refreshAlteration();
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    AlterEngine.setSeamAllowanceUnit("in");
    AlterEngine.setSeamAllowance("0");
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("starts up and down the middle of the piece, and isn't made until it has a width", () => {
    const piece = new scope.Layer({ name: "Dress back" });
    piece.activate();
    new scope.Path({ segments: [[100, 100], [1060, 100], [1060, 1060], [100, 1060]], closed: true, strokeColor: "black", parent: piece });
    Engine.settings.activeLayerName = "Dress back";
    AlterEngine.startAlteration("dart", "fishEye");
    expect(AlterEngine.dartKind()).toBe("fishEye");
    const handles = Object.fromEntries(def().handles!().map((h) => [h.key, h.point.round()]));
    expect(handles).toEqual({ end0: P(580, 340), end1: P(580, 820) });
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("is a diamond inside the piece, as wide as asked in the middle, with a handle there for its width", () => {
    fishEye(200);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const [diamond] = marked();
    expect(diamond.closed).toBe(true);
    expect(diamond.segments.map((s) => s.point.round())).toEqual([P(580, 200), P(532, 350), P(580, 500), P(628, 350)]);
    // The cutting line isn't changed.
    expect(outline().segments).toHaveLength(4);
    def().moveHandle!("width", P(580 + 72, 350));
    expect(alter.spreadAmount).toBeCloseTo(1.5);
  });

  it("is a dart from the waist seam where it crosses it, with its legs where the diamond meets the seam and a cap", () => {
    fishEye(40);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const [legs] = marked();
    expect(legs.closed).toBe(false);
    const [a, tip, b] = legs.segments.map((s) => s.point);
    expect(tip.round()).toEqual(P(580, 500));
    // The diamond's sides cross the waist 12.5 either side of the middle (they run from 48 out at y = 270 to 0 at y = 40).
    expect(a.y).toBeCloseTo(100);
    expect(b.y).toBeCloseTo(100);
    expect(Math.abs(a.x - 580)).toBeCloseTo(48 * (60 / 230), 6);
    expect(Math.abs(b.x - 580)).toBeCloseTo(48 * (60 / 230), 6);
    // The cap stands out of the waist between them, a little: the dart is narrow for its length.
    expect(outline().segments.some((s) => s.point.y < 99.9 && Math.abs(s.point.x - 580) < 1)).toBe(true);
  });

  it("can't be made with both ends off the piece, or running off its side", () => {
    fishEye(40);
    def().moveHandle!("end1", P(580, 60));
    expect(AlterEngine.isAlterationReady()).toBe(false);
    def().moveHandle!("end0", P(1040, 200));
    def().moveHandle!("end1", P(1040, 500));
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });

  it("is saved as a fish-eye, and opens again as one", () => {
    fishEye(200);
    AlterEngine.commitAlteration();
    const piece = scope.project.layers.find((l) => l.name === "Dress back (Altered)")!;
    const saved = AlterEngine.settingsOf(AlterEngine.alterationSteps(piece)[0]) as FishEyeDartSettings;
    expect(saved).toMatchObject({ kind: "fishEye", ends: [{ x: 580, y: 200 }, { x: 580, y: 500 }], width: 1 });
    AlterEngine.changeStep(piece, 0);
    expect(AlterEngine.dartKind()).toBe("fishEye");
    expect(marked()[0].closed).toBe(true);
  });
});
