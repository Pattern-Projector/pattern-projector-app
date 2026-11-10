import { describe, it, expect, beforeEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { handleLayoutChoiceTap, closeLayoutChoiceMenu } from "./layout-pieces";

describe("Edit View: cutting pieces on the fabric layout", () => {
  let scope: paper.PaperScope;
  const IN = 96;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  /** A piece: a rectangle with a grainline down the middle, and an optional cutting note. */
  function addPiece(name: string, x: number, y: number, w: number, h: number, cutInfo?: object, foldText = false) {
    const layer = new scope.Layer({ name });
    if (cutInfo) layer.data = { cutInfo };
    new scope.Path.Rectangle({ from: [x, y], to: [x + w, y + h], strokeColor: "#000" });
    const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
    grain.addChild(new scope.Path.Line({ from: [x + w / 2, y + 20], to: [x + w / 2, y + h - 20], strokeColor: "#000" }));
    if (foldText) new scope.PointText({ point: [x + 6, y + h / 2], content: "Place on fold", fontSize: 10, fillColor: "#000" });
    return layer;
  }

  const copyLayers = () => scope.project.layers.filter((l) => Engine.isLayoutCopy(l));
  /** Where a layer's pattern is (not the selection boxes drawn in it). */
  const placed = (l: paper.Layer) => Engine.getLayerContentBounds(l)!;
  const halves = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf });

  it("starts each piece's cut choice from its cutting note, and guesses the fold", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "Cut 1 on fold" }, true);
    const sleeve = addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "Cut 2" });
    const collar = addPiece("Collar", 700, 100, 200, 100, { count: 2, onFold: true, raw: "Cut 2 on fold" });
    const facing = addPiece("Facing", 700, 300, 100, 100);
    expect(Engine.getCutChoice(front)).toBe("fold");
    expect(Engine.getCutChoice(sleeve)).toBe("pair");
    expect(Engine.getCutChoice(collar)).toBe("pairFold");
    expect(Engine.getCutChoice(facing)).toBe("one");

    // "Place on fold" sits by the left side
    const fold = Engine.getFoldEdge(front)!;
    expect(Math.round(fold.a.x)).toBe(100);
    expect(Math.round(fold.b.x)).toBe(100);
    // Without a note, a long side along the grain (vertical here)
    const sleeveFold = Engine.getFoldEdge(sleeve)!;
    expect(Math.round(sleeveFold.a.x)).toBe(Math.round(sleeveFold.b.x));

    // Choosing another side
    expect(Engine.setFoldEdgeAt(front, new scope.Point(200, 101), 10)).toBe(true);
    const top = Engine.getFoldEdge(front)!;
    expect(Math.round(top.a.y)).toBe(100);
    expect(Math.round(top.b.y)).toBe(100);
    expect(Engine.setFoldEdgeAt(front, new scope.Point(200, 300), 10)).toBe(false);
  });

  it("shows copies only while laying out, and keeps them out of the pattern", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    const sleeve = addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "" });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(copyLayers()).toHaveLength(0);

    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    // The front's other half, mirrored across its fold (x = 100)
    expect(halves()).toHaveLength(1);
    expect(Math.round(halves()[0].bounds.left)).toBe(-100);
    expect(halves()[0].layer).toBe(front);
    // A mirrored copy of the sleeve, beside it, that isn't one of the pieces
    expect(copyLayers().map((l) => l.name)).toEqual(["Sleeve (2)"]);
    expect(copyLayers()[0].bounds.left).toBeGreaterThan(sleeve.bounds.right);
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(["Front", "Sleeve"]);

    // Not saved, not in the history, not downloaded; still on screen afterwards
    Engine.snapshotProject();
    expect(Engine.settings.paperJSON).not.toContain("isLayoutCopy");
    expect(Engine.exportSVG()).not.toContain("Sleeve (2)");
    expect(copyLayers()).toHaveLength(1);
    expect(halves()).toHaveLength(1);

    // Leaving Lay out takes them away
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(copyLayers()).toHaveLength(0);
    expect(halves()).toHaveLength(0);
  });

  it("keeps where a copy was put, through closing Lay out, undo and reopening", () => {
    const sleeve = addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "" });
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    // As on opening: saved first, so the history starts from the pattern as it is
    Engine.snapshotProject();
    Engine.resetHistory("Opened");
    const startX = placed(copyLayers()[0]).left;

    // Moved and turned on the layout
    Engine.pushHistory("Laid out");
    Engine.rotateLayerItems(copyLayers()[0], 90);
    Engine.translateLayerItems(copyLayers()[0], new scope.Point(300, 50));
    Engine.snapshotProject(); // what saving after a change does
    Engine.commitHistory();
    const moved = placed(copyLayers()[0]).clone();
    expect(sleeve.data.layout.copies[0]).toHaveLength(6);

    // Closed and opened again
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    expect(placed(copyLayers()[0]).left).toBeCloseTo(moved.left, 3);
    expect(placed(copyLayers()[0]).width).toBeCloseTo(moved.width, 3);

    // Undo puts it back where it started
    expect(Engine.undo()).toBe(true);
    expect(copyLayers()).toHaveLength(1);
    expect(placed(copyLayers()[0]).left).toBeCloseTo(startX, 3);
  });

  it("lays out only the pieces chosen, with their copies, and on folded fabric along the fold", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "" });
    const facing = addPiece("Facing", 700, 300, 100, 100);
    Engine.setCutChoice(facing, "skip");
    Object.assign(Engine.settings.fabricDimensions, { width: 45, length: 60, unit: "in" });
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();

    const res = Engine.autofitPieces();
    // Front (unfolded), Sleeve and its mirrored copy
    expect(res.placedCount).toBe(3);
    expect(res.unplacedNames).toEqual([]);
    const fabricRight = 45 * IN;
    for (const l of [front, ...copyLayers()]) {
      expect(Engine.getLayerContentBounds(l)!.right).toBeLessThanOrEqual(fabricRight);
      expect(Engine.getLayerContentBounds(l)!.left).toBeGreaterThanOrEqual(0);
    }
    // The piece left out goes beside the fabric
    expect(Engine.getLayerContentBounds(facing)!.left).toBeGreaterThan(fabricRight);

    // Folded fabric: no other half and no mirrored copy; the front's fold goes on the fabric's fold
    Engine.settings.fabricDimensions.folded = true;
    Engine.syncLayoutCopies();
    expect(halves()).toHaveLength(0);
    expect(copyLayers()).toHaveLength(0);
    const folded = Engine.autofitPieces();
    expect(folded.placedCount).toBe(2);
    expect(folded.notOnFoldNames).toEqual([]);
    const fold = Engine.getFoldEdge(front)!;
    expect(fold.a.x).toBeCloseTo(0, 3);
    expect(fold.b.x).toBeCloseTo(0, 3);
    expect(Engine.getLayerContentBounds(front)!.left).toBeCloseTo(0, 3);
    // Everything on the half of the fabric next to the fold
    expect(Engine.getLayerContentBounds(front)!.right).toBeLessThanOrEqual(fabricRight / 2);
  });

  it("works with pieces drawn as rectangles (Shapes), and doesn't count a grainline's arrowheads as the piece", () => {
    const front = new scope.Layer({ name: "Front", data: { cutInfo: { count: 1, onFold: true, raw: "" } } });
    new scope.Shape.Rectangle({ point: [100, 100], size: [200, 400], strokeColor: "#000" });
    const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
    grain.addChild(new scope.Path.Line({ from: [200, 120], to: [200, 480], strokeColor: "#000" }));
    // An arrowhead big enough to look like a closed shape
    grain.addChild(new scope.Path({ segments: [[180, 140], [200, 120], [220, 140]], strokeColor: "#000" }));
    new scope.PointText({ point: [106, 300], content: "Place on fold", fontSize: 10, fillColor: "#000" });
    const back = addPiece("Back", 400, 100, 200, 300);

    const fold = Engine.getFoldEdge(front)!;
    expect(Math.round(fold.a.x)).toBe(100);
    expect(Math.round(fold.b.x)).toBe(100);
    Object.assign(Engine.settings.fabricDimensions, { width: 16, length: 12, unit: "in" });
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    expect(halves()).toHaveLength(1);
    Engine.autofitPieces();
    const a = placed(front);
    const b = placed(back);
    expect(a.width).toBeCloseTo(400, 0); // unfolded
    expect(a.intersects(b.expand(-2))).toBe(false);
  });

  it("choosing pieces: a tap opens a piece's menu, and a tap on a side of a piece on the fold makes it the fold", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    const back = addPiece("Back", 400, 100, 200, 300, { count: 2, raw: "" });
    Object.assign(Engine.settings.fabricDimensions, { width: 16, length: 12, unit: "in" });
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    const onChange = vi.fn();

    // Inside Back's mirrored copy: Back's menu, with its choice marked
    const copy = placed(copyLayers()[0]);
    expect(handleLayoutChoiceTap(copy.center, 1, { x: 10, y: 10 }, onChange)).toBe(true);
    const menu = document.querySelector(".layout-cut-menu")!;
    expect(menu.querySelector(".layout-cut-menu-title")?.textContent).toBe("Back");
    expect(menu.querySelector(".dropdown-item.active")?.getAttribute("data-cut")).toBe("pair");
    (menu.querySelector('[data-cut="skip"]') as HTMLElement).click();
    expect(Engine.getCutChoice(back)).toBe("skip");
    expect(copyLayers()).toHaveLength(0);
    // Left out: straight off the fabric
    expect(placed(back).left).toBeGreaterThan(16 * IN);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".layout-cut-menu")).toBeNull();

    // The top side of the front becomes its fold, and its other half moves with it
    expect(handleLayoutChoiceTap(new scope.Point(200, 101), 1, { x: 10, y: 10 }, onChange)).toBe(true);
    expect(Math.round(Engine.getFoldEdge(front)!.a.y)).toBe(100);
    expect(Math.round(halves()[0].bounds.top)).toBe(-300);
    expect(document.querySelector(".layout-cut-menu")).toBeNull();

    // Away from the pieces: nothing
    expect(handleLayoutChoiceTap(new scope.Point(1500, 1200), 1, { x: 10, y: 10 }, onChange)).toBe(false);
    closeLayoutChoiceMenu();
  });

  it("says how much fabric is used and left, and which pieces don't fit, with the space chosen between pieces", () => {
    const a = addPiece("A", 20 * IN, 0, 4 * IN, 5 * IN);
    const b = addPiece("B", 26 * IN, 0, 4 * IN, 5 * IN);
    Object.assign(Engine.settings.fabricDimensions, { width: 10, length: 12, unit: "in", gap: 0.5 });
    Engine.settings.activeTool = "layout";
    expect(Engine.getLayoutSummary()).toBeNull(); // nothing on the fabric yet: no summary
    Engine.autofitPieces();
    // Half an inch apart
    const [pa, pb] = [placed(a), placed(b)];
    const apart = Math.max(pb.left - pa.right, pa.left - pb.right, pb.top - pa.bottom, pa.top - pb.bottom);
    expect(apart).toBeGreaterThanOrEqual(0.5 * IN - 1);
    const summary = Engine.getLayoutSummary()!;
    expect(summary.offNames).toEqual([]);
    expect(summary.usedLength).toBeCloseTo(5.5, 0);
    expect(summary.usedLength + summary.leftLength).toBeCloseTo(12, 1);

    // A bigger piece: it's placed first, and then the other two don't fit
    addPiece("C", 32 * IN, 0, 8 * IN, 8 * IN);
    const res = Engine.autofitPieces();
    expect(res.unplacedNames.sort()).toEqual(["A", "B"]);
    expect(Engine.getLayoutSummary()!.offNames.sort()).toEqual(["A", "B"]);
  });

  it("saves the layout in the pattern, and puts it back on opening", () => {
    addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    const back = addPiece("Back", 400, 100, 200, 300, { count: 2, raw: "" });
    Object.assign(Engine.settings.fabricDimensions, { width: 20, length: 12, unit: "in", gap: 0.5, folded: false, directional: true });
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    Engine.autofitPieces();
    const backAt = placed(back).clone();
    const copyAt = placed(copyLayers()[0]).clone();
    // Saved from another tool: the copies are made for saving, then taken away again
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    const svg = Engine.exportSVG();
    expect(copyLayers()).toHaveLength(0);
    expect(scope.project.layers.some((l) => l.data?.isLayoutFabric)).toBe(false);
    expect(svg).toContain("Back (2)");
    expect(svg).toContain("pattern-projector-layout");

    // Opened again
    const saved = Engine.readLayoutMetadata(svg)!;
    expect(saved.fabric).toMatchObject({ width: 20, length: 12, gap: 0.5, directional: true });
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
    const root = reopened.project.importSVG(prepared) as paper.Item;
    const corner = Engine.takeLayoutFromImport(root)!;
    root.translate(corner.multiply(-1));
    Engine.unpackImportedSvgLayers(root, "pattern.svg");
    root.remove();
    const layers = Engine.getPatternLayers();
    expect(layers.map((l) => l.name).sort()).toEqual(["Back", "Front"]);
    const reBack = layers.find((l) => l.name === "Back")!;
    expect(placed(reBack).left).toBeCloseTo(backAt.left, 0);
    expect(placed(reBack).top).toBeCloseTo(backAt.top, 0);
    expect(reopened.project.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf })).toHaveLength(0);

    // Lay out again: the copy where it was
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();
    const reCopy = reopened.project.layers.filter((l) => Engine.isLayoutCopy(l));
    expect(reCopy).toHaveLength(1);
    expect(placed(reCopy[0]).left).toBeCloseTo(copyAt.left, 0);
  });
});
