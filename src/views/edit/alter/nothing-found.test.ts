import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

/**
 * Patterns the app can't read: whatever it doesn't find, an alteration never opens on a blank screen.
 * It shows marks to drag, or says what to do. This goes through every alteration there is, so a new
 * one is covered without being added here.
 */
describe("When nothing's found on a piece", () => {
  let scope: paper.PaperScope;

  /** Lines that don't go round a piece, with no darts, corners, sizes or notches to go by. */
  function looseLines() {
    const piece = new scope.Layer({ name: "Piece" });
    piece.activate();
    new scope.Path({ segments: [[100, 100], [600, 100]], strokeColor: "black", parent: piece });
    new scope.Path({ segments: [[800, 300], [780, 900]], strokeColor: "black", parent: piece });
    new scope.Path({ segments: [[100, 1000], [500, 1100]], strokeColor: "black", parent: piece });
  }
  /** A cutting line with no corners. */
  function round() {
    const piece = new scope.Layer({ name: "Piece" });
    piece.activate();
    new scope.Path.Circle({ center: [500, 500], radius: 400, strokeColor: "black", parent: piece });
  }

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  const starts = AlterEngine.alterationIds()
    .flatMap((id) => (id === "dart" ? [undefined, "change", "move", "fishEye"] : [undefined]).map((preset) => ({ id, preset })));

  for (const [kind, draw] of [["loose lines", looseLines], ["a round outline", round]] as const) {
    it.each(starts)(`$id $preset shows marks or a message on ${kind}`, ({ id, preset }) => {
      draw();
      Engine.settings.activeLayerName = "Piece";
      AlterEngine.startAlteration(id, preset);
      expect(AlterEngine.alterState.mode).toBe(id);
      const drawn = AlterEngine.alterState.helperGroup?.children.length ?? 0;
      // Grading and choosing cut lines say it in their toolbars.
      expect(drawn > 0 || (id === "blend_sizes" && !!AlterEngine.blendProblem()) || (id === "cut_lines" && !AlterEngine.foundCutLines())).toBe(true);
    });
  }

  it.each(starts.filter(({ id }) => ["dart", "tummy_adjustment", "cap_fit", "bicep_adjustment", "cut_lines"].includes(id)))("$id $preset says there's no cutting line", ({ id, preset }) => {
    looseLines();
    Engine.settings.activeLayerName = "Piece";
    AlterEngine.startAlteration(id, preset);
    const said = AlterEngine.alterState.helperGroup!.children.filter((c) => c.className === "PointText").map((c) => (c as paper.PointText).content);
    expect(said.some((s) => s.includes("cutting line"))).toBe(true);
    expect(AlterEngine.isAlterationReady()).toBe(false);
  });
});
