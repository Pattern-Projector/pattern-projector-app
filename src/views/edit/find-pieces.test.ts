import { describe, it, expect, beforeEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import {
  applyFindPiecesWizard,
  closeFindPiecesWizard,
  dismissFindPiecesDiscovery,
  findPiecesState,
  handleFindPiecesCanvasPick,
  isFindPiecesDiscoveryDismissed,
  openFindPiecesWizard,
  renderFindPiecesDiscoveryBanner,
  renderFindPiecesWizard,
  resetDiscoveryCache,
} from "./find-pieces";

describe("Edit View: Find Pieces (Paper.js adapter & wizard)", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    localStorage.clear();
    resetDiscoveryCache();
    closeFindPiecesWizard();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  /** A grid of `n` by `n` two inch squares, a little apart: closed shapes, none of them pieces. */
  function squares(n: number) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        new scope.Path.Rectangle({ point: [i * 220, j * 220], size: [192, 192], strokeColor: "#111111", strokeWidth: 1 });
      }
    }
  }

  function buildSamplePattern() {
    const baseLayer = new scope.Layer({ name: "Base Pattern" });
    baseLayer.activate();
    Engine.settings.activeLayerName = "Base Pattern";

    // Piece 1: Front Bodice (2 sizes: L outer 300x400, M inner 280x380), with a 15px gap in L's outline
    const frontL = new scope.Path({
      segments: [
        [100, 100],
        [400, 100],
        [400, 500],
        [100, 500],
        [100, 115], // 15px short of closing at (100, 100)
      ],
      closed: false,
      strokeColor: new scope.Color("#111111"),
      strokeWidth: 2,
    });
    const frontM = new scope.Path.Rectangle({
      from: [110, 110],
      to: [390, 490],
      strokeColor: new scope.Color("#555555"),
      strokeWidth: 1.5,
    });
    void frontL;
    void frontM;

    // Front label + cut note + grainline with arrowheads
    new scope.PointText({
      point: [250, 220],
      content: "Front Bodice",
      fontSize: 20,
      fillColor: new scope.Color("#000000"),
    });
    new scope.PointText({
      point: [250, 250],
      content: "Cut 1 on fold",
      fontSize: 12,
      fillColor: new scope.Color("#333333"),
    });
    new scope.Path.Line({
      from: [250, 160],
      to: [250, 440],
      strokeColor: new scope.Color("#222222"),
      strokeWidth: 1,
    });
    new scope.Path({
      segments: [
        [244, 170],
        [250, 160],
        [256, 170],
      ],
      strokeColor: new scope.Color("#222222"),
      strokeWidth: 1,
    });
    new scope.Path({
      segments: [
        [244, 430],
        [250, 440],
        [256, 430],
      ],
      strokeColor: new scope.Color("#222222"),
      strokeWidth: 1,
    });

    // Piece 2: Sleeve (L outer 260x360, M inner 240x340)
    new scope.Path.Rectangle({
      from: [600, 100],
      to: [860, 460],
      strokeColor: new scope.Color("#111111"),
      strokeWidth: 2,
    });
    new scope.Path.Rectangle({
      from: [610, 110],
      to: [850, 450],
      strokeColor: new scope.Color("#555555"),
      strokeWidth: 1.5,
    });
    new scope.PointText({
      point: [730, 220],
      content: "Sleeve",
      fontSize: 20,
      fillColor: new scope.Color("#000000"),
    });
    new scope.PointText({
      point: [730, 250],
      content: "Cut 2",
      fontSize: 12,
      fillColor: new scope.Color("#333333"),
    });
    // Sole straight line inside Sleeve as grainline
    new scope.Path.Line({
      from: [730, 160],
      to: [730, 400],
      strokeColor: new scope.Color("#222222"),
      strokeWidth: 1,
    });

    // Outside title block (should end up in Leftovers)
    new scope.PointText({
      point: [1200, 900],
      content: "Pattern Legend & Size Chart",
      fontSize: 14,
      fillColor: new scope.Color("#000000"),
    });

    Engine.resetHistory("Opened");
  }

  it("detects pieces, multi-size outlines, names, cut notes, and grainlines", () => {
    buildSamplePattern();
    expect(Engine.hasVectorLineWork()).toBe(true);

    const plan = Engine.runPieceDetection();
    expect(plan.pieces).toHaveLength(2);
    expect(plan.pieces[0].name).toBe("Front Bodice");
    expect(plan.pieces[0].outlines).toHaveLength(2);
    expect(plan.pieces[0].cutInfo?.rows).toEqual([{ fabric: "main", count: 1, onFold: true }]);
    expect(plan.pieces[0].grainline).not.toBeNull();
    expect(plan.pieces[0].grainline?.arrows).toBe("both");

    expect(plan.pieces[1].name).toBe("Sleeve");
    expect(plan.pieces[1].outlines).toHaveLength(2);
    expect(plan.pieces[1].cutInfo?.rows).toEqual([{ fabric: "main", count: 2, onFold: false }]);
    expect(plan.pieces[1].grainline).not.toBeNull();
    expect(plan.leftoverItemIds).toHaveLength(1);
  });

  it("splits a multi-size piece and merges two pieces in the plan", () => {
    buildSamplePattern();
    const initial = Engine.runPieceDetection();
    expect(initial.pieces).toHaveLength(2);

    const afterSplit = Engine.splitPieceInPlan(initial, initial.pieces[0].id);
    expect(afterSplit.pieces).toHaveLength(3);

    const afterMerge = Engine.mergePiecesInPlan(
      afterSplit,
      afterSplit.pieces[0].id,
      afterSplit.pieces[1].id,
    );
    expect(afterMerge.pieces).toHaveLength(2);
  });

  it("applies the detection plan into separate layers, tags grainlines, closes gaps, and supports single-step undo", () => {
    buildSamplePattern();
    const plan = Engine.runPieceDetection();
    const created = Engine.applyPieceDetectionPlan(plan);

    expect(created.map((l) => l.name)).toEqual(["Front Bodice", "Sleeve", "Leftovers"]);
    // What's left over (the printed sheet, its images) is under the pieces, not over them
    expect(created[2].index).toBeLessThan(created[0].index);
    expect(created[2].index).toBeLessThan(created[1].index);
    expect(Engine.getPatternLayers().map((l) => l.name)).toContain("Front Bodice");

    // Check that the grainline on Front Bodice is recognized by getLayerGrainInfo
    const frontLayer = created[0];
    const grainInfo = Engine.getLayerGrainInfo(frontLayer);
    expect(grainInfo.glGroup).not.toBeNull();
    expect(grainInfo.arrows).toBe("both");
    expect(Math.abs(grainInfo.axisAngle ?? 0)).toBeCloseTo(90);

    // Check that the open Front L path was closed
    const closedPaths = frontLayer.getItems({
      match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed,
    });
    expect(closedPaths.length).toBeGreaterThanOrEqual(2);

    // Single undo restores the original single Base Pattern layer
    expect(Engine.canUndo()).toBe(true);
    Engine.undo();
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(["Base Pattern"]);
  });

  it("renders the wizard UI, supports canvas style picking, and applies via the wizard", () => {
    buildSamplePattern();
    const actions = {
      close: vi.fn(),
      refresh: vi.fn(),
      refreshCanvas: vi.fn(),
    };

    openFindPiecesWizard(actions);
    expect(findPiecesState.active).toBe(true);
    expect(findPiecesState.plan?.pieces).toHaveLength(2);

    const wizardEl = renderFindPiecesWizard(actions);
    // Minimal drawer wizard: no duplicate piece rows or style chips
    expect(wizardEl.querySelectorAll(".edit-find-piece-row")).toHaveLength(0);
    expect(wizardEl.querySelectorAll(".edit-style-chip")).toHaveLength(0);
    expect(wizardEl.querySelector(".edit-find-pieces-style-bar")).not.toBeNull();
    expect(wizardEl.querySelector(".edit-remove-nested-check")).not.toBeNull();

    // Direct canvas click (no pickMode button needed):
    // Sleeve outer path at (600, 200) has style stroke:#111111:2:solid (already selected by auto-guess).
    // Clicking it once deselects that style; clicking it a second time selects it again.
    expect(findPiecesState.plan?.selectedCutStyleKeys).toContain("stroke:#111111:2:solid");
    const firstTap = handleFindPiecesCanvasPick(new scope.Point(600, 200), 1);
    expect(firstTap).toBe(true);
    expect(findPiecesState.plan?.selectedCutStyleKeys).not.toContain("stroke:#111111:2:solid");

    const secondTap = handleFindPiecesCanvasPick(new scope.Point(600, 200), 1);
    expect(secondTap).toBe(true);
    expect(findPiecesState.plan?.selectedCutStyleKeys).toContain("stroke:#111111:2:solid");

    // Direct canvas tap on "Front Bodice" text at (250, 220) even with overlays present
    const pickedName = handleFindPiecesCanvasPick(new scope.Point(250, 220), 1);
    expect(pickedName).toBe(true);
    expect(findPiecesState.plan?.selectedNameStyleKey).toContain(":20");

    // Tapping inside a piece (away from strokes/text, e.g. at (150, 150) inside Front Bodice) toggles it off/on
    expect(findPiecesState.plan?.pieces[0].enabled).toBe(true);
    const togglePieceOff = handleFindPiecesCanvasPick(new scope.Point(150, 150), 1);
    expect(togglePieceOff).toBe(true);
    expect(findPiecesState.plan?.pieces[0].enabled).toBe(false);

    const togglePieceOn = handleFindPiecesCanvasPick(new scope.Point(150, 150), 1);
    expect(togglePieceOn).toBe(true);
    expect(findPiecesState.plan?.pieces[0].enabled).toBe(true);

    // Apply from wizard
    applyFindPiecesWizard(actions);
    expect(findPiecesState.active).toBe(false);
    expect(Engine.getPatternLayers().length).toBe(3);
  });

  it("chooses and removes grainlines by tapping, and keeps the choices when pieces are worked out again", () => {
    buildSamplePattern();
    // A second straight line inside Front Bodice that could pass for a grainline
    const crossLine = new scope.Path.Line({
      from: [150, 350],
      to: [350, 350],
      strokeColor: new scope.Color("#222222"),
      strokeWidth: 1,
    });
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    const front = () => findPiecesState.plan!.pieces.find((p) => pointIn(p, 250, 300))!;
    const pointIn = (p: Engine.DetectedPiecePlan, x: number, y: number) =>
      p.boundary.bbox.minX <= x && x <= p.boundary.bbox.maxX && p.boundary.bbox.minY <= y && y <= p.boundary.bbox.maxY;
    const autoGrainId = front().grainline!.strokeId;
    expect(autoGrainId).not.toBe(String(crossLine.id));
    expect(front().grainlineCandidates.map((c) => c.strokeId)).toContain(String(crossLine.id));

    // The Grainlines button switches taps to choosing grainlines
    const grainBtn = renderFindPiecesWizard(actions).querySelector(".edit-find-pieces-grain-btn") as HTMLButtonElement;
    grainBtn.click();
    expect(findPiecesState.pickMode).toBe("grain");
    expect(renderFindPiecesWizard(actions).querySelector(".edit-find-pieces-grain-btn")?.classList.contains("active")).toBe(true);

    // Tap the other line: it becomes the grainline
    expect(handleFindPiecesCanvasPick(new scope.Point(300, 352), 1)).toBe(true);
    expect(front().grainline?.strokeId).toBe(String(crossLine.id));

    // Working the pieces out again (here: the nested pieces option, twice) keeps the choice
    const nestedBtn = () => renderFindPiecesWizard(actions).querySelector(".edit-remove-nested-check") as HTMLButtonElement;
    nestedBtn().click();
    nestedBtn().click();
    expect(front().grainline?.strokeId).toBe(String(crossLine.id));

    // Tap it again: removed, and the piece has no grainline (the auto-found one doesn't come back)
    expect(handleFindPiecesCanvasPick(new scope.Point(300, 350), 1)).toBe(true);
    expect(front().grainline).toBeNull();

    // The auto-found line can still be chosen, and removed again
    expect(handleFindPiecesCanvasPick(new scope.Point(250, 300), 1)).toBe(true);
    expect(front().grainline?.strokeId).toBe(autoGrainId);
    expect(handleFindPiecesCanvasPick(new scope.Point(250, 300), 1)).toBe(true);
    expect(front().grainline).toBeNull();

    // Taps away from any line do nothing while choosing grainlines (the piece stays included)
    expect(handleFindPiecesCanvasPick(new scope.Point(150, 150), 1)).toBe(false);
    expect(front().enabled).toBe(true);

    applyFindPiecesWizard(actions);
    const frontLayer = Engine.getPatternLayers().find((l) => l.name === "Front Bodice")!;
    expect(frontLayer.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline })).toHaveLength(0);
  });

  it("undoes a split from the wizard, even after more changes and after saving and opening again", () => {
    buildSamplePattern();
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    // Nothing to undo before the pattern is split
    expect(renderFindPiecesWizard(actions).querySelector(".edit-find-pieces-undo-split")).toBeNull();
    applyFindPiecesWizard(actions);
    Engine.commitHistory();

    const front = Engine.getPatternLayers().find((l) => l.name === "Front Bodice")!;
    expect(front.data.splitFrom).toBe("Base Pattern");
    expect(front.data.cutInfo).toBeTruthy();
    // A change after the split, which undoing the split keeps
    const added = new scope.Path.Circle({ center: [200, 300], radius: 10, strokeColor: "#000000" });
    front.addChild(added);
    Engine.pushHistory("Added");

    // Save and open again: the pieces still know where they came from
    const svg = Engine.exportSVG();
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
    const root = reopened.project.importSVG(prepared) as paper.Item;
    Engine.unpackImportedSvgLayers(root, "pattern.svg");
    root.remove();
    Engine.resetHistory("Opened");
    const reopenedFront = Engine.getPatternLayers().find((l) => l.name === "Front Bodice")!;
    expect(reopenedFront.data.splitFrom).toBe("Base Pattern");
    expect(reopenedFront.data.cutInfo).toEqual(front.data.cutInfo);
    expect(Engine.getSplitPieceLayers().length).toBe(3);

    // The wizard offers to undo the split
    openFindPiecesWizard(actions);
    const undoBtn = renderFindPiecesWizard(actions).querySelector(".edit-find-pieces-undo-split-btn") as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    undoBtn.click();
    Engine.commitHistory();

    const layers = Engine.getPatternLayers();
    expect(layers.map((l) => l.name)).toEqual(["Base Pattern"]);
    const base = layers[0];
    // The added circle is kept; grainlines are plain lines again; the gap Find pieces closed is open
    const pathsIn = (layer: paper.Layer) =>
      layer.getItems({ match: (i: paper.Item) => (i.className === "Path" || i.className === "Shape") && !i.data?.isHelper });
    // (Saving moves the pattern to the page's corner, so the circle is found by its size.)
    expect(pathsIn(base).filter((i) => Math.round(i.bounds.width) === 20)).toHaveLength(1);
    expect(base.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline })).toHaveLength(0);
    expect(base.getItems({ match: (i: paper.Item) => !!i.data?.splitBridge || !!i.data?.closedBySplit })).toHaveLength(0);
    const outline = pathsIn(base).find((i) => (i as paper.Path).segments?.length === 5) as paper.Path;
    expect(outline.closed).toBe(false);

    // The wizard has found the pieces again, and nothing is left to undo
    expect(findPiecesState.plan?.pieces).toHaveLength(2);
    expect(renderFindPiecesWizard(actions).querySelector(".edit-find-pieces-undo-split")).toBeNull();

    // Undoing the split is one step in the history
    expect(Engine.getHistoryList().map((h) => h.label)).toEqual(["Opened", "Undo split"]);
    Engine.undo();
    expect(Engine.getSplitPieceLayers().length).toBe(3);
  });

  it("removes pieces inside another piece when ignoreNestedPieces is enabled and keeps inner paths in the outer piece", () => {
    buildSamplePattern();
    // Add an inner closed loop inside Front Bodice (100..400, 100..500), e.g. a pocket box or large inner shape
    const innerBox = new scope.Path.Rectangle({
      from: [160, 280],
      to: [320, 440],
      strokeColor: new scope.Color("#111111"),
      strokeWidth: 2,
    });

    const withNested = Engine.runPieceDetection({ ignoreNestedPieces: false });
    expect(withNested.pieces.some((p) => p.parentId !== undefined)).toBe(true);
    expect(withNested.pieces).toHaveLength(3);

    const withoutNested = Engine.runPieceDetection({ ignoreNestedPieces: true });
    expect(withoutNested.pieces.some((p) => p.parentId !== undefined)).toBe(false);
    expect(withoutNested.pieces).toHaveLength(2);
    // The inner box is assigned as an interior item of Front Bodice instead of becoming its own piece
    expect(withoutNested.pieces[0].itemIds).toContain(innerBox.id);
  });

  it("remembers discovery banner dismissal per pattern", () => {
    buildSamplePattern();
    expect(isFindPiecesDiscoveryDismissed("test.svg")).toBe(false);
    dismissFindPiecesDiscovery("test.svg");
    expect(isFindPiecesDiscoveryDismissed("test.svg")).toBe(true);
    const actions = {
      close: vi.fn(),
      refresh: vi.fn(),
      refreshCanvas: vi.fn(),
    };
    dismissFindPiecesDiscovery();
    expect(renderFindPiecesDiscoveryBanner(actions)).toBeNull();
  });
  it("doesn't offer to split a pattern with a great many shapes, like a grid over it", async () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    layer.activate();
    Engine.settings.activeLayerName = "Base Pattern";
    squares(10);
    expect(Engine.runPieceDetection().pieces.length).toBe(100);
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    expect(renderFindPiecesDiscoveryBanner(actions)).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(actions.refresh).not.toHaveBeenCalled();
    expect(renderFindPiecesDiscoveryBanner(actions)).toBeNull();
  });

  it("offers to split a pattern with a few pieces, once they're found in the background", async () => {
    buildSamplePattern();
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    expect(renderFindPiecesDiscoveryBanner(actions)).toBeNull();
    await vi.waitFor(() => expect(actions.refresh).toHaveBeenCalled());
    expect(renderFindPiecesDiscoveryBanner(actions)?.textContent).toContain("2");
  });

  it("says when there are too many shapes to show in the wizard", async () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    layer.activate();
    Engine.settings.activeLayerName = "Base Pattern";
    squares(21);
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    expect(findPiecesState.plan).toBeNull();
    const wizard = renderFindPiecesWizard(actions);
    expect(wizard.textContent).toContain("441");
    expect(wizard.querySelector(".edit-find-pieces-apply")).toBeNull();
    const { renderEditRail } = await import("./toolbar");
    renderEditRail({ ...actions, setTool: vi.fn(), undo: vi.fn(), redo: vi.fn(), flipH: vi.fn(), flipV: vi.fn(), rotate: vi.fn(), toggleDrawer: vi.fn(), save: vi.fn() });
    const railCancel = (await import("@/state")).state.headerToolbar?.querySelector(".edit-find-pieces-cancel") as HTMLButtonElement;
    expect(railCancel).not.toBeNull();
    railCancel.click();
    expect(findPiecesState.active).toBe(false);
  });

  it("closes the hint to trace an image pattern, and remembers it", () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    layer.activate();
    new scope.Raster();
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    const hint = renderFindPiecesDiscoveryBanner(actions);
    expect(hint?.classList.contains("edit-find-pieces-raster-hint")).toBe(true);
    (hint!.querySelector(".edit-find-pieces-card-close") as HTMLButtonElement).click();
    expect(actions.refresh).toHaveBeenCalled();
    expect(renderFindPiecesDiscoveryBanner(actions)).toBeNull();
  });
});
