import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import { withoutCleanUpDraft } from "@/lib/clean-up-draft";
import { readPatternBlock } from "@/lib/pattern-block";
import { CLEAN_UP_DRAFT_LAYER } from "@/lib/pattern-layers";
import { state } from "@/state";
import { placePatternSvg } from "@/views/project/place-pattern";
import * as AlterEngine from "./alter-engine";
import { cancelJoiningPieces, isJoiningPieces, startJoiningPieces } from "./join-pieces";
import { closeFindPiecesWizard, isFindPiecesWizardActive, openFindPiecesWizard } from "./find-pieces";
import { deletePieceLayer } from "./delete";
import * as Engine from "./engine";
import { planCleanUp } from "./engine/clean-up";
import { importInitialSvg } from "./import-initial";

vi.mock("@/worker/svg-processor", async (original) => ({ ...(await original<typeof import("@/worker/svg-processor")>()), inlineStyles: (svg: string) => svg }));

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dom", async (original) => ({ ...(await original<typeof import("@/lib/dom")>()), showToast: toast }));

describe("an unfinished clean-up", () => {
  let scope: paper.PaperScope;
  const isLine = (i: paper.Item) => i.className === "Path" && !i.data?.isHelper;
  const pieceNamed = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const pieces = () => Engine.getPatternLayers();
  const drafts = () => pieces().flatMap((l) => l.getItems({ match: (i: paper.Item) => i.data?.layer === CLEAN_UP_DRAFT_LAYER }));
  /** Every line there is, on which layer, by its size and where it is in its piece: in the pattern and in its old lines. */
  const everyLine = () =>
    pieces().map((l) => {
      const lines = l.getItems({ match: (i: paper.Item) => isLine(i) && i.data?.layer !== CLEAN_UP_DRAFT_LAYER }) as paper.Path[];
      const all = lines.map((i) => i.bounds).reduce((a, b) => a.unite(b));
      return [
        l.name,
        lines
          .map((i) => [Engine.isOriginalLine(i) ? "old" : (Engine.settings.patternLayers!.find((s) => s.id === i.data?.layer)?.name ?? "all"), i.closed, i.bounds.x - all.x, i.bounds.y - all.y, i.bounds.width, i.bounds.height, i.length].map((v) => (typeof v === "number" ? Math.round(v) || 0 : v)).join(" "))
          .sort(),
      ];
    });

  const line = (d: string, layer: string | null, style: object = {}) => {
    const path = new scope.Path(d);
    path.set({ strokeColor: new scope.Color(0, 0, 0), strokeWidth: 1, data: layer ? { layer } : {}, ...style });
    return path;
  };
  /** A piece in two sizes, with a flap on its hem that's in the first size's outline until its bottom is left out. Told apart by their dashes, without layers. */
  const drawPiece = (name: string, x: number, dashed: boolean) => {
    const layer = new scope.Layer({ name });
    for (const [i, size] of ["a", "b"].entries()) {
      const [l, r, t, b] = [x - 10 * i, x + 400 + 10 * i, 100 - 10 * i, 700 + 10 * i];
      const draw = (d: string) => (dashed ? line(d, null, { dashArray: i ? [14, 3] : [6, 4] }) : line(d, size));
      draw(`M${r} ${t}H${l}V${b}`);
      draw(`M${l} ${b}H${r}V${t}`);
      if (!i) draw(`M${l} ${b}V${b + 80}H${r}V${b}`);
    }
    return layer;
  };
  const draw = (dashed = false) => {
    if (!dashed) Engine.settings.patternLayers = [{ id: "a", name: "8", visible: true }, { id: "b", name: "10", visible: true }];
    drawPiece("Front", 100, dashed);
    drawPiece("Back", 700, dashed).activate();
    Engine.settings.activeLayerName = "Front";
    if (dashed) Engine.updateStyleSizes();
  };

  const start = () => Engine.draftCleanUp(planCleanUp());
  /** Leaves out the line at a point, or puts it back, as a tap does. */
  const tapLine = (x: number, y: number) => {
    const lines = Engine.cleanUpLineAt({ x, y }, 5)!;
    const putBack = Engine.linesLeftOut().some((l) => lines.includes(String(l.id)));
    Engine.findCleanUp((plan) => Engine.draftCleanUp(plan!), { lines, putBack });
  };
  const listed = () => Engine.cleanUpPieces().map((p) => [p.name, p.outlines.map((o) => [o.state, Math.round(o.line!.bounds.width), Math.round(o.line!.bounds.height)])]);
  const reopen = async () => {
    const svg = Engine.exportSVG();
    state.currentSvg = svg;
    await Engine.loadSettings("test.svg");
    Engine.settings.curvesRefitted = true;
    await importInitialSvg(svg, "test.svg", { onRasterLoad: () => {}, onOpened: () => {} });
  };

  beforeEach(() => {
    toast.mockClear();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 1000));
    Engine.setPaperScope(scope);
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    cancelJoiningPieces();
    closeFindPiecesWizard();
    Engine.forgetCleanUp();
    scope.project.clear();
    state.currentSvg = null;
  });

  describe.each([["with sizes on layers", false], ["with sizes told apart by dashes", true]])("%s", (_, dashed) => {
    const halfway = () => {
      start();
      Engine.toggleCleanUpPiece(Engine.cleanUpPieces().find((p) => p.name === "Back")!.id);
      tapLine(300, 780);
    };

    it("comes back when it's saved and opened again, and applies the same", async () => {
      draw(dashed);
      halfway();
      const before = listed();
      expect(before.find(([name]) => name === "Front")![1]).toContainEqual(["drawn", 400, 600]);
      const layers = Engine.settings.patternLayers!.length;
      Engine.applyCleanUp();
      const applied = everyLine();

      scope.project.clear();
      Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
      draw(dashed);
      halfway();
      const draft = Engine.settings.cleanUp;
      await reopen();
      expect(Engine.settings.cleanUp).toEqual(draft);
      expect(listed()).toEqual(before);
      expect(Engine.linesLeftOut()).toHaveLength(1);
      expect(Engine.settings.patternLayers).toHaveLength(layers);
      expect(drafts().every((i) => !i.visible && i.locked && !i.strokeColor && !i.fillColor)).toBe(true);
      Engine.applyCleanUp();
      expect(everyLine()).toEqual(applied);
      expect(drafts()).toHaveLength(0);
    });

    it("can be gone on with after it's opened again: a line put back, and another left out", async () => {
      draw(dashed);
      const kept = () => [listed(), Engine.linesLeftOut().length];
      start();
      const before = kept();
      tapLine(300, 780);
      const without = kept();
      await reopen();
      // It's opened from its drawing's corner.
      const { x, y } = Engine.linesLeftOut()[0].bounds.bottomCenter;
      tapLine(x, y);
      expect(kept()).toEqual(before);
      tapLine(x, y);
      expect(kept()).toEqual(without);
    });
  });

  it("leaves the pattern as it was when it's dropped, and adds no layer to its list", () => {
    draw();
    const before = scope.project.exportJSON();
    start();
    tapLine(300, 780);
    expect(drafts().length).toBeGreaterThan(0);
    expect(Engine.settings.patternLayers).toHaveLength(2);
    Engine.dropDraft();
    expect(scope.project.exportJSON()).toBe(before);
    expect(Engine.settings.cleanUp).toBeNull();
  });

  it("isn't in what's projected, or in a file to share", () => {
    draw();
    const without = Engine.exportSVG();
    start();
    const saved = Engine.exportSVG();
    expect(saved).toContain(CLEAN_UP_DRAFT_LAYER);
    // As big as it was.
    expect(saved.match(/viewBox="[^"]*"/)![0]).toBe(without.match(/viewBox="[^"]*"/)![0]);

    const shown = (svg: string) => {
      const host = document.createElement("div");
      const { layers, pieces, dimensions } = placePatternSvg(svg, host, "in");
      const off = layers.filter((l) => !l.visible).map((l) => l.id);
      const hidden = (e: Element) => off.includes(e.closest("[data-layer]")?.getAttribute("data-layer") ?? "");
      return { layers: layers.filter((l) => l.visible), pieces, dimensions, lines: [...host.querySelectorAll("path")].filter((p) => !hidden(p)).map((p) => p.getAttribute("d")) };
    };
    expect(shown(saved)).toEqual(shown(without));
    expect(placePatternSvg(saved, document.createElement("div"), "in").layers.find((l) => l.id === CLEAN_UP_DRAFT_LAYER)?.visible).toBe(false);

    const shared = withoutCleanUpDraft(saved);
    expect(shared).not.toContain(CLEAN_UP_DRAFT_LAYER);
    expect(shared).not.toContain("cleanUp");
    expect(readPatternBlock(shared)).toEqual(readPatternBlock(without));
    expect(shown(shared)).toEqual(shown(without));
    // The pattern without one isn't written out again.
    expect(withoutCleanUpDraft(without)).toBe(without);
  });

  it.each<[string, () => void]>([
    ["moved", () => Engine.translateLayerItems(pieceNamed("Front"), new paper.Point(130, 40))],
    ["turned", () => Engine.rotateLayerItems(pieceNamed("Front"), 90)],
    ["flipped", () => Engine.flipHorizontal()],
  ])("goes along with a piece that's %s", (_, move) => {
    draw();
    pieceNamed("Front").activate();
    move();
    start();
    Engine.applyCleanUp();
    const after = everyLine();
    scope.project.clear();
    draw();
    pieceNamed("Front").activate();
    start();
    move();
    Engine.applyCleanUp();
    expect(everyLine()).toEqual(after);
  });

  it("isn't copied with a piece", () => {
    draw();
    start();
    const count = drafts().length;
    pieceNamed("Front").activate();
    Engine.setPiecePicked(true);
    Engine.duplicateSelection();
    Engine.setPiecePicked(false);
    expect(pieces()).toHaveLength(3);
    expect(drafts()).toHaveLength(count);
    expect(Engine.hasHeldLines(pieces().find((l) => !["Front", "Back"].includes(l.name))!)).toBe(false);
  });

  it("goes when the pattern comes back without all of its lines", async () => {
    draw();
    start();
    (pieceNamed("Front").getItem({ match: (i: paper.Item) => Engine.isHeldLine(i) }) as paper.Item).remove();
    await reopen();
    expect(Engine.settings.cleanUp).toBeNull();
    expect(drafts()).toHaveLength(0);
    expect(scope.project.getItem({ match: (i: paper.Item) => i.data?.cleanUpLine !== undefined })).toBeNull();
  });

  describe("makes these wait until it's applied or cancelled", () => {
    beforeEach(() => {
      draw();
      pieceNamed("Front").activate();
    });
    it.each<[string, () => void, () => boolean]>([
      ["an alteration", () => AlterEngine.startAlteration("tummy_adjustment"), () => AlterEngine.alterState.mode !== "none"],
      ["Split", () => openFindPiecesWizard(), () => isFindPiecesWizardActive()],
      ["Join", () => startJoiningPieces(pieceNamed("Front")), () => isJoiningPieces()],
      ["deleting a piece", () => deletePieceLayer(pieceNamed("Front")), () => !pieceNamed("Front")],
    ])("%s", (_, go, went) => {
      start();
      go();
      expect(went()).toBe(false);
      expect(toast.mock.calls.map(([said]) => said)).toEqual(["Apply or cancel Clean up first. It's in Layers."]);
      Engine.dropDraft();
      go();
      expect(went()).toBe(true);
    });

    it("picking one of its lines, but not one it isn't about", () => {
      const own = line("M200 300H400", "a");
      pieceNamed("Front").addChild(own);
      start();
      Engine.settings.activeTool = "select";
      const box = new scope.Path.Rectangle({ from: [50, 50], to: [1200, 900], insert: false });
      box.data = { isBox: true };
      expect(Engine.selectItemsInPath(box)).toEqual([own]);
    });
  });
});
