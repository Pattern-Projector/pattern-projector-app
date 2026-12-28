import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { ORIGINAL_LINES_LAYER } from "@/lib/pattern-layers";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";
import { planCleanUp } from "./engine/clean-up";
import { cleanUpOutlines as cleanUp } from "./engine/clean-up.testing";
import { importInitialSvg } from "./import-initial";
import { drawDashesAsFilled } from "./engine/filled-dashes.testing";

vi.mock("@/worker/svg-processor", () => ({ inlineStyles: (svg: string) => svg }));

/** Plans and applies it, for all the sizes or as if only the ones on these layers could be drawn again. */
function cleanUpOutlines({ sizes }: { sizes?: string[] } = {}) {
  const plan = planCleanUp();
  for (const o of plan.layers.flatMap((l) => l.pieces).flatMap((p) => p.outlines)) if (sizes && !sizes.includes(plan.sizes[o.outline.size].layer!)) o.clean = null;
  return cleanUp(plan);
}

describe("cleaning up a pattern's outlines", () => {
  let scope: paper.PaperScope;
  let front: paper.Layer;

  const isLine = (i: paper.Item) => i.className === "Path" && !i.data?.isHelper;
  const pieceNamed = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  /** The piece's own lines, and its old outlines. */
  const lines = (piece = pieceNamed("Front")) => (piece.getItems({ match: (i: paper.Item) => isLine(i) && !Engine.isOriginalLine(i) }) as paper.Path[]);
  const originals = (piece = pieceNamed("Front")) => (piece.getItems({ match: (i: paper.Item) => isLine(i) && Engine.isOriginalLine(i) }) as paper.Path[]);
  const onLayer = (id: string, piece = pieceNamed("Front")) => lines(piece).filter((l) => l.data.layer === id);
  const originalLayer = () => Engine.settings.patternLayers!.find((l) => l.id === ORIGINAL_LINES_LAYER)!;
  const roundBox = (b: paper.Rectangle) => [b.x, b.y, b.width, b.height].map(Math.round);
  const boxOf = (items: paper.Item[]) => items.map((i) => i.bounds).reduce((a, b) => a.unite(b));

  const line = (d: string, data: object = {}, style: object = {}) => {
    const path = new scope.Path(d);
    path.set({ strokeColor: "black", strokeWidth: 1, strokeScaling: false, ...style });
    path.data = data;
    return path;
  };
  /** Three sizes, each drawn as two lines, with a lengthen line across. The hem's drawn once. */
  const drawSizes = (x = 0) =>
    ["a", "b", "c"].forEach((id, i) => {
      const [l, r, t] = [x + 100 - 10 * i, x + 500 + 10 * i, 100 - 10 * i];
      line(`M${l} 700V${t}H${x + 300}`, { layer: id }, { dashArray: [12, 6] });
      line(`M${x + 300} ${t}H${r}V700`, { layer: id }, { dashArray: [12, 6] });
      line(`M${l} 400H${r}`, { layer: id });
    });
  const hem = (x = 0) => line(`M${x + 80} 700H${x + 520}`);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 1000));
    Engine.setPaperScope(scope);
    front = new scope.Layer({ name: "Front" });
    front.activate();
    Engine.settings.activeLayerName = "Front";
    Engine.settings.patternLayers = [["a", "8"], ["b", "10"], ["c", "12"]].map(([id, name]) => ({ id, name, visible: true }));
  });
  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  describe("dashes drawn as filled shapes", () => {
    const fills = () => scope.project.getItems({ match: (i: paper.Item) => !!i.fillColor && !i.strokeColor && !i.data?.isHelper });
    /** Three sizes with no layers, each in dashes of its own, all of them shapes. */
    const drawFilledSizes = () => {
      Engine.settings.patternLayers = [];
      [[12, 6], [24, 4], [4, 4]].forEach((dashArray, i) => line(`M${100 - 10 * i} 700V${100 - 10 * i}H${500 + 10 * i}V${700 + 10 * i}H${100 - 10 * i}Z`, {}, { dashArray: dashArray.map((n) => n * 0.75) }));
      return drawDashesAsFilled(scope);
    };

    it("gives each size a solid line on a layer of its own, and keeps the shapes as original lines", () => {
      const count = drawFilledSizes();
      expect(count).toBeGreaterThan(200);
      expect(cleanUpOutlines().cleaned).toEqual([{ piece: "Front", sizes: 3, widestGap: expect.any(Number) }]);
      const sizes = Engine.settings.patternLayers!.filter((l) => l.id !== ORIGINAL_LINES_LAYER);
      expect(sizes.map((l) => l.name)).toEqual(["Size 1", "Size 2", "Size 3"]);
      sizes.forEach(({ id }, i) => {
        const [outline, ...others] = onLayer(id);
        expect(others).toEqual([]);
        expect(outline.closed && !outline.dashArray?.length && !outline.fillColor).toBe(true);
        expect(roundBox(outline.bounds)).toEqual([100 - 10 * i, 100 - 10 * i, 400 + 20 * i, 600 + 20 * i]);
      });
      expect(fills()).toHaveLength(count);
      expect(fills().every(Engine.isOriginalLine)).toBe(true);
      expect(Engine.newSizeChoices()).toHaveLength(2);
    });

    it("changes nothing until it's applied, and Cancel leaves the shapes as they were", () => {
      drawFilledSizes();
      const before = front.exportJSON();
      const plan = planCleanUp();
      expect(front.exportJSON()).toBe(before);
      Engine.draftCleanUp(plan);
      expect(Engine.isHeldLine(fills()[0])).toBe(true);
      expect(lines().every((l) => !!l.fillColor || !l.visible)).toBe(true);
      Engine.dropDraft();
      expect(front.exportJSON()).toBe(before);
    });

    it("can be applied after the pattern's closed and opened again", () => {
      drawFilledSizes();
      Engine.draftCleanUp(planCleanUp());
      const saved = front.exportJSON();
      front.removeChildren();
      front.importJSON(saved);
      Engine.checkCleanUpDraft();
      expect(Engine.settings.cleanUp).not.toBeNull();
      expect(Engine.applyCleanUp().cleaned).toHaveLength(1);
      expect(lines().filter((l) => l.closed && l.data.cleanedUp)).toHaveLength(3);
    });

    it("reads dashes drawn in one go, and leaves what else is in with them", () => {
      drawFilledSizes();
      const arrow = new scope.Path("M250 400H290L270 430Z");
      new scope.CompoundPath({ children: [...(fills() as paper.Path[]), arrow], fillColor: "black" });
      expect(cleanUpOutlines().cleaned[0].sizes).toBe(3);
      const left = front.getItems({ match: (i: paper.Item) => i.className === "CompoundPath" && !Engine.isOriginalLine(i) });
      expect(left).toHaveLength(1);
      expect(roundBox(left[0].bounds)).toEqual([250, 400, 40, 30]);
    });
  });

  it("puts one solid closed line on each size's layer, and the old lines on a hidden one", () => {
    drawSizes();
    hem();
    expect(cleanUpOutlines()).toEqual({ cleaned: [{ piece: "Front", sizes: 3, widestGap: 0 }], unclosed: [], skipped: [] });

    for (const [i, id] of ["a", "b", "c"].entries()) {
      const closed = onLayer(id).filter((l) => l.closed);
      expect(closed).toHaveLength(1);
      expect(closed[0].dashArray).toEqual([]);
      expect(roundBox(closed[0].bounds)).toEqual([100 - 10 * i, 100 - 10 * i, 400 + 20 * i, 600 + 10 * i]);
      // The lengthen line's still there, as it was.
      expect(onLayer(id).filter((l) => !l.closed).map((l) => Math.round(l.length))).toEqual([400 + 20 * i]);
    }
    expect(originals()).toHaveLength(7);
    expect(originals().every((l) => !Engine.isItemShown(l))).toBe(true);
    expect(originalLayer()).toMatchObject({ name: "Original lines", visible: false });
  });

  it("keeps a dart drawn in the same line as a side", () => {
    line("M300 100H500V700H100", { layer: "a" });
    line("M80 700V80H520V700H80", { layer: "b" }, { dashArray: [12, 6] });
    const side = new scope.CompoundPath("M100 700V100H300M100 550L250 500L100 450");
    side.set({ strokeColor: "black", strokeWidth: 1, data: { layer: "a" } });
    cleanUpOutlines();
    expect(onLayer("a").filter((l) => !l.closed).map((l) => Math.round(l.length))).toEqual([316]);
  });

  it("says when a piece has lines of a size that wasn't found", () => {
    drawSizes();
    hem();
    const missed = () => {
      Engine.draftCleanUp(Engine.planCleanUp());
      return Engine.cleanUpPieces().map((p) => p.missed);
    };
    expect(missed()).toEqual([false]);
    Engine.dropDraft();
    Engine.settings.patternLayers![1].name = "Info";
    expect(missed()).toEqual([true]);
  });

  it("leaves a size alone when its outline can't be followed", () => {
    line("M300 100H500V700H100", { layer: "a" });
    line("M80 700V80H520V700H80", { layer: "b" }, { dashArray: [12, 6] });
    // The side turns off into a dart, and the rest of it is another line.
    line("M100 700V550L250 500", { layer: "a" });
    line("M100 550V100H300", { layer: "a" });
    expect(cleanUpOutlines()).toMatchObject({ cleaned: [{ sizes: 1 }], unclosed: [{ piece: "Front", sizes: ["8"] }] });
    expect(onLayer("a")).toHaveLength(3);
  });

  it("cleans only the sizes it can, and leaves a line the others share", () => {
    drawSizes();
    hem();
    cleanUpOutlines({ sizes: ["b"] });
    expect(onLayer("b").filter((l) => l.closed)).toHaveLength(1);
    expect(onLayer("a").some((l) => l.closed)).toBe(false);
    expect(lines().filter((l) => !l.data.layer)).toHaveLength(1);
    expect(originals()).toHaveLength(2);

    // The rest, later: the shared hem goes now.
    expect(cleanUpOutlines().cleaned).toEqual([{ piece: "Front", sizes: 2, widestGap: 0 }]);
    expect(lines().filter((l) => !l.data.layer)).toHaveLength(0);
    expect(lines().filter((l) => l.closed)).toHaveLength(3);
    expect(originals()).toHaveLength(7);
  });

  it("changes nothing the second time", () => {
    drawSizes();
    hem();
    cleanUpOutlines();
    const before = front.exportJSON();
    expect(cleanUpOutlines()).toEqual({ cleaned: [], unclosed: [], skipped: [] });
    expect(front.exportJSON()).toBe(before);
    expect(Engine.settings.patternLayers!.filter((l) => l.id === ORIGINAL_LINES_LAYER)).toHaveLength(1);
  });

  it("leaves a pattern alone when its outlines are clean already, with no layer added", () => {
    new scope.Path.Rectangle({ point: [100, 100], size: [400, 600], strokeColor: "black", data: { layer: "a" } });
    new scope.Path.Rectangle({ point: [80, 80], size: [440, 640], strokeColor: "black", data: { layer: "b" } });
    expect(cleanUpOutlines().cleaned).toEqual([]);
    expect(originalLayer()).toBeUndefined();
  });

  it("does a pattern with one size, and its old lines aren't taken for another", () => {
    Engine.settings.patternLayers = [];
    line("M100 100H500V700");
    line("M500 700H100V100");
    line("M100 400H500");
    expect(cleanUpOutlines().cleaned).toHaveLength(1);
    expect(lines().map((l) => l.closed).sort()).toEqual([false, true]);
    expect(originals()).toHaveLength(2);
    expect(cleanUpOutlines().cleaned).toEqual([]);
  });

  it("gives sizes told apart by their dashes a layer each, and can still tell them apart", () => {
    Engine.settings.patternLayers = [];
    [[6, 4], [14, 3], [2, 9]].forEach((dashArray, i) => {
      line(`M${100 - 20 * i} 700V${100 - 20 * i}H${500 + 20 * i}`, {}, { dashArray });
      line(`M${500 + 20 * i} ${100 - 20 * i}V${700}H${100 - 20 * i}`, {}, { dashArray });
    });
    expect(cleanUpOutlines().cleaned).toEqual([{ piece: "Front", sizes: 3, widestGap: 0 }]);
    expect(Engine.settings.patternLayers!.map((l) => l.name)).toEqual(["Size 1", "Size 2", "Size 3", "Original lines"]);
    expect(Engine.newSizeChoices().map((s) => s.name)).toEqual(["Size 0", "Size 4"]);
  });

  it("can grade and split sizes told apart by their dashes after only one is cleaned up", () => {
    Engine.settings.patternLayers = [];
    [[6, 4], [14, 3], [2, 9]].forEach((dashArray, i) => {
      line(`M${100 - 20 * i} 700V${100 - 20 * i}H${500 + 20 * i}`, {}, { dashArray });
      line(`M${500 + 20 * i} ${100 - 20 * i}V700H${100 - 20 * i}`, {}, { dashArray });
    });
    Engine.giveStyleSizesLayers();
    const [size] = Engine.settings.patternLayers!;
    expect(cleanUpOutlines({ sizes: [size.id] }).cleaned).toEqual([{ piece: "Front", sizes: 1, widestGap: 0 }]);
    expect(Engine.sizeOutlinesOf(front)[0].outlines).toHaveLength(3);
    expect(Engine.addGradedSize({ dir: 1, name: "Size 4" })).toEqual({ graded: 1, failed: [] });
    const pieces = Engine.applyPieceDetectionPlan(Engine.runPieceDetection()).filter((l) => l.name !== "Leftovers");
    expect(pieces).toHaveLength(1);
    expect(originals(pieces[0])).toHaveLength(2);
  });

  it("says which sizes couldn't be closed, and leaves their lines", () => {
    drawSizes();
    hem();
    onLayer("b").filter((l) => l.dashArray.length > 0)[1].remove();
    const result = cleanUpOutlines();
    expect(result.unclosed).toEqual([{ piece: "Front", sizes: ["10"] }]);
    expect(onLayer("b").filter((l) => l.dashArray.length > 0)).toHaveLength(1);
    // It might be that size's too.
    expect(lines().filter((l) => !l.data.layer)).toHaveLength(1);
  });

  it("leaves an outline a seam allowance is made from", () => {
    Engine.settings.patternLayers = [];
    line("M100 100H500V700", { seamLinkId: "sa_1" });
    line("M500 700H100V100");
    expect(cleanUpOutlines()).toEqual({ cleaned: [], unclosed: [], skipped: [{ piece: "Front", why: "attached" }] });
    expect(lines()).toHaveLength(2);
  });

  describe("with the pattern as it is after", () => {
    beforeEach(() => {
      drawSizes();
      hem();
    });

    it("is undone in one step", () => {
      Engine.snapshotProject();
      Engine.resetHistory("Opened");
      const before = lines().length;
      Engine.pushHistory("Cleaned up outlines");
      cleanUpOutlines();
      Engine.snapshotProject();
      Engine.commitHistory();
      expect(Engine.getHistoryList()).toHaveLength(2);

      Engine.undo();
      expect(lines()).toHaveLength(before);
      expect(originals()).toHaveLength(0);
      expect(originalLayer()).toBeUndefined();
      Engine.redo();
      expect(originals()).toHaveLength(7);
      expect(originalLayer().visible).toBe(false);
    });

    it("is undone in one step after layers are shown and hidden to compare, which stay as they are", () => {
      Engine.snapshotProject();
      Engine.resetHistory("Opened");
      const before = lines().length;
      Engine.pushHistory("Cleaned up outlines");
      cleanUpOutlines();
      Engine.snapshotProject();
      Engine.commitHistory();
      Engine.setPatternLayersVisible([ORIGINAL_LINES_LAYER], true);
      Engine.setPatternLayersVisible(["b"], false);
      Engine.snapshotProject();
      expect(Engine.commitHistory()).toBe(false);

      Engine.undo();
      expect(lines()).toHaveLength(before);
      expect(originals()).toHaveLength(0);
      expect(Engine.settings.patternLayers!.map((l) => l.visible)).toEqual([true, false, true]);
      expect(onLayer("b").some((l) => l.visible)).toBe(false);
      expect(onLayer("a").every((l) => l.visible)).toBe(true);
      Engine.redo();
      expect(originals()).toHaveLength(7);
      expect(onLayer("b").some((l) => l.visible)).toBe(false);
    });

    it("comes back the same when it's saved and opened again", async () => {
      cleanUpOutlines();
      const before = [lines().length, originals().length];
      const svg = Engine.exportSVG();
      scope.project.clear();
      Engine.settings.patternLayers = [];
      await importInitialSvg(svg, "Front.svg", { onRasterLoad: () => {}, onOpened: () => {} });
      expect([lines().length, originals().length]).toEqual(before);
      expect(originalLayer().visible).toBe(false);
      expect(originals().every((l) => !Engine.isItemShown(l))).toBe(true);
      expect(cleanUpOutlines().cleaned).toEqual([]);
      expect(Engine.sizeOutlinesOf(pieceNamed("Front"))[0].outlines).toHaveLength(3);
    });

    it.each([
      ["moved", () => Engine.translateLayerItems(front, new paper.Point(130, 40))],
      ["turned", () => Engine.rotateLayerItems(front, 90)],
      ["flipped", () => Engine.flipHorizontal()],
    ])("takes the old lines along when the piece is %s", (_, move) => {
      cleanUpOutlines();
      const biggest = () => lines().filter((l) => l.closed);
      const was = roundBox(boxOf(originals()));
      move();
      expect(roundBox(boxOf(originals()))).toEqual(roundBox(boxOf(biggest())));
      if (_ === "moved") expect(roundBox(boxOf(originals()))).not.toEqual(was);
    });

    it.each([false, true])("isn't changed for grading by the old lines (shown: %s)", (shown) => {
      cleanUpOutlines();
      Engine.setPatternLayersVisible([ORIGINAL_LINES_LAYER], shown);
      expect(Engine.newSizeChoices().map((s) => s.name)).toEqual(["6", "14"]);
      const found = Engine.sizeOutlinesOf(front);
      expect(found).toHaveLength(1);
      expect(found[0].outlines.every((o) => o.loop.strokeIds.length === 1)).toBe(true);
      expect(Engine.addGradedSize({ dir: 1, name: "14" })).toEqual({ graded: 1, failed: [] });
      expect(originals()).toHaveLength(7);
    });

    it("can grade after only one size is cleaned up", () => {
      cleanUpOutlines({ sizes: ["b"] });
      expect(Engine.addGradedSize({ dir: 1, name: "14" })).toEqual({ graded: 1, failed: [] });
    });

    it("doesn't pick the old lines, or count them in the piece's size, when they're shown", () => {
      cleanUpOutlines();
      Engine.setPatternLayersVisible([ORIGINAL_LINES_LAYER], true);
      originals()[0].translate(new scope.Point(-400, 0));
      expect(Engine.isItemShown(originals()[0])).toBe(true);
      expect(Engine.getLayerContentBounds(front)!.left).toBeGreaterThan(70);
      expect(front.hitTest(originals()[0].getPointAt(20), { stroke: true, tolerance: 2 })).toBeNull();
    });

    it("isn't in the copies laid out on the fabric", () => {
      cleanUpOutlines();
      Engine.setPatternLayersVisible([ORIGINAL_LINES_LAYER], true);
      Object.assign(Engine.activeFabric(), { width: 60, length: 40, unit: "in" });
      Engine.autofitPieces();
      const copies = Engine.layoutCopies();
      expect(copies.length).toBeGreaterThan(0);
      expect(copies.flatMap((c) => c.getItems({ match: Engine.isOriginalLine }))).toEqual([]);
    });

    it("keeps the fold of a piece on the fold", () => {
      expect(Engine.setFoldEdgeAt(front, new scope.Point(80, 300), 10)).toBe(true);
      const ends = () => {
        const { a, b } = Engine.getFoldEdge(front)!;
        return [a, b].map((p) => [Math.round(p.x), Math.round(p.y)]).sort((p, q) => p[1] - q[1]);
      };
      const was = ends();
      cleanUpOutlines();
      expect(ends()).toEqual(was);
    });

    it("has the old lines once on a piece altered twice, and after its first step is changed", () => {
      cleanUpOutlines();
      const altered = () => scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
      const lengthen = (y: number) => {
        AlterEngine.startAlteration("slash_spread");
        AlterEngine.useSeamAllowance("0");
        AlterEngine.performSlash(new scope.Point(40, y), new scope.Point(560, y), []);
        AlterEngine.alterState.spreadType = "parallel";
        AlterEngine.applySpread(1, "in", "add");
        AlterEngine.commitAlteration();
      };
      const was = roundBox(boxOf(originals()));
      lengthen(300);
      Engine.settings.activeLayerName = altered().name;
      lengthen(500);
      expect(AlterEngine.alterationSteps(altered())).toHaveLength(2);
      expect(originals(altered())).toHaveLength(7);

      AlterEngine.changeStep(altered(), 0);
      AlterEngine.applySpread(2, "in", "add");
      AlterEngine.commitAlteration();
      expect(AlterEngine.alterationSteps(altered())).toHaveLength(2);
      expect(originals(altered())).toHaveLength(7);
      expect(roundBox(boxOf(originals(altered())))).toEqual(was);
    });

    it.each([false, true])("leaves the old lines as they were when the piece is altered (shown: %s)", (shown) => {
      cleanUpOutlines();
      Engine.setPatternLayersVisible([ORIGINAL_LINES_LAYER], shown);
      const was = roundBox(boxOf(originals()));
      AlterEngine.startAlteration("slash_spread");
      AlterEngine.useSeamAllowance("0");
      const working = pieceNamed(AlterEngine.alterState.alteredLayerName!);
      expect(originals(working)).toHaveLength(0);
      AlterEngine.performSlash(new scope.Point(40, 300), new scope.Point(560, 300), []);
      AlterEngine.alterState.spreadType = "parallel";
      AlterEngine.applySpread(1, "in", "add");
      AlterEngine.commitAlteration();

      const altered = scope.project.layers.find((l) => AlterEngine.alterationSteps(l).length > 0)!;
      expect(originals(altered)).toHaveLength(7);
      expect(roundBox(boxOf(originals(altered)))).toEqual(was);
      expect(boxOf(onLayer("a", altered)).height).toBeGreaterThan(620);
      // It's skipped from now on, with why.
      expect(cleanUpOutlines()).toMatchObject({ cleaned: [], skipped: [{ piece: altered.name, why: "altered" }] });
    });
  });

  it.each([false, true])("goes with each piece when the pattern's split after (old lines shown: %s)", (shown) => {
    Engine.settings.patternLayers = [];
    for (const x of [0, 600]) {
      line(`M${x + 100} 100H${x + 500}V700`);
      line(`M${x + 500} 700H${x + 100}V100`);
    }
    expect(cleanUpOutlines().cleaned).toHaveLength(2);
    Engine.setPatternLayersVisible([ORIGINAL_LINES_LAYER], shown);
    const pieces = Engine.applyPieceDetectionPlan(Engine.runPieceDetection()).filter((l) => !l.data.isLeftovers);
    expect(pieces).toHaveLength(2);
    for (const piece of pieces) {
      expect(lines(piece)).toHaveLength(1);
      expect(originals(piece)).toHaveLength(2);
      expect(roundBox(boxOf(originals(piece)))).toEqual(roundBox(boxOf(lines(piece))));
    }
    const back = Engine.unsplitPieces()!;
    expect(originals(back)).toHaveLength(4);
  });
});
