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
  stopPicking,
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
  /**
   * Many shapes, n across and n down. Each is turned a little: upright ones all the same size would
   * be a page grid, which isn't pieces.
   */
  function squares(n: number) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        new scope.Path.Rectangle({ point: [i * 220, j * 220], size: [192, 192], strokeColor: "#111111", strokeWidth: 1 }).rotate(5);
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

    Engine.resetHistory();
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

  it("leaves a page's white paper out of the pieces, and keeps each piece's lines in the order they were drawn", () => {
    buildSamplePattern();
    const base = scope.project.layers.find((l) => l.name === "Base Pattern")!;
    // The page behind the sleeve, drawn first as a PDF does: white, with a light border.
    const sheet = new scope.Path.Rectangle({ from: [580, 80], to: [880, 480], fillColor: "#ffffff", strokeColor: "#c8d4e3", insert: false });
    base.insertChild(0, sheet);
    // A tint drawn under the sleeve's outline.
    const tint = new scope.Path.Rectangle({ from: [650, 300], to: [800, 420], fillColor: "#dddddd", insert: false });
    base.insertChild(1, tint);

    const created = Engine.applyPieceDetectionPlan(Engine.runPieceDetection());
    const sleeve = created.find((l) => l.name === "Sleeve")!;
    expect(sheet.layer?.name).toBe("Leftovers");
    expect(tint.layer).toBe(sleeve);
    const outline = sleeve.children.find((c) => c.className === "Path" && (c as paper.Path).strokeWidth === 2)!;
    expect(tint.index).toBeLessThan(outline.index);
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

  it("is undone in one step while laying out, though Lay out then notes where the new pieces are", () => {
    buildSamplePattern();
    Engine.settings.activeTool = "select";
    Object.assign(Engine.activeFabric(), { width: 60, length: 40, unit: "in" });
    Engine.syncLayoutCopies();
    // (What saving does in the app, which keeps the pattern in the settings)
    Engine.snapshotProject();
    Engine.resetHistory();

    Engine.applyPieceDetectionPlan(Engine.runPieceDetection());
    Engine.snapshotProject();
    Engine.commitHistory();
    // Lay out shows the new pieces' copies, and notes where they and the pieces are
    Engine.syncLayoutCopies();
    Engine.snapshotProject();
    Engine.commitHistory();
    expect(Engine.getHistoryList()).toHaveLength(2);

    Engine.undo();
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(["Base Pattern"]);
    // Lay out notes the piece again, and Redo still brings the split back
    Engine.syncLayoutCopies();
    Engine.snapshotProject();
    Engine.redo();
    expect(Engine.getPatternLayers().map((l) => l.name)).toContain("Sleeve");
  });

  it("is undone and redone step by step with the saves between, though it adds guides with no colour", () => {
    // An empty pattern, then one brought in, as Add SVG does
    Engine.snapshotProject();
    Engine.resetHistory();
    buildSamplePattern();
    // A grainline drawn with a bend in it: Split adds a straight guide to go by
    const base = scope.project.layers.find((l) => l.name === "Base Pattern")!;
    const shaft = base.getItems({ match: (i: paper.Item) => i.className === "Path" && i.bounds.width === 0 && i.bounds.height === 280 })[0] as paper.Path;
    shaft.insert(1, new scope.Point(250, 300));
    // What the app does once a change is finished: saves (writing the pattern out), and records it
    const save = () => {
      Engine.saveSettings();
      const svg = Engine.exportSVG();
      Engine.snapshotProject();
      Engine.commitHistory();
      return svg;
    };
    const names = () => scope.project.layers.filter((l) => l.name !== "Background" && l.children.some((c) => c.name !== "fabricBoundary" && !c.data?.isHelper)).map((l) => l.name);
    const at = () => Engine.getHistoryList().find((s) => s.isCurrent)!.index;
    save();
    const added = names();
    Engine.applyPieceDetectionPlan(Engine.runPieceDetection());
    const guides = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.splitGuide });
    expect(guides().length).toBeGreaterThan(0);
    const svg = save();
    const split = names();
    scope.project.layers.find((l) => l.name === "Sleeve")!.remove();
    save();
    const deleted = names();
    expect(Engine.getHistoryList()).toHaveLength(4);

    for (const [i, want] of [[2, split], [1, added], [0, []]] as const) {
      Engine.undo();
      save();
      expect(at()).toBe(i);
      expect(names()).toEqual(want);
    }
    for (const [i, want] of [[1, added], [2, split], [3, deleted]] as const) {
      Engine.redo();
      save();
      expect(at()).toBe(i);
      expect(names()).toEqual(want);
    }
    // The guide isn't seen, here or when the file's opened again
    expect(guides().every((g) => !g.strokeColor)).toBe(true);
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const root = reopened.project.importSVG(Engine.prepareSvgForPaperImport(svg).svg) as paper.Item;
    Engine.normalizeImportedStrokes(root, reopened);
    const again = root.getItems({ match: (i: paper.Item) => !!i.data?.splitGuide });
    expect(again.length).toBeGreaterThan(0);
    expect(again.every((g) => !g.strokeColor)).toBe(true);
  });

  it("isn't changed by saving a compound shape whose lines have no colour of their own", () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    const shape = new scope.CompoundPath({
      children: [new scope.Path.Rectangle({ from: [0, 0], to: [300, 300] }), new scope.Path.Rectangle({ from: [100, 100], to: [200, 200] })],
      parent: layer,
    });
    shape.strokeColor = new scope.Color("#111111");
    shape.children.forEach((c) => (c.strokeColor = null));
    Engine.snapshotProject();
    Engine.resetHistory();
    Engine.exportSVG();
    Engine.snapshotProject();
    expect(Engine.commitHistory()).toBe(false);
  });

  it("puts every line back in the layer it came from when the split is undone", () => {
    buildSamplePattern();
    // A second layer of the pattern (a PDF's second page, say), with its cutting kept
    const mine = new scope.Layer({ name: "My collar" });
    mine.data = { cutting: { rows: [{ fabric: "main", count: 1, onFold: true }], confirmed: true } };
    const collar = new scope.Path.Rectangle({ from: [1000, 100], to: [1300, 250], strokeColor: "#000000" });
    const mark = new scope.Path.Line({ from: [1050, 150], to: [1250, 150], strokeColor: "#000000" });
    Engine.resetHistory();
    const before = Engine.getPatternLayers().map((l) => l.name);
    expect(before).toEqual(["Base Pattern", "My collar"]);

    Engine.applyPieceDetectionPlan(Engine.runPieceDetection());
    expect(Engine.getPatternLayers().map((l) => l.name)).not.toContain("My collar");

    // Saved and opened again in between: the lines and pieces still know where they came from
    const svg = Engine.exportSVG();
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
    const root = reopened.project.importSVG(prepared) as paper.Item;
    Engine.unpackImportedSvgLayers(root, "pattern.svg");
    root.remove();
    Engine.resetHistory();

    expect(Engine.unsplitPieces()).not.toBeNull();
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(before);
    const back = Engine.getPatternLayers().find((l) => l.name === "My collar")!;
    expect(back.data.cutting.rows[0].onFold).toBe(true);
    const paths = back.getItems({ match: (i: paper.Item) => i.className === "Path" }) as paper.Path[];
    expect(paths.map((p) => Math.round(p.bounds.width))).toEqual([Math.round(collar.bounds.width), Math.round(mark.bounds.width)]);
    // Nothing of the collar went to the other piece
    const base = Engine.getPatternLayers().find((l) => l.name === "Base Pattern")!;
    expect(base.getItems({ match: (i: paper.Item) => i.className === "Path" && i.bounds.left >= 999 })).toHaveLength(0);
  });

  it("puts hidden sizes with their pieces, even where they're bigger than the sizes shown", () => {
    const base = new scope.Layer({ name: "Pattern" });
    const names = ["8", "10", "12", "14"];
    Engine.settings.patternLayers = names.map((name, i) => ({ id: `layer-${i}`, name, visible: i < 2 }));
    names.forEach((_, i) => {
      // Hidden sizes are a group each, with lines of both pieces in it.
      const group = new scope.Group({ parent: base, data: { layer: `layer-${i}` } });
      for (const x of [100, 900]) {
        const w = 300 + 60 * i;
        const side = (from: number[], to: number[]) => new scope.Path.Line({ from, to, strokeColor: "#111111", strokeWidth: 2, parent: group });
        side([x, 100], [x + w, 100]);
        side([x + w, 100], [x + w, 700]);
        side([x + w, 700], [x, 700]);
        side([x, 700], [x, 100]);
      }
      group.visible = i < 2;
    });
    Engine.resetHistory();

    const created = Engine.applyPieceDetectionPlan(Engine.runPieceDetection());
    expect(created.map((l) => l.name)).toEqual(["Piece 1", "Piece 2"]);
    for (const piece of created) {
      for (const [i] of names.entries()) {
        const lines = piece.getItems({ match: (item: paper.Item) => item.className === "Path" && item.data?.layer === `layer-${i}` });
        const shown = piece.getItems({ match: (item: paper.Item) => item.className === "Path" && item.visible });
        expect(lines.length).toBe(i < 2 ? 0 : 4);
        expect(shown).toHaveLength(8);
      }
    }
  });

  /** Two pieces, each size in its own dashes. The second has its hem drawn once, solid, for all of them. */
  function drawInDashes(sizes: number[][]) {
    new scope.Layer({ name: "Pattern" }).activate();
    for (const x of [100, 1000]) {
      sizes.forEach((dashArray, i) => {
        const [left, right, top] = [x + 100 - 20 * i, x + 500 + 20 * i, 200 - 20 * i];
        new scope.Path({ segments: [[left, 800], [left, top], [right, top], [right, 800]], closed: x === 100, strokeColor: "#111111", strokeWidth: 1, dashArray });
      });
      if (x > 100) new scope.Path({ segments: [[x + 20, 800], [x + 580, 800]], strokeColor: "#111111", strokeWidth: 2 });
    }
  }
  const DASHES = [[6, 4], [14, 3], [2, 9], [12, 3, 2, 3]];

  it("keeps sizes told apart only by their dashes in one piece, closed with the lines they share", () => {
    drawInDashes(DASHES);
    const plan = Engine.runPieceDetection();
    expect(plan.pieces.map((p) => p.outlines.length)).toEqual([4, 4]);
    const width = ({ boundary: { bbox } }: (typeof plan.pieces)[number]) => Math.round(bbox.maxX - bbox.minX);
    expect(plan.pieces.map(width)).toEqual([520, 520]);

    const created = Engine.applyPieceDetectionPlan(plan);
    expect(created.map((l) => l.name)).toEqual(["Piece 1", "Piece 2"]);
    for (const piece of created) expect(piece.getItems({ match: (i: paper.Item) => i.className === "Path" && i.dashArray?.length > 0 })).toHaveLength(4);
  });

  it("only looks for the lines chosen by hand, not for sizes", () => {
    drawInDashes(DASHES);
    const solid = Engine.runPieceDetection().strokeStyles.find((s) => !s.dashed)!;
    expect(Engine.runPieceDetection({ cutStyleKeys: [solid.key] }).pieces).toHaveLength(0);
  });

  it("leaves pieces made by hand alone", () => {
    buildSamplePattern();
    const mine = new scope.Layer({ name: "My collar" });
    Engine.markMadeByHand(mine);
    new scope.Path.Rectangle({ from: [1000, 100], to: [1300, 250], strokeColor: "#000000" });
    const traced = new scope.Layer({ name: "Traced", data: { traced: true } });
    new scope.Path.Rectangle({ from: [1000, 400], to: [1300, 550], strokeColor: "#000000" });

    const plan = Engine.runPieceDetection();
    expect(plan.pieces.map((p) => p.name)).not.toContain("My collar");
    expect(plan.pieces).toHaveLength(2);
    Engine.applyPieceDetectionPlan(plan);
    const names = Engine.getPatternLayers().map((l) => l.name);
    expect(names).toContain("My collar");
    expect(names).toContain("Traced");
    expect(mine.children).toHaveLength(1);
    expect(traced.children).toHaveLength(1);
    expect(mine.data.splitFrom).toBeUndefined();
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
    // Cancel, the Cut lines menu, and Split with how many pieces it makes; no hint text
    expect(wizardEl.querySelector(".edit-find-pieces-apply")?.textContent).toContain("Split 2 pieces");
    expect(wizardEl.querySelector(".edit-drawer-note")).toBeNull();
    document.body.replaceChildren(wizardEl);
    (wizardEl.querySelector(".edit-cut-lines-btn") as HTMLButtonElement).click();
    const menu = document.querySelector(".edit-cut-lines-menu")!;
    expect(menu.querySelectorAll(".edit-cut-line-swatch")).toHaveLength(findPiecesState.plan!.strokeStyles.length);
    expect(menu.querySelector(".edit-remove-nested-check")?.getAttribute("aria-checked")).toBe("true");
    expect(menu.querySelector(".edit-find-pieces-undo-split-btn")).toBeNull();
    (wizardEl.querySelector(".edit-cut-lines-btn") as HTMLButtonElement).click();
    expect(document.querySelector(".edit-cut-lines-menu")).toBeNull();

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

  it("says when every piece is hidden, rather than that nothing closes", () => {
    buildSamplePattern();
    Engine.settings.hiddenPieceNames = ["Base Pattern"];
    scope.project.layers.forEach((l) => (l.visible = false));
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    expect(renderFindPiecesWizard(actions).textContent).toContain("Every piece is hidden");
  });

  it("has no grainline mode", () => {
    buildSamplePattern();
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    expect(renderFindPiecesWizard(actions).querySelector(".edit-find-pieces-grain-btn")).toBeNull();
    applyFindPiecesWizard(actions);
    expect(findPiecesState.active).toBe(false);
  });

  it("undoes a split from the wizard, even after more changes and after saving and opening again", () => {
    buildSamplePattern();
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    // Nothing to undo before the pattern is split
    const openMenu = () => {
      document.querySelector(".edit-cut-lines-menu")?.remove();
      const bar = renderFindPiecesWizard(actions);
      document.body.replaceChildren(bar);
      (bar.querySelector(".edit-cut-lines-btn") as HTMLButtonElement).click();
      return document.querySelector(".edit-cut-lines-menu")!;
    };
    expect(openMenu().querySelector(".edit-find-pieces-undo-split-btn")).toBeNull();
    applyFindPiecesWizard(actions);
    Engine.commitHistory();

    const front = Engine.getPatternLayers().find((l) => l.name === "Front Bodice")!;
    expect(front.data.splitFrom).toBe("Base Pattern");
    expect(front.data.cutInfo).toBeTruthy();
    // A change after the split, which undoing the split keeps
    const added = new scope.Path.Circle({ center: [200, 300], radius: 10, strokeColor: "#000000" });
    front.addChild(added);
    Engine.pushHistory();

    // Save and open again: the pieces still know where they came from
    const svg = Engine.exportSVG();
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
    const root = reopened.project.importSVG(prepared) as paper.Item;
    Engine.unpackImportedSvgLayers(root, "pattern.svg");
    root.remove();
    Engine.resetHistory();
    const reopenedFront = Engine.getPatternLayers().find((l) => l.name === "Front Bodice")!;
    expect(reopenedFront.data.splitFrom).toBe("Base Pattern");
    expect(reopenedFront.data.cutInfo).toEqual(front.data.cutInfo);
    expect(Engine.getSplitPieceLayers().length).toBe(3);

    // The wizard offers to undo the split
    openFindPiecesWizard(actions);
    const undoBtn = openMenu().querySelector(".edit-find-pieces-undo-split-btn") as HTMLButtonElement;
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
    expect(openMenu().querySelector(".edit-find-pieces-undo-split-btn")).toBeNull();

    // Undoing the split is one step in the history
    expect(Engine.getHistoryList()).toHaveLength(2);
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

  it("makes a cut line drawn around a stitching line the piece's seam allowance", () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    layer.activate();
    Engine.settings.activeLayerName = "Base Pattern";
    // 5/8 in all round, but none along the fold on the left.
    const cut = new scope.Path.Rectangle({ from: [100, 100], to: [460, 560], strokeColor: "#111111", strokeWidth: 2 });
    const stitch = new scope.Path.Rectangle({ from: [100, 160], to: [400, 500], strokeColor: "#111111", strokeWidth: 2 });
    Engine.resetHistory();

    expect(Engine.runPieceDetection({ seamAllowanceLines: false }).pieces).toHaveLength(2);
    const plan = Engine.runPieceDetection();
    expect(plan.pieces).toHaveLength(1);
    expect(plan.pieces[0].stitchLine).toBeDefined();

    const [piece] = Engine.applyPieceDetectionPlan(plan);
    expect(Engine.settings.seamAllowanceDistance).toBe("0.625");
    expect(cut.data.isSeamAllowance).toBe(true);
    expect(cut.data.seamLinkId).toBe(stitch.data.seamLinkId);
    expect(Engine.resolveSeamSourcePath(cut)).toBe(stitch);
    // Only the fold side differs from the pattern's 5/8 in.
    expect(Object.values(stitch.data.segmentOverrides)).toEqual([0]);
    expect(cut.layer).toBe(piece);
    expect(stitch.layer).toBe(piece);

    // Undoing the split leaves two plain lines.
    Engine.unsplitPieces();
    expect(cut.data.isSeamAllowance).toBeUndefined();
    expect(stitch.data.seamLinkId).toBeUndefined();
    expect(cut.parent).toBe(stitch.parent);
    expect(cut.parent?.className).toBe("Layer");
  });

  it("doesn't change the pattern's seam allowance when it has some already", () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    layer.activate();
    Engine.settings.activeLayerName = "Base Pattern";
    Engine.settings.seamAllowanceDistance = "0.5";
    new scope.Path.Rectangle({ from: [100, 100], to: [460, 560], strokeColor: "#111111", strokeWidth: 2 });
    const stitch = new scope.Path.Rectangle({ from: [160, 160], to: [400, 500], strokeColor: "#111111", strokeWidth: 2 });
    const other = new scope.Path.Rectangle({ from: [700, 100], to: [900, 400], strokeColor: "#111111", strokeWidth: 2 });
    Engine.applySeamAllowanceToPath(other);
    Engine.resetHistory();

    Engine.applyPieceDetectionPlan(Engine.runPieceDetection());
    expect(Engine.settings.seamAllowanceDistance).toBe("0.5");
    expect(Object.values(stitch.data.segmentOverrides)).toEqual([0.625, 0.625, 0.625, 0.625]);
  });

  it("joins a stitching line to its cut line when they're merged by hand", () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    layer.activate();
    Engine.settings.activeLayerName = "Base Pattern";
    new scope.Path.Rectangle({ from: [100, 100], to: [460, 560], strokeColor: "#111111", strokeWidth: 2 });
    new scope.Path.Rectangle({ from: [160, 160], to: [400, 500], strokeColor: "#111111", strokeWidth: 2 });
    Engine.resetHistory();

    const apart = Engine.runPieceDetection({ seamAllowanceLines: false, ignoreNestedPieces: false });
    expect(apart.pieces).toHaveLength(2);
    const merged = Engine.mergePiecesInPlan({ ...apart, seamAllowanceLines: true }, apart.pieces[1].id, apart.pieces[0].id);
    expect(merged.pieces).toHaveLength(1);
    expect(merged.pieces[0].stitchLine).toBeDefined();
  });

  it("joins the pieces tapped while joining, keeping what's in each and what was left out", () => {
    const layer = new scope.Layer({ name: "Base Pattern" });
    layer.activate();
    Engine.settings.activeLayerName = "Base Pattern";
    // A piece with a seam allowance strip drawn beside it, a mark in the strip, and a piece apart.
    new scope.Path.Rectangle({ from: [100, 100], to: [400, 500], strokeColor: "#111111", strokeWidth: 2 });
    new scope.Path.Rectangle({ from: [400, 100], to: [460, 500], strokeColor: "#111111", strokeWidth: 2 });
    const mark = new scope.Path.Line({ from: [420, 290], to: [440, 310], strokeColor: "#222222", strokeWidth: 1 });
    new scope.Path.Rectangle({ from: [700, 100], to: [900, 400], strokeColor: "#111111", strokeWidth: 2 });
    Engine.resetHistory();
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    const plan = findPiecesState.plan!;
    expect(plan.pieces).toHaveLength(3);
    // The piece apart is left out.
    handleFindPiecesCanvasPick(new scope.Point(750, 350), 1);
    expect(findPiecesState.plan!.pieces.filter((p) => !p.enabled)).toHaveLength(1);

    (renderFindPiecesWizard(actions).querySelector(".edit-join-pieces-btn") as HTMLButtonElement).click();
    expect(findPiecesState.joining).toEqual([]);
    let wizard = renderFindPiecesWizard(actions);
    expect(wizard.textContent).toContain("Select the pieces to join");
    expect((wizard.querySelector(".edit-join-pieces-apply") as HTMLButtonElement).disabled).toBe(true);

    // Taps pick pieces (and a second tap lets one go) rather than leaving them out.
    expect(handleFindPiecesCanvasPick(new scope.Point(200, 300), 1)).toBe(true);
    handleFindPiecesCanvasPick(new scope.Point(450, 200), 1);
    handleFindPiecesCanvasPick(new scope.Point(450, 200), 1);
    handleFindPiecesCanvasPick(new scope.Point(450, 450), 1);
    expect(findPiecesState.joining).toHaveLength(2);
    expect(findPiecesState.plan!.pieces.every((p) => p.enabled || p.boundary.bbox.minX >= 700)).toBe(true);
    wizard = renderFindPiecesWizard(actions);
    const apply = wizard.querySelector(".edit-join-pieces-apply") as HTMLButtonElement;
    expect(apply.textContent).toContain("Join 2 pieces");
    apply.click();

    const joined = findPiecesState.plan!;
    expect(findPiecesState.joining).toBeNull();
    expect(joined.pieces).toHaveLength(2);
    expect(joined.pieces[0].outlines).toHaveLength(2);
    expect(joined.pieces[0].itemIds).toContain(mark.id);
    expect(joined.pieces.map((p) => p.enabled)).toEqual([true, false]);
  });

  it("stops joining on Escape without closing the wizard", () => {
    buildSamplePattern();
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    openFindPiecesWizard(actions);
    (renderFindPiecesWizard(actions).querySelector(".edit-join-pieces-btn") as HTMLButtonElement).click();
    expect(stopPicking()).toBe(true);
    expect(findPiecesState.joining).toBeNull();
    expect(findPiecesState.active).toBe(true);
    expect(stopPicking()).toBe(false);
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
    // Still looking or too many: Cancel is there, Split isn't
    const cancel = wizard.querySelector(".edit-find-pieces-cancel") as HTMLButtonElement;
    expect(cancel).not.toBeNull();
    cancel.click();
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

  describe("names", () => {
    const actions = { close: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn() };
    const names = () => findPiecesState.plan!.pieces.map((p) => p.name);

    /** Three pieces, each with its name, a code in another style, and a line right under the code. */
    function buildNamedPieces() {
      new scope.Layer({ name: "Base Pattern" }).activate();
      Engine.settings.activeLayerName = "Base Pattern";
      ["Front", "Back", "Sleeve"].forEach((name, i) => {
        const x = i * 400;
        new scope.Path.Rectangle({ point: [x, 0], size: [300 + i * 10, 400], strokeColor: "#111111", strokeWidth: 2 });
        new scope.PointText({ point: [x + 100, 100], content: name, fontSize: 20, fillColor: "#000000" });
        new scope.PointText({ point: [x + 100, 300], content: `Linden ${name[0]}`, fontSize: 12, fillColor: "#333333" });
        new scope.Path.Line({ from: [x + 90, 302], to: [x + 200, 302], strokeColor: "#777777", strokeWidth: 1 });
      });
      openFindPiecesWizard(actions);
    }

    function openNames() {
      const bar = renderFindPiecesWizard(actions);
      document.body.replaceChildren(bar);
      (bar.querySelector(".edit-names-btn") as HTMLButtonElement).click();
      return document.querySelector(".edit-names-menu")!;
    }
    const press = (menu: Element, selector: string, i = 0) => (menu.querySelectorAll(selector)[i] as HTMLButtonElement).click();

    it("offers other names, best guess first, and keeps the pieces left out", () => {
      buildNamedPieces();
      expect(names()).toEqual(["Front", "Back", "Sleeve"]);
      findPiecesState.plan!.pieces[1].enabled = false;
      const menu = openNames();
      const sets = [...menu.querySelectorAll(".edit-names-set")];
      expect(sets.map((s) => s.textContent)).toEqual(["Front, Back, Sleeve3 of 3", "Linden F, Linden B, Linden S3 of 3"]);
      expect(sets[0].getAttribute("aria-checked")).toBe("true");

      press(menu, ".edit-names-set", 1);
      expect(names()).toEqual(["Linden F", "Linden B", "Linden S"]);
      expect(menu.querySelectorAll(".edit-names-set")[1].getAttribute("aria-checked")).toBe("true");
      press(menu, ".edit-names-number");
      expect(names()).toEqual(["Piece 1", "Piece 2", "Piece 3"]);
      expect(findPiecesState.plan!.pieces.map((p) => p.enabled)).toEqual([true, false, true]);
    });

    it("names the pieces from text selected on the pattern, even with a line beside it", () => {
      buildNamedPieces();
      press(openNames(), ".edit-names-pick");
      expect(document.querySelector(".edit-names-menu")).toBeNull();
      expect(renderFindPiecesWizard(actions).textContent).toContain("Select a piece's name");
      const cut = [...findPiecesState.plan!.selectedCutStyleKeys];
      // Away from any text: still waiting for a name.
      handleFindPiecesCanvasPick(new scope.Point(0, 200), 1);
      expect(findPiecesState.pickingName).toBe(true);
      handleFindPiecesCanvasPick(new scope.Point(100, 302), 1);
      expect(findPiecesState.pickingName).toBe(false);
      expect(names()).toEqual(["Linden F", "Linden B", "Linden S"]);
      expect(findPiecesState.plan!.selectedCutStyleKeys).toEqual(cut);
    });

    it("counts a piece whose name is printed a little smaller", () => {
      buildNamedPieces();
      closeFindPiecesWizard(actions);
      const sleeve = scope.project.getItems({ match: (i: paper.Item) => (i as paper.PointText).content === "Sleeve" })[0] as paper.PointText;
      sleeve.fontSize = 15;
      openFindPiecesWizard(actions);
      const set = [...openNames().querySelectorAll<HTMLButtonElement>(".edit-names-set")].find((row) => row.textContent?.startsWith("Front"))!;
      expect(set.textContent).toBe("Front, Back, Sleeve3 of 3");
      set.click();
      expect(names()).toEqual(["Front", "Back", "Sleeve"]);
    });

    describe("of one piece", () => {
      /** Taps the label in the middle of the nth piece, and gives the menu it opens. */
      function openLabel(i: number) {
        const { minX, maxX, minY, maxY } = findPiecesState.plan!.pieces[i].boundary.bbox;
        handleFindPiecesCanvasPick(new scope.Point((minX + maxX) / 2, (minY + maxY) / 2 - 4), 1);
        return document.querySelector(".edit-one-name-menu");
      }
      const type = (menu: Element, value: string, key: string) => {
        const input = menu.querySelector("input")!;
        input.value = value;
        input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      };

      it("changes from its label to another text on it, and leaves the other pieces and what's split alone", () => {
        buildNamedPieces();
        const menu = openLabel(1)!;
        expect([...menu.querySelectorAll(".edit-piece-name-choice")].map((c) => c.textContent)).toEqual(["Back", "Linden B"]);
        expect(menu.querySelector(".edit-piece-name-reset")).toBeNull();
        press(menu, ".edit-piece-name-choice", 1);
        expect(document.querySelector(".edit-one-name-menu")).toBeNull();
        expect(names()).toEqual(["Front", "Linden B", "Sleeve"]);
        expect(findPiecesState.plan!.pieces.every((p) => p.enabled)).toBe(true);
      });

      it("opens its menu clear of the finger on a phone, even for a piece near the bottom of the screen", () => {
        buildNamedPieces();
        vi.stubGlobal("innerWidth", 375);
        vi.stubGlobal("innerHeight", 812);
        // The menu as it's laid out on a phone: wider than the room beside the label, and taller than the room under it.
        const size = { width: 280, height: 367 };
        const rects = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
          return this.matches(".edit-one-name-menu") ? new DOMRect(parseFloat(this.style.left), parseFloat(this.style.top), size.width, size.height) : new DOMRect();
        });
        const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(size.width);
        const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(size.height);
        const view = scope.view;
        const { minX, maxX, minY, maxY } = findPiecesState.plan!.pieces[1].boundary.bbox;
        const label = new scope.Point((minX + maxX) / 2, (minY + maxY) / 2 - 4);
        try {
          for (const y of [300, 478, 703]) {
            view.center = view.center.add(label.subtract(view.viewToProject(new scope.Point(250, y))));
            const finger = view.projectToView(label);
            expect([finger.x, finger.y].map(Math.round)).toEqual([250, y]);
            const menu = openLabel(1)!.getBoundingClientRect();
            expect(finger.y < menu.top || finger.y > menu.bottom).toBe(true);
            expect(menu.top).toBeGreaterThanOrEqual(8);
            expect(menu.bottom).toBeLessThanOrEqual(812 - 8);
          }
        } finally {
          [rects, width, height].forEach((spy) => spy.mockRestore());
          vi.unstubAllGlobals();
        }
      });

      it("can be typed, stays when the other names or the cut lines change, and can be reset", () => {
        buildNamedPieces();
        type(openLabel(0)!, "Yoke", "Enter");
        expect(names()).toEqual(["Yoke", "Back", "Sleeve"]);
        press(openNames(), ".edit-names-number");
        expect(names()).toEqual(["Yoke", "Piece 2", "Piece 3"]);
        handleFindPiecesCanvasPick(new scope.Point(0, 200), 1);
        handleFindPiecesCanvasPick(new scope.Point(0, 200), 1);
        expect(names()).toEqual(["Yoke", "Piece 2", "Piece 3"]);
        press(openLabel(0)!, ".edit-piece-name-reset");
        expect(names()).toEqual(["Piece 1", "Piece 2", "Piece 3"]);
      });

      it("can leave the piece out from its menu", () => {
        buildNamedPieces();
        press(openLabel(1)!, ".edit-piece-leave-out");
        expect(findPiecesState.plan!.pieces.map((p) => p.enabled)).toEqual([true, false, true]);
        // Left out, it has no label to change: a tap puts it back.
        expect(openLabel(1)).toBeNull();
        expect(findPiecesState.plan!.pieces[1].enabled).toBe(true);
      });

      it("keeps the name on Escape or when nothing's typed", () => {
        buildNamedPieces();
        type(openLabel(0)!, "Yoke", "Escape");
        type(openLabel(0)!, "  ", "Enter");
        expect(names()).toEqual(["Front", "Back", "Sleeve"]);
        expect(findPiecesState.active).toBe(true);
      });

      it("keeps what's typed when Split is pressed, and a joined piece keeps the first one's name", () => {
        buildNamedPieces();
        type(openLabel(0)!, "Yoke", "Enter");
        (renderFindPiecesWizard(actions).querySelector(".edit-join-pieces-btn") as HTMLButtonElement).click();
        handleFindPiecesCanvasPick(new scope.Point(50, 350), 1);
        handleFindPiecesCanvasPick(new scope.Point(450, 350), 1);
        (renderFindPiecesWizard(actions).querySelector(".edit-join-pieces-apply") as HTMLButtonElement).click();
        expect(names()).toEqual(["Yoke", "Sleeve"]);

        openLabel(1)!.querySelector("input")!.value = "Cuff";
        applyFindPiecesWizard(actions);
        expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(expect.arrayContaining(["Yoke", "Cuff"]));
      });
    });

    it("keeps the names chosen when the cut lines change, and Escape stops selecting a name", () => {
      buildNamedPieces();
      press(openNames(), ".edit-names-set", 1);
      handleFindPiecesCanvasPick(new scope.Point(0, 200), 1);
      handleFindPiecesCanvasPick(new scope.Point(0, 200), 1);
      expect(names()).toEqual(["Linden F", "Linden B", "Linden S"]);
      press(openNames(), ".edit-names-pick");
      expect(stopPicking()).toBe(true);
      expect(findPiecesState.pickingName).toBe(false);
      expect(findPiecesState.active).toBe(true);
    });
  });
});
