import { afterEach, beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { outlineOf } from "./dart-geometry";
import type { AlterMode } from "./types";

const P = (x: number, y: number) => new paper.Point(x, y);

/** Some patterns draw a piece's cutting line and the lines inside it as one compound shape. Every alteration has to do the same to it as to a plain line. */
describe("a cutting line that's part of a compound shape", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const def = () => AlterEngine.openDefinition()!;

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

  const BODICE = "M0 0 L960 0 L960 1920 L0 1920 Z";
  const SLEEVE = "M0 500 C160 470 170 390 240 300 C310 210 380 0 600 0 C820 0 890 210 960 300 C1030 390 1040 470 1200 500 L1000 2000 L200 2000 Z";
  const POCKET = "M400 1500 L500 1500 L500 1600 L400 1600 Z";

  /** Alters the piece drawn as one compound shape or as separate lines, and gives its new cutting line and the colours on it. */
  function altered(outline: string, isCompound: boolean, mode: AlterMode, preset: string | undefined, set: () => void) {
    const layer = new scope.Layer({ name: "Piece" });
    const data = { layer: "12" };
    if (isCompound) new scope.CompoundPath({ pathData: `${outline} ${POCKET}`, strokeColor: "#ff0000", strokeWidth: 2, parent: layer, data });
    else for (const pathData of [outline, POCKET]) new scope.Path({ pathData, strokeColor: "#ff0000", strokeWidth: 2, parent: layer, data });
    Engine.settings.activeLayerName = "Piece";
    AlterEngine.startAlteration(mode, preset);
    set();
    AlterEngine.refreshAlteration();
    expect(AlterEngine.isAlterationReady()).toBe(true);
    const name = alter.alteredLayerName;
    AlterEngine.commitAlteration();
    const made = scope.project.layers.filter((l) => l.visible && l.name !== "Piece" && l.children.length > 0 && l.name.startsWith(name!.slice(0, 5)));
    const result = made.map((l) => ({
      area: Math.round(Math.abs(outlineOf(l)!.area)),
      length: Math.round(outlineOf(l)!.length),
      lines: l.getItems({ class: scope.Path, match: (i: paper.Item) => !i.data?.isHelper }).filter((i) => (i as paper.Path).length > 1).length,
      colours: [...new Set(l.getItems({ match: (i: paper.Item) => (i.className === "Path" || i.className === "CompoundPath") && i.parent.className !== "CompoundPath" }).map((i) => i.strokeColor?.toCSS(true)))],
    }));
    scope.project.clear();
    return result;
  }

  const amount = (inches: number) => {
    alter.spreadAmount = inches;
    alter.spreadUnit = "in";
  };
  const marks = (at: Record<string, paper.Point>) => Object.entries(at).forEach(([key, pt]) => def().moveHandle!(key, pt));
  const sleeve = { cap: P(600, 0), left: P(0, 500), right: P(1200, 500), hem: P(600, 2000) };

  const cases: [string, string, AlterMode, string | undefined, () => void][] = [
    ["a new dart", BODICE, "dart", undefined, () => (marks({ seam: P(480, 0), point: P(480, 400) }), amount(1))],
    ["a wedge moved", BODICE, "dart", "wedge", () => (marks({ apex: P(480, 900), source: P(480, 0), target: P(960, 900) }), amount(1))],
    ["a fish-eye", BODICE, "dart", "fishEye", () => (marks({ end0: P(480, 300), end1: P(480, 900) }), amount(1))],
    ["a fish-eye across the seam", BODICE, "dart", "fishEye", () => (marks({ end0: P(480, -200), end1: P(480, 500) }), amount(1))],
    ["the bicep", SLEEVE, "bicep_adjustment", undefined, () => (marks(sleeve), amount(1))],
    ["the sleeve cap", SLEEVE, "cap_fit", undefined, () => (marks(sleeve), amount(0.5))],
  ];
  for (const [name, outline, mode, preset, set] of cases) {
    it(`${name}: the same as on a plain line, in its colour`, () => {
      const plain = altered(outline, false, mode, preset, set);
      const compound = altered(outline, true, mode, preset, set);
      expect(plain).toHaveLength(1);
      expect(compound).toEqual(plain);
      expect(compound[0].colours).toEqual(["#ff0000"]);
    });
  }
});
