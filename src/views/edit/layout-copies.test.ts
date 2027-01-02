import { describe, it, expect, beforeEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { writePatternBlock } from "@/lib/pattern-block";
import { layoutLayerAt } from "./layout-pieces";
import { handleCuttingLinePickTap, setOpenCuttingPiece, setPickingLine } from "./cutting";

describe("Edit View: cutting pieces on the fabric layout", () => {
  let scope: paper.PaperScope;
  const IN = 96;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    // Laid out already (Fit on fabric used): Lay out shows the copies.
    Engine.settings.fabrics.forEach((f) => Object.assign(f, { laidOut: true, width: 45, unit: "in" }));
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

  const copyLayers = () => Engine.layoutCopies();
  /** Where a layer's pattern is (not the selection boxes drawn in it). */
  const placed = (l: paper.Group) => Engine.getLayerContentBounds(l)!;
  const halves = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf });
  /** A piece's copies on the fabric, in order. */
  const copiesOf = (name: string) => copyLayers().filter((l) => l.data.layoutCopyOf === name);
  /** Where a copy is on the fabric, from the fabric's corner. */
  const onFabric = (l: paper.Group) => {
    const b = placed(l).clone();
    b.point = b.point.subtract(Engine.fabricOrigin());
    return b;
  };

  it("fits a saved piece whose grainline is only kept as points", () => {
    const layer = addPiece("Front", 100, 100, 400, 800);
    const grain = layer.getItems({ match: (i: paper.Item) => !!i.data?.isGrainline })[0];
    // As a saved pattern opens: the points as lists, and no line directly in the group.
    grain.data = { isGrainline: true, startPt: ["Point", 300, 120], endPt: ["Point", 300, 880] };
    grain.firstChild.remove();
    new scope.Group({ parent: grain, children: [new scope.Path.Line({ from: [300, 120], to: [300, 880], strokeColor: "#000" })] });
    expect(Engine.autofitPieces().placedCount).toBeGreaterThan(0);
  });

  it("guesses a side with no seam allowance as the fold", () => {
    // Taller than wide, no grainline: the longest side would be the guess. The top has no allowance.
    const layer = new scope.Layer({ name: "Front", data: { cutInfo: { count: 1, onFold: true, raw: "Cut 1 on fold" } } });
    const cut = new scope.Path.Rectangle({ from: [100, 100], to: [460, 600], strokeColor: "#000" });
    const stitch = new scope.Path.Rectangle({ from: [160, 100], to: [400, 540], strokeColor: "#000" });
    expect(Engine.getFoldEdge(layer)!.a.y).not.toBe(Engine.getFoldEdge(layer)!.b.y);
    Engine.adoptPrintedSeamAllowance(stitch, cut, true);
    const fold = Engine.getFoldEdge(layer)!;
    expect([fold.a.y, fold.b.y]).toEqual([100, 100]);
  });

  it("guesses the side with a \"place on fold\" bracket beside it as the fold", () => {
    // Taller than wide, with a grainline down it: a long side would be the guess. The bracket is by the top.
    const layer = addPiece("Front", 100, 100, 400, 800, { count: 1, onFold: true, raw: "Cut 1 on fold" });
    const sideFold = Engine.getFoldEdge(layer)!;
    expect(Math.round(sideFold.a.x)).toBe(Math.round(sideFold.b.x));
    new scope.Path({ segments: [[160, 102], [160, 150], [440, 150], [440, 102]], strokeColor: "#000", parent: layer });
    const fold = Engine.getFoldEdge(layer)!;
    expect([fold.a.y, fold.b.y]).toEqual([100, 100]);
  });

  it("a piece drawn as PDFs do: sides that are curves straight to the eye, the fold left undrawn, and a grainline in two halves", () => {
    // As a "Skirt lower panel" came from a PDF: three sides in one open line, the left and right
    // drawn as curves along the side, and the bottom (the fold) not drawn.
    const layer = new scope.Layer({ name: "Lower panel", data: { cutting: { rows: [{ fabric: "main", count: 1, onFold: true }], confirmed: true } } });
    new scope.Path({ pathData: "M200,1300c-11.10756,-167.12299 -70.30092,-1057.81411 -70.30092,-1057.81411l1968.74362,-130.83916c0,0 59.36895,893.31571 70.35014,1058.54707", strokeColor: "#000" });
    // The grainline's two halves, with the name between them, not quite in line.
    new scope.Path({ pathData: "M300,1000l-6.45303,-93.42993", strokeColor: "#000" });
    new scope.Path({ pathData: "M275,560l5.98345,93.46052", strokeColor: "#000" });
    const lines = Engine.getStraightLines(layer);
    // All four sides can be the fold, the one not drawn too.
    expect(lines.filter((l) => l.outline)).toHaveLength(4);
    const fold = Engine.getFoldEdge(layer)!;
    const bottom = fold.a.add(fold.b).divide(2);
    expect(Engine.findLineAt(layer, bottom, 12)?.kind).toBe("fold");
    expect(Engine.setFoldEdgeAt(layer, bottom, 12)).toBe(true);
    expect(Engine.isFoldPicked(layer)).toBe(true);
    // The left side, though it's a curve.
    expect(Engine.setFoldEdgeAt(layer, new scope.Point(165, 771), 12)).toBe(true);
    const left = Engine.getFoldEdge(layer)!;
    expect(Math.round(Math.min(left.a.x, left.b.x))).toBe(130);
    // The grainline's halves are one line to pick.
    const grain = Engine.findLineAt(layer, new scope.Point(297, 950), 12)!;
    expect(grain.kind).toBe("grain");
    expect(grain.a.getDistance(grain.b)).toBeGreaterThan(400);
  });

  it("doesn't take a line along a side that doesn't reach it as a fold bracket", () => {
    const layer = addPiece("Front", 100, 100, 400, 800, { count: 1, onFold: true, raw: "Cut 1 on fold" });
    new scope.Path({ segments: [[160, 180], [160, 150], [440, 150], [440, 180]], strokeColor: "#000", parent: layer });
    const fold = Engine.getFoldEdge(layer)!;
    expect(Math.round(fold.a.x)).toBe(Math.round(fold.b.x));
  });

  it("doesn't guess a dart as the fold, though it has no seam allowance either", () => {
    // A long dart up from the bottom, drawn on both lines, longer than the top with no allowance.
    const layer = new scope.Layer({ name: "Front", data: { cutInfo: { count: 1, onFold: true, raw: "Cut 1 on fold" } } });
    const cut = new scope.Path({ segments: [[100, 100], [460, 100], [460, 600], [320, 600], [280, 180], [240, 600], [100, 600]], closed: true, strokeColor: "#000" });
    const stitch = new scope.Path({ segments: [[160, 100], [400, 100], [400, 540], [314.2857, 540], [280, 180], [245.7143, 540], [160, 540]], closed: true, strokeColor: "#000" });
    Engine.adoptPrintedSeamAllowance(stitch, cut, true);
    const fold = Engine.getFoldEdge(layer)!;
    expect([fold.a.y, fold.b.y]).toEqual([100, 100]);
  });

  it("doesn't guess a side that cuts through the piece as the fold, though it's the longest", () => {
    // The left is the fold. The right is one straight line from the shoulder to the hem, past an armhole and hip that stick out.
    const layer = new scope.Layer({ name: "Back", data: { cutInfo: { count: 1, onFold: true, raw: "Cut 1 on fold" } } });
    new scope.Path({ segments: [[100, 200], [300, 60], [340, 1010], [480, 1010], [480, 1060], [100, 1060]], closed: true, strokeColor: "#000" });
    const fold = Engine.getFoldEdge(layer)!;
    expect([fold.a.x, fold.b.x]).toEqual([100, 100]);
  });

  it("starts each piece's cut choice from its cutting note, and guesses the fold", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "Cut 1 on fold" }, true);
    const sleeve = addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "Cut 2" });
    const collar = addPiece("Collar", 700, 100, 200, 100, { count: 2, onFold: true, raw: "Cut 2 on fold" });
    const facing = addPiece("Facing", 700, 300, 100, 100);
    expect(Engine.getCutChoice(front)).toBe("fold");
    expect(Engine.getCutChoice(sleeve)).toBe("pair");
    expect(Engine.getCutChoice(collar)).toBe("pairFold");
    // No note: a pair, as most pieces are
    expect(Engine.getCutChoice(facing)).toBe("pair");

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

  it("adds the copies only once Fit on fabric is used", () => {
    addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "" });
    Object.assign(Engine.activeFabric(), { width: 45, length: 0, unit: "in", laidOut: false, placements: {} });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(copyLayers()).toHaveLength(0);

    const res = Engine.autofitPieces();
    expect(res.placedCount).toBe(2);
    expect(copyLayers().map((l) => l.name)).toEqual(["Sleeve (1)", "Sleeve (2)"]);
    // Back in Lay out later: still laid out, with its copies
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(copyLayers()).toHaveLength(2);
  });

  it("shows the copies on the fabric beside the pattern, whatever the tool, and keeps them out of the pattern", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    const sleeve = addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "" });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    // The front's copy, opened out: its other half is against it, mirrored across the fold
    expect(halves()).toHaveLength(1);
    const frontCopy = copiesOf("Front")[0];
    expect(halves()[0].parent).toBe(frontCopy);
    const half = Engine.getPieceOutline(halves()[0])!.bounds;
    const fold = Engine.getFoldEdge(frontCopy)!;
    expect(half.right).toBeCloseTo(fold.a.x, 3);
    expect(half.width).toBeCloseTo(200, 3);
    // The sleeve's pair, one turned over, on the fabric beside the pattern. The pieces stay put.
    expect(copyLayers().map((l) => l.name)).toEqual(["Front (1)", "Sleeve (1)", "Sleeve (2)"]);
    for (const copy of copyLayers()) expect(copy.bounds.left).toBeGreaterThan(sleeve.bounds.right);
    expect(placed(front).left).toBeCloseTo(100, 3);
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(["Front", "Sleeve"]);

    // Not saved, not in the history, not downloaded; still on screen afterwards
    Engine.snapshotProject();
    expect(Engine.settings.paperJSON).not.toContain("isLayoutCopy");
    expect(Engine.exportSVG()).not.toContain("Sleeve (2)");
    expect(copyLayers()).toHaveLength(3);
    expect(halves()).toHaveLength(1);

    // Hiding the fabrics takes them away
    Engine.settings.showFabrics = false;
    Engine.syncLayoutCopies();
    expect(copyLayers()).toHaveLength(0);
    expect(halves()).toHaveLength(0);
    Engine.settings.showFabrics = true;
    Engine.syncLayoutCopies();
    expect(copyLayers()).toHaveLength(3);
  });

  it("keeps where a copy was put, through closing Lay out, undo and reopening", () => {
    const sleeve = addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "" });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    // As on opening: saved first, so the history starts from the pattern as it is
    Engine.snapshotProject();
    Engine.resetHistory();
    const startX = placed(copyLayers()[0]).left;

    // Moved and turned on the layout
    Engine.pushHistory();
    Engine.rotateLayerItems(copyLayers()[0], 90);
    Engine.translateLayerItems(copyLayers()[0], new scope.Point(300, 50));
    Engine.snapshotProject(); // what saving after a change does
    Engine.commitHistory();
    const moved = placed(copyLayers()[0]).clone();
    expect(Engine.activeFabric().placements["Sleeve"][0]).toHaveLength(6);
    expect(sleeve.data.layout).toBeUndefined();

    // Closed and opened again
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(placed(copyLayers()[0]).left).toBeCloseTo(moved.left, 3);
    expect(placed(copyLayers()[0]).width).toBeCloseTo(moved.width, 3);

    // Undo puts it back where it started
    expect(Engine.undo()).toBe(true);
    expect(copyLayers()).toHaveLength(2);
    expect(placed(copyLayers()[0]).left).toBeCloseTo(startX, 3);
  });

  it("turns a copy over or a quarter turn where it is, and keeps it that way", () => {
    addPiece("Sleeve", 400, 100, 200, 300, { count: 1, raw: "" });
    Engine.syncLayoutCopies();
    const copy = () => copiesOf("Sleeve")[0];
    const center = placed(copy()).center.clone();
    Engine.turnCopies([copy()], "quarter");
    Engine.syncLayoutCopies();
    expect(placed(copy()).width).toBeCloseTo(300, 0);
    expect(placed(copy()).center.getDistance(center)).toBeLessThan(1);
    Engine.turnCopies([copy()], "over");
    Engine.syncLayoutCopies();
    const [a, b, c, d] = Engine.activeFabric().placements["Sleeve"][0];
    // Turned over: the placement mirrors.
    expect(a * d - b * c).toBeLessThan(0);
    expect(placed(copy()).center.getDistance(center)).toBeLessThan(1);
  });

  it("turns several copies upside down together, about the middle of them all", () => {
    addPiece("Sleeve", 400, 100, 200, 300, { count: 1, raw: "" });
    addPiece("Cuff", 800, 100, 100, 50, { count: 1, raw: "" });
    Engine.syncLayoutCopies();
    const all = () => placed(copyLayers()[0]).unite(placed(copyLayers()[1]));
    const box = all().clone();
    const cuffTop = placed(copiesOf("Cuff")[0]).top;
    Engine.turnCopies(copyLayers(), "upsideDown");
    Engine.syncLayoutCopies();
    expect(all().center.getDistance(box.center)).toBeLessThan(0.01);
    expect(placed(copiesOf("Cuff")[0]).bottom).toBeCloseTo(box.top + box.bottom - cuffTop, 3);
  });

  it("lays out only the pieces chosen, with their copies, and on folded fabric along the fold", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    addPiece("Sleeve", 400, 100, 200, 300, { count: 2, raw: "" });
    const facing = addPiece("Facing", 700, 300, 100, 100);
    Engine.setCutChoice(facing, "skip");
    Object.assign(Engine.activeFabric(), { width: 45, length: 60, unit: "in" });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();

    const res = Engine.autofitPieces();
    // Front (unfolded), Sleeve and its mirrored copy
    expect(res.placedCount).toBe(3);
    expect(res.unplacedNames).toEqual([]);
    const fabricRight = 45 * IN;
    expect(copyLayers().map((l) => l.data.layoutCopyOf)).toEqual(["Front", "Sleeve", "Sleeve"]);
    for (const l of copyLayers()) {
      expect(onFabric(l).right).toBeLessThanOrEqual(fabricRight);
      expect(onFabric(l).left).toBeGreaterThanOrEqual(0);
    }
    // The piece left out has no copies, and stays in the pattern
    expect(copiesOf("Facing")).toHaveLength(0);
    expect(facing.visible).toBe(true);

    // Folded fabric: no other half, and one sleeve cuts the pair; the front's fold goes on the fabric's fold
    Engine.activeFabric().folded = true;
    Engine.syncLayoutCopies();
    expect(halves()).toHaveLength(0);
    expect(copyLayers()).toHaveLength(2);
    const folded = Engine.autofitPieces();
    expect(folded.placedCount).toBe(2);
    expect(folded.notOnFoldNames).toEqual([]);
    const frontCopy = copiesOf("Front")[0];
    const corner = Engine.fabricOrigin();
    const fold = Engine.getFoldEdge(frontCopy)!;
    expect(fold.a.x - corner.x).toBeCloseTo(0, 3);
    expect(fold.b.x - corner.x).toBeCloseTo(0, 3);
    expect(onFabric(frontCopy).left).toBeCloseTo(0, 3);
    // Everything on the half of the fabric next to the fold
    expect(onFabric(frontCopy).right).toBeLessThanOrEqual(fabricRight / 2);
    // The front itself never moved
    expect(placed(front).left).toBeCloseTo(100, 3);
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
    Object.assign(Engine.activeFabric(), { width: 16, length: 12, unit: "in" });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    expect(halves()).toHaveLength(1);
    Engine.autofitPieces();
    const a = placed(copiesOf("Front")[0]);
    const b = placed(copiesOf("Back")[0]);
    expect(placed(back).left).toBeCloseTo(400, 3);
    expect(a.width).toBeCloseTo(400, 0); // unfolded
    expect(a.intersects(b.expand(-2))).toBe(false);
  });

  it("a tap on a side of a piece's other half, or of its copy, moves the piece's fold there", () => {
    // Front is cut twice on the fold, so it's opened out and has a copy, also opened out.
    const front = addPiece("Front", 100, 100, 200, 400, { count: 2, onFold: true, raw: "" }, true);
    Object.assign(Engine.activeFabric(), { width: 30, length: 20, unit: "in" });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    setOpenCuttingPiece("Front");
    const onChange = vi.fn();
    const foldX = () => Math.round(Engine.getFoldEdge(front)!.a.x);
    const isFoldTop = () => {
      const f = Engine.getFoldEdge(front)!;
      return Math.round(f.a.y) === Math.round(f.b.y);
    };
    expect(foldX()).toBe(100);

    // The half's top runs along the top of the piece, turned over the fold: the piece's top.
    const half = halves().find((h) => h.parent.data.layoutCopyOf === "Front")!;
    setPickingLine("fold");
    handleCuttingLinePickTap(new scope.Point(half.bounds.center.x, half.bounds.top), 1, onChange);
    expect(isFoldTop()).toBe(true);
    Engine.syncLayoutCopies();

    // The copy's left side (wherever it went): the piece's left side again.
    const copy = copyLayers().find((l) => l.data.layoutCopyOf === "Front")!;
    const outline = Engine.getPieceOutline(copy)!;
    const side = Engine.straightRuns(outline).sort((a, b) => b.length - a.length)[0];
    const mid = side.from.add(side.to).divide(2);
    setPickingLine("fold");
    handleCuttingLinePickTap(mid, 1, onChange);
    expect(isFoldTop()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("says how much fabric is used and left, and which pieces don't fit, with the space chosen between pieces", () => {
    const one = { count: 1, raw: "" };
    addPiece("A", 20 * IN, 0, 4 * IN, 5 * IN, one);
    addPiece("B", 26 * IN, 0, 4 * IN, 5 * IN, one);
    Object.assign(Engine.activeFabric(), { width: 10, length: 12, unit: "in", gap: 0.5 });
    Engine.settings.activeTool = "select";
    expect(Engine.getLayoutSummary()).toBeNull(); // nothing on the fabric yet: no summary
    Engine.autofitPieces();
    // Half an inch apart
    const [pa, pb] = [placed(copiesOf("A")[0]), placed(copiesOf("B")[0])];
    const apart = Math.max(pb.left - pa.right, pa.left - pb.right, pb.top - pa.bottom, pa.top - pb.bottom);
    expect(apart).toBeGreaterThanOrEqual(0.5 * IN - 1);
    const summary = Engine.getLayoutSummary()!;
    expect(summary.offNames).toEqual([]);
    expect(summary.usedLength).toBeCloseTo(5.5, 0);
    expect(summary.usedLength + summary.leftLength).toBeCloseTo(12, 1);

    // A bigger piece: it's placed first, and the other two go on past the fabric's end, which
    // stays as long as it was: more fabric is needed
    addPiece("C", 32 * IN, 0, 8 * IN, 8 * IN, one);
    const res = Engine.autofitPieces();
    expect(res.unplacedNames).toEqual([]);
    expect(Engine.activeFabric().length).toBe(12);
    const short = Engine.getLayoutSummary()!;
    expect(short.offNames).toEqual([]);
    expect(short.leftLength).toBe(0);
    expect(onFabric(copiesOf("A")[0]).bottom > 12 * IN || onFabric(copiesOf("B")[0]).bottom > 12 * IN).toBe(true);
    expect(short.moreLength).toBeCloseTo(short.neededPx / IN - 12, 5);
    expect(short.moreLength).toBeGreaterThan(0);

    // A piece wider than the fabric still doesn't fit
    addPiece("D", 44 * IN, 0, 11 * IN, 2 * IN, one);
    expect(Engine.autofitPieces().unplacedNames).toContain("D");
    expect(Engine.getLayoutSummary()!.offNames).toEqual(["D"]);
  });

  it("saves the layout in the pattern, and puts it back on opening", () => {
    const front = addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    const back = addPiece("Back", 400, 100, 200, 300, { count: 2, raw: "" });
    Object.assign(Engine.activeFabric(), { width: 20, length: 12, unit: "in", gap: 0.5, folded: false, nap: true });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    Engine.autofitPieces();
    // Where things are from the front (saving crops the pattern to what's drawn)
    const backAt = placed(back).topLeft.subtract(placed(front).topLeft);
    const copyAt = onFabric(copyLayers()[0]).topLeft;
    // Saved: each fabric a layer with its copies, then as it was again
    Engine.settings.activeTool = "select";
    const svg = Engine.exportSVG();
    expect(copyLayers()).toHaveLength(3);
    expect(scope.project.layers.some((l) => l.data?.isLayoutFabric)).toBe(false);
    expect(svg).toContain("Back (2)");
    expect(svg).toContain("https://patternprojector.com/ns/1");

    // Opened again
    const saved = Engine.readLayoutMetadata(svg)!;
    expect(saved.fabrics[0]).toMatchObject({ width: 20, length: 12, gap: 0.5, nap: true });
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
    const root = reopened.project.importSVG(prepared) as paper.Item;
    // The fabric is a page beside the pattern: nothing to move back
    expect(Engine.takeLayoutFromImport(root)).toBeNull();
    Engine.unpackImportedSvgLayers(root, "pattern.svg");
    root.remove();
    const layers = Engine.getPatternLayers();
    expect(layers.map((l) => l.name).sort()).toEqual(["Back", "Front"]);
    const reBack = layers.find((l) => l.name === "Back")!;
    const reFront = layers.find((l) => l.name === "Front")!;
    expect(placed(reBack).topLeft.subtract(placed(reFront).topLeft).getDistance(backAt)).toBeLessThan(1);
    expect(reopened.project.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf })).toHaveLength(0);

    // Lay out again: the copy where it was
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    const reCopy = Engine.layoutCopies();
    expect(reCopy.map((l) => l.name)).toEqual(["Front (1)", "Back (1)", "Back (2)"]);
    expect(onFabric(reCopy[0]).topLeft.getDistance(copyAt)).toBeLessThan(1);
  });

  it("saves each fabric as a page of <use>s of its pieces, and reads back where another app moved one", () => {
    addPiece("Front", 100, 100, 200, 400, { count: 1, onFold: true, raw: "" }, true);
    addPiece("Back", 400, 100, 200, 300, { count: 2, raw: "" });
    Object.assign(Engine.activeFabric(), { width: 20, length: 12, unit: "in", gap: 0.5, folded: false, nap: true });
    Engine.syncLayoutCopies();
    Engine.autofitPieces();
    const at = (name: string, index: number) => onFabric(copiesOf(name)[index]).center;
    const backAt = at("Back", 1);
    const frontAt = at("Front", 0);

    const svg = Engine.exportSVG();
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    const root = doc.documentElement;
    // The pattern is the viewBox; the fabric a page beside it, as a view and an Inkscape page.
    const [, , vbWidth] = root.getAttribute("viewBox")!.split(" ").map(Number);
    expect(vbWidth).toBeLessThan(600);
    const views = Array.from(root.querySelectorAll("view")).map((v) => [v.id, v.querySelector("title")?.textContent]);
    expect(views).toEqual([["page-pattern", "Pattern"], ["page-main", "Main"]]);
    expect(Array.from(root.getElementsByTagName("inkscape:page")).map((p) => p.getAttribute("inkscape:label"))).toEqual(["Pattern", "Main"]);
    // The fabric: its title, its outline, and a <use> for each copy (the front's other half too).
    const fabric = root.querySelector('g[data-fabric="main"]')!;
    expect(fabric.querySelector("title")?.textContent).toBe("Main");
    const uses = Array.from(fabric.querySelectorAll("use")).map((u) => u.getAttribute("href"));
    expect(uses).toEqual(["#Front", "#Front", "#Back", "#Back"]);
    expect(fabric.querySelectorAll("[data-piece]")).toHaveLength(0);

    // Moved in another app: Back's second copy 100 to the right.
    const moved = Array.from(fabric.querySelectorAll("use")).find((u) => u.getAttribute("data-paper-data")!.includes('"layoutCopyIndex":1'))!;
    moved.setAttribute("transform", `translate(100 0) ${moved.getAttribute("transform")}`);
    const edited = new XMLSerializer().serializeToString(doc);

    // Opened again, with the places it was saved with forgotten: read from the file.
    Engine.activeFabric().placements = {};
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const { svg: prepared } = Engine.prepareSvgForPaperImport(edited);
    const imported = reopened.project.importSVG(prepared) as paper.Item;
    expect(Engine.takeLayoutFromImport(imported)).toBeNull();
    Engine.unpackImportedSvgLayers(imported, "pattern.svg");
    imported.remove();
    Engine.takeImportedPlacements();
    expect(Engine.getPatternLayers().map((l) => l.name).sort()).toEqual(["Back", "Front"]);
    Engine.syncLayoutCopies();
    expect(at("Front", 0).getDistance(frontAt)).toBeLessThan(1);
    expect(at("Back", 1).subtract(backAt).x).toBeCloseTo(100, 0);
    expect(at("Back", 1).subtract(backAt).y).toBeCloseTo(0, 0);
  });

  it("shows a piece's lines on a layer on the fabric too, and reads its copies back when its name isn't an id", () => {
    Engine.settings.patternLayers = [{ id: "size-12", name: "12", visible: true }];
    const name = "Bodice back (2)";
    const back = addPiece(name, 100, 100, 200, 300, { count: 2, raw: "" });
    // The outline is on the size's layer; the grainline is on none.
    back.firstChild.data = { layer: "size-12" };
    Engine.syncLayoutCopies();
    Engine.autofitPieces();
    const at = (index: number) => onFabric(copiesOf(name)[index]).center;
    const before = [at(0), at(1)];

    const svg = Engine.exportSVG();
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    // Each copy shows the piece and its part on the layer (hidden with the layer).
    const copies = Array.from(doc.querySelectorAll('g[data-fabric="main"] > g'));
    expect(copies).toHaveLength(2);
    const shown = Array.from(copies[0].querySelectorAll("use")).map((u) => [
      doc.getElementById(u.getAttribute("href")!.slice(1))?.closest("g[data-layer]")?.getAttribute("data-layer") ?? null,
      u.getAttribute("data-layer"),
    ]);
    expect(shown).toEqual([[null, null], ["size-12", "size-12"]]);

    // Opened again, with the places it was saved with forgotten: read from the file.
    Engine.activeFabric().placements = {};
    const reopened = new paper.PaperScope();
    reopened.setup(new paper.Size(2000, 1500));
    Engine.setPaperScope(reopened);
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
    const imported = reopened.project.importSVG(prepared) as paper.Item;
    Engine.takeLayoutFromImport(imported);
    Engine.unpackImportedSvgLayers(imported, "pattern.svg");
    imported.remove();
    Engine.takeImportedPlacements();
    Engine.syncLayoutCopies();
    expect(at(0).getDistance(before[0])).toBeLessThan(1);
    expect(at(1).getDistance(before[1])).toBeLessThan(1);
  });

  it("with only a width, laying out sets the length to what it uses", () => {
    addPiece("Front", 100, 100, 200, 400);
    addPiece("Back", 400, 100, 200, 300);
    Object.assign(Engine.activeFabric(), { width: 10, length: 0, unit: "in", gap: 0 });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();

    const res = Engine.autofitPieces();
    // Two pieces, each a guessed pair
    expect(res.placedCount).toBe(4);
    // Rounded up as fabric's sold: to ⅛ yd (4.5 in)
    expect(Engine.activeFabric().length).toBe(Math.ceil(res.usedLengthPx / IN / 4.5 - 1e-6) * 4.5);
    expect(Engine.activeFabric().length).toBeGreaterThan(0);
    expect(Engine.activeFabric().length).toBeLessThanOrEqual(7);
  });

  it("keeps the length up with the layout until it's typed", () => {
    const back = addPiece("Back", 800, 100, 600, 1200);
    addPiece("Front", 100, 100, 600, 1400);
    const fab = Engine.activeFabric();
    Object.assign(fab, { width: 10, length: 0, unit: "in", gap: 0 });
    Engine.autofitPieces();
    const both = fab.length;
    // Fitted again with a piece hidden: shorter.
    Engine.setLayerVisible(back, false);
    Engine.autofitPieces();
    expect(fab.length).toBeLessThan(both);
    // A piece moved down: longer, by eighths of a yard. Moved back up: as it was.
    const fitted = fab.length;
    const move = (y: number) => {
      Engine.translateLayerItems(copiesOf("Front")[0], new scope.Point(0, y));
      Engine.recordLayoutCopyPlacements();
    };
    move(20 * IN);
    expect(fab.length).toBeGreaterThanOrEqual(20);
    expect(fab.length % 4.5).toBeCloseTo(0);
    move(-20 * IN);
    expect(fab.length).toBe(fitted);
    // Typed (as an older pattern's is taken to be): it stays.
    delete fab.autoLength;
    fab.length = 12;
    move(20 * IN);
    Engine.autofitPieces();
    expect(fab.length).toBe(12);
  });

  /**
   * A front cut on the fold, as a pattern draws it: the fold side split at a notch, a longer side
   * seam, the cutting note in the middle, and a "place on fold" bracket and label outside the fold.
   */
  function frontOnFold() {
    const layer = new scope.Layer({ name: "Front" });
    layer.data = { cutInfo: { count: 1, onFold: true, raw: "Cut 1 on fold" } };
    new scope.Path({ segments: [[1000, 100], [1000, 900], [1000, 1700], [400, 1700], [300, 900], [400, 100]], closed: true, strokeColor: "#000" });
    new scope.Path({ segments: [[1000, 400], [1060, 400], [1060, 1400], [1000, 1400]], strokeColor: "#000" });
    new scope.PointText({ point: [1070, 900], content: "PLACE ON FOLD", fontSize: 14, fillColor: "#000" });
    new scope.PointText({ point: [550, 600], content: "CUT 1 ON FOLD", fontSize: 14, fillColor: "#000" });
    const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
    grain.addChild(new scope.Path.Line({ from: [650, 300], to: [650, 1500], strokeColor: "#000" }));
    return layer;
  }

  it("finds the fold of a piece cut on the fold, and unfolds it there", () => {
    const front = frontOnFold();
    const fold = Engine.getFoldEdge(front)!;
    expect([Math.round(fold.a.x), Math.round(fold.b.x)]).toEqual([1000, 1000]);
    expect(Math.round(Math.abs(fold.b.y - fold.a.y))).toBe(1600);

    Object.assign(Engine.activeFabric(), { width: 60, length: 40, unit: "in", gap: 0, folded: false });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    // Opened out across the copy's fold
    const copyFold = Engine.getFoldEdge(copiesOf("Front")[0])!;
    const half = Engine.getPieceOutline(halves()[0])!;
    expect(half.bounds.left).toBeCloseTo(copyFold.a.x, 3);
    expect(half.bounds.width).toBeCloseTo(700, 3);
  });

  it("on folded fabric, puts the fold line on the fabric's fold, labels and all", () => {
    const front = frontOnFold();
    Object.assign(Engine.activeFabric(), { width: 60, length: 40, unit: "in", gap: 0, folded: true });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    const res = Engine.autofitPieces();
    expect(res.notOnFoldNames).toEqual([]);
    const corner = Engine.fabricOrigin();
    const fold = Engine.getFoldEdge(copiesOf("Front")[0])!;
    expect(Math.abs(fold.a.x - corner.x)).toBeLessThan(0.5);
    expect(Math.abs(fold.b.x - corner.x)).toBeLessThan(0.5);
    // The piece stays where it is
    expect(Math.round(Engine.getFoldEdge(front)!.a.x)).toBe(1000);
    expect(Engine.getLayoutSummary()!.offNames).toEqual([]);
  });

  /** The front's outline as it can come in: traced with the pen and left open at the fold, as
   * separate lines, or as one compound shape. Its fold is the straight side at x = 1000. */
  const outlines: Record<string, () => void> = {
    "traced and left open at the fold": () => {
      new scope.Path({ segments: [[1000, 1700], [400, 1700], [300, 900], [400, 100], [1000, 100]], strokeColor: "#000" });
    },
    "drawn as separate lines": () => {
      new scope.Path({ segments: [[1000, 100], [1000, 1700]], strokeColor: "#000" });
      new scope.Path({ segments: [[400, 1700], [1000, 1700]], strokeColor: "#000" });
      new scope.Path({ segments: [[400, 1700], [300, 900], [400, 100]], strokeColor: "#000" });
      new scope.Path({ segments: [[1000, 100], [400, 100]], strokeColor: "#000" });
      new scope.Path.Circle({ center: [600, 500], radius: 6, strokeColor: "#000" });
    },
    "a compound shape": () => {
      new scope.CompoundPath({
        children: [
          new scope.Path({ segments: [[1000, 100], [1000, 1700], [400, 1700], [300, 900], [400, 100]], closed: true }),
          new scope.Path.Circle({ center: [600, 500], radius: 6 }),
        ],
        strokeColor: "#000",
      });
    },
  };
  for (const [how, draw] of Object.entries(outlines)) {
    it(`unfolds and lines up a piece on the fold ${how}`, () => {
      const front = new scope.Layer({ name: "Front" });
      front.data = { cutInfo: { count: 1, onFold: true, raw: "Cut 1 on fold" } };
      draw();
      const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
      grain.addChild(new scope.Path.Line({ from: [650, 300], to: [650, 1500], strokeColor: "#000" }));
      const fold = Engine.getFoldEdge(front)!;
      expect([Math.round(fold.a.x), Math.round(fold.b.x)]).toEqual([1000, 1000]);

      Object.assign(Engine.activeFabric(), { width: 60, length: 40, unit: "in", gap: 0, folded: false });
      Engine.settings.activeTool = "select";
      Engine.syncLayoutCopies();
      const copyFold = Engine.getFoldEdge(copiesOf("Front")[0])!;
      const half = Engine.getPieceOutline(halves()[0])!;
      expect(half.bounds.left).toBeCloseTo(copyFold.a.x, 3);
      expect(half.bounds.width).toBeCloseTo(700, 3);

      Engine.activeFabric().folded = true;
      Engine.syncLayoutCopies();
      expect(halves()).toHaveLength(0);
      expect(Engine.autofitPieces().notOnFoldNames).toEqual([]);
      const corner = Engine.fabricOrigin();
      const placed = Engine.getFoldEdge(copiesOf("Front")[0])!;
      expect(Math.abs(placed.a.x - corner.x)).toBeLessThan(0.5);
      expect(Math.abs(placed.b.x - corner.x)).toBeLessThan(0.5);
    });
  }

  it("takes the width and length in inches, yards, centimetres or metres, and says how much fabric in yards or metres", () => {
    const fab = Engine.activeFabric();
    Object.assign(fab, { width: 45, length: 108, gap: 0.5, unit: "in" });
    expect(Engine.getFabricUnits()).toEqual({ width: "in", length: "yd" });
    expect(Engine.toFabricUnit(fab.length, "yd")).toBe(3);
    expect(Engine.formatFabricSize(Engine.toFabricUnit(81, "yd"), "yd")).toBe("2 1/4");
    expect(Engine.formatFabricSize(1.3, "yd")).toBe("1.3");
    expect(Engine.formatFabricLength(40, "up")).toBe("1 1/8 yd");
    expect(Engine.formatFabricLength(40, "down")).toBe("1 yd");

    // Metres for the length: the fabric goes metric, the width with it, and the numbers stay
    Engine.setFabricUnit("length", "m");
    expect(fab.unit).toBe("cm");
    expect(Engine.getFabricUnits()).toEqual({ width: "cm", length: "m" });
    expect(fab).toMatchObject({ width: 45, length: 300, gap: 0.5 });
    expect(Engine.formatFabricLength(123, "up")).toBe("1.3 m");

    // Back to inches for the width: yards for the length
    Engine.setFabricUnit("width", "in");
    expect(Engine.getFabricUnits()).toEqual({ width: "in", length: "yd" });
    expect(fab).toMatchObject({ width: 45, length: 108, gap: 0.5 });

    // Inches for the length: 3 yards is now 3 inches, and the width's left alone
    Engine.setFabricUnit("length", "in");
    expect(fab).toMatchObject({ width: 45, length: 3, unit: "in" });
  });

  it("picks the piece pressed while laying out, not a touching neighbour or one whose box overlaps", () => {
    // Touching pieces, the second drawn on top: a press just inside the first, by their shared edge
    const left = addPiece("Left", 100, 100, 300, 400);
    const right = addPiece("Right", 400, 100, 300, 400);
    // A triangle whose box covers the gap below the left piece
    const tri = new scope.Layer({ name: "Triangle" });
    new scope.Path({ segments: [[100, 520], [700, 520], [700, 900]], closed: true, strokeColor: "#000" });
    Engine.settings.activeTool = "select";
    expect(layoutLayerAt(new scope.Point(395, 300), 14)).toBe(left);
    expect(layoutLayerAt(new scope.Point(405, 300), 14)).toBe(right);
    // Inside the triangle's box but not the triangle: nothing there (the canvas pans)
    expect(layoutLayerAt(new scope.Point(150, 800), 14)).toBeNull();
    expect(layoutLayerAt(new scope.Point(650, 600), 14)).toBe(tri);
    // Just outside a piece, near its edge: that piece
    expect(layoutLayerAt(new scope.Point(95, 300), 14)).toBe(left);
  });

  it("fits a piece as wide as the fabric, though there's a gap between pieces", () => {
    addPiece("Wide", 0, 0, 44.9 * IN, 5 * IN, { count: 1, raw: "" });
    addPiece("Small", 5000, 0, 4 * IN, 4 * IN, { count: 1, raw: "" });
    Object.assign(Engine.activeFabric(), { width: 45, length: 40, gap: 1 });
    expect(Engine.autofitPieces().unplacedNames).toEqual([]);
    const wide = onFabric(copiesOf("Wide")[0]);
    expect(wide.left).toBeGreaterThanOrEqual(-0.01);
    expect(wide.right).toBeLessThanOrEqual(45 * IN + 0.01);
    expect(Engine.getLayoutSummary()!.offNames).toEqual([]);
  });

  it("leaves out the borders of the pages a pattern was printed on", () => {
    const front = addPiece("Front", 100, 100, 5 * IN, 20 * IN, { count: 1, onFold: true, raw: "" }, true);
    // Two pages, one above the other, that go past the piece on both sides.
    for (const y of [0, 10 * IN]) new scope.Path.Rectangle({ point: [0, y], size: [7.5 * IN, 10 * IN], strokeColor: "#000", parent: front });
    expect(Engine.getPieceOutline(front)!.bounds.width).toBeCloseTo(5 * IN, 3);
    Object.assign(Engine.activeFabric(), { width: 45, folded: true });
    Engine.autofitPieces();
    const fold = Engine.getFoldEdge(copiesOf("Front")[0])!;
    expect(fold.a.x - Engine.fabricOrigin().x).toBeCloseTo(0, 2);
  });

  it("puts nothing on top of a piece whose outline can't be put together", () => {
    // Lines too far apart to join, and a circle in the middle.
    const piece = new scope.Layer({ name: "Sleeve" });
    for (const [from, to] of [[[0, 0], [900, 0]], [[1000, 100], [1000, 900]], [[900, 1000], [0, 1000]]]) new scope.Path.Line({ from, to, strokeColor: "#000" });
    new scope.Path.Circle({ center: [500, 500], radius: 20, strokeColor: "#000" });
    const [round] = Engine.cutShapes(piece);
    expect(round.bounds.width).toBeCloseTo(1000, 3);
    expect(round.bounds.height).toBeCloseTo(1000, 3);
  });

  it("doesn't take a few marks spread over a piece for its outline", () => {
    const piece = new scope.Layer({ name: "Skirt" });
    for (const [from, to] of [[[0, 0], [900, 0]], [[1000, 100], [1000, 900]], [[900, 1000], [0, 1000]]]) new scope.Path.Line({ from, to, strokeColor: "#000" });
    for (const center of [[50, 50], [950, 50], [50, 950], [950, 950]]) new scope.Path.Circle({ center, radius: 20, strokeColor: "#000" });
    expect(Engine.cutShapes(piece)).toHaveLength(1);
  });

  it("goes round all the sizes of a piece drawn in dashes, not a shape its lines happen to make", () => {
    const piece = new scope.Layer({ name: "Facing" });
    const dashes = (corners: [number, number][]) => corners.forEach((from, i) => {
      const side = new scope.Path.Line({ from, to: corners[(i + 1) % corners.length], insert: false });
      for (let at = 0; at < side.length; at += 40) new scope.Path.Line({ from: side.getPointAt(at), to: side.getPointAt(Math.min(side.length, at + 28)), strokeColor: "#000" });
    });
    // An L in three sizes, a line that two pages are joined by, and a corner to corner shape as tall and wide as the piece.
    for (const more of [0, 40, 80]) dashes([[0, 0], [300 + more, 0], [300 + more, 900], [1000, 900], [1000, 1200 + more], [0, 1200 + more]]);
    new scope.Path.Line({ from: [150, -300], to: [150, 1300], strokeColor: "#000" });
    new scope.Path({ segments: [[0, 0], [100, 0], [1000, 1200], [0, 1200]], closed: true, strokeColor: "#000" });
    const isIn = (shapes: paper.Path[], x: number, y: number) => shapes.some((s) => s.contains(new scope.Point(x, y)));
    const shapes = Engine.cutShapes(piece);
    for (const [x, y] of [[30, 30], [370, 100], [900, 1270], [980, 920], [20, 1270]]) expect(isIn(shapes, x, y)).toBe(true);
    // Not where the L turns in, nor out along the line.
    expect(isIn(shapes, 950, 500)).toBe(false);
    const box = shapes.reduce((all, s) => all.unite(s.bounds), shapes[0].bounds);
    expect(box.top).toBeGreaterThan(-20);
    expect(box.left).toBeCloseTo(0, 1);
    expect(box.right).toBeCloseTo(1000, 1);
    // The same turned half way round.
    piece.rotate(180, box.center);
    const turned = Engine.cutShapes(piece).reduce((all, s) => all.unite(s.bounds), new scope.Rectangle(box.center, new scope.Size(0, 0)));
    expect(turned.width).toBeCloseTo(box.width, 1);
    expect(turned.height).toBeCloseTo(box.height, 1);
  });

  it("lays out a piece left open on one side by all of it, not the strip between its two lines at the other", () => {
    const piece = new scope.Layer({ name: "Skirt" });
    new scope.Path({ segments: [[40, 0], [1000, 0], [1000, 1500]], strokeColor: "#000" });
    new scope.Path({ segments: [[40, 0], [40, 1500]], strokeColor: "#000" });
    new scope.Path({ segments: [[40, 0], [0, 0], [0, 1500], [40, 1500]], strokeColor: "#000" });
    expect(Engine.cutShapes(piece).some((s) => s.contains(new scope.Point(700, 400)))).toBe(true);
  });

  it("finds the same outline wherever a piece is moved, when its two halves are as long as each other", () => {
    const piece = new scope.Layer({ name: "Skirt" });
    for (const side of [-1, 1]) new scope.Path({ segments: [[0, 0], [side * 311.7, 13.3], [side * 402.9, 700.1], [0, 731.3]], strokeColor: "#000" });
    /** Which half the outline starts with. */
    const start = () => Math.sign(Engine.getPieceOutline(piece)!.segments[1].point.x - Engine.getPieceOutline(piece)!.bounds.center.x);
    const was = start();
    for (let i = 1; i < 30; i++) {
      piece.translate(new scope.Point(i * 7.37, i * 3.91));
      expect(start()).toBe(was);
    }
  });

  it("finds both halves of a piece wherever it's moved, with a label on the edge they share", () => {
    const layer = new scope.Layer({ name: "Facing" });
    // A curved facing opened out at its fold, one half mirrored from the other: they share the edge down the middle, but for rounding.
    const fold = new scope.Point(1000, 800);
    const half = new scope.Path({ segments: [[0, 0], [47, 1], [186, -8], [306, -50], [458, -108], [632, -226], [887, -424], [925, -486], [766, -628], [485, -416], [353, -326], [202, -256], [58, -239], [0, -240], [0, 0]].map(([x, y]) => [1000 + x, 800 + y]), strokeColor: "#000" });
    for (let y = 570; y < 790; y += 22) new scope.Path.Line({ from: [985, y], to: [1015, y], strokeColor: "#000" });
    layer.rotate(0.07, fold);
    const other = half.clone();
    other.rotate(-0.07, fold);
    other.scale(-1, 1, fold);
    other.rotate(0.07, fold);
    const missed: string[] = [];
    for (let i = 0; i < 300; i++) {
      layer.translate(new scope.Point(7.3137 + (i % 7) * 0.0193, 3.1719 + (i % 5) * 0.0371));
      // Where the curve dips in is off the piece.
      const dip = layer.bounds.topCenter.add([0, 200]);
      const shapes = Engine.cutShapes(layer);
      const box = shapes.reduce((all, path) => all.unite(path.bounds), shapes[0].bounds);
      if (shapes.length !== 2 || box.width < 1800 || shapes.some((path) => path.contains(dip))) missed.push(`move ${i}`);
    }
    expect(missed).toEqual([]);
  });

  it("puts a piece on the fold by its edge, not by a mark that sticks out past it", () => {
    const front = frontOnFold();
    new scope.Path.Circle({ center: [1000, 700], radius: 25, strokeColor: "#000", parent: front });
    Object.assign(Engine.activeFabric(), { width: 60, folded: true });
    expect(Engine.autofitPieces().notOnFoldNames).toEqual([]);
    expect(Engine.getFoldEdge(copiesOf("Front")[0])!.a.x - Engine.fabricOrigin().x).toBeCloseTo(0, 1);
  });

  it("fits a piece with an empty line in it, and doesn't count a stray line in the fabric needed", () => {
    const front = addPiece("Front", 5000, 9000, 6 * IN, 10 * IN, { count: 1, raw: "" });
    new scope.Path({ closed: true, strokeColor: "#000", parent: front });
    const stray = new scope.Layer({ name: "Stray" });
    new scope.Path.Line({ from: [0, 0], to: [0, 500], strokeColor: "#000", parent: stray });
    Object.assign(Engine.activeFabric(), { width: 45, length: 0 });
    const result = Engine.autofitPieces();
    expect(result.unplacedNames).toEqual([]);
    expect(Engine.getLayoutSummary()!.neededPx).toBeCloseTo(result.usedLengthPx, 3);
  });

  it("finds the outline of a piece with hundreds of small lines, or with its lines drawn over again", () => {
    const piece = new scope.Layer({ name: "Bodice" });
    const side = () => new scope.Path({ segments: [[0, 0], [600, 0], [600, 900]], strokeColor: "#000" });
    side();
    side();
    new scope.Path({ segments: [[600, 900], [0, 900], [0, 0]], strokeColor: "#000" });
    for (let i = 0; i < 250; i++) new scope.Path.Line({ from: [100 + i, 400], to: [100 + i, 425], strokeColor: "#000" });
    expect(Math.abs(Engine.getPieceOutline(piece)!.area)).toBeCloseTo(600 * 900, -2);
  });

  it("with a nap, both of a pair go the same way up, whichever end their grainline was drawn from", () => {
    // Drawn from the bottom up, with an arrow at each end, and a mark near the top.
    const piece = new scope.Layer({ name: "Back", data: { cutInfo: { count: 2, raw: "" } } });
    new scope.Path.Rectangle({ point: [0, 0], size: [300, 600], strokeColor: "#000" });
    const grain = new scope.Group({ data: { isGrainline: true, grainlineArrows: "both" } });
    grain.addChild(new scope.Path.Line({ from: [150, 500], to: [150, 100], strokeColor: "#000" }));
    new scope.PointText({ point: [150, 50], content: "TOP", fontSize: 12, fillColor: "#000", parent: piece });
    Object.assign(Engine.activeFabric(), { nap: true });
    Engine.autofitPieces();
    for (const copy of copiesOf("Back")) {
      const top = copy.getItems({ match: (i: paper.Item) => i.className === "PointText" })[0];
      expect(top.bounds.center.y).toBeLessThan(placed(copy).center.y);
    }
  });

  it("with a nap, turns over a piece whose fold is on the far side, rather than leave it off the fold", () => {
    const front = frontOnFold();
    Object.assign(Engine.activeFabric(), { width: 60, folded: true, nap: true });
    expect(Engine.autofitPieces().notOnFoldNames).toEqual([]);
    const fold = Engine.getFoldEdge(copiesOf("Front")[0])!;
    expect(fold.a.x - Engine.fabricOrigin().x).toBeCloseTo(0, 1);
    expect(Engine.getFoldEdge(front)!.a.x).toBeCloseTo(1000, 3);
  });

  it("keeps a pair one each way when the fabric's opened out, or more are cut", () => {
    const back = addPiece("Back", 100, 100, 200, 300, { count: 4, raw: "" });
    const over = () => copiesOf("Back").map((c) => (Engine.getPieceOutline(c)!.area < 0) !== (Engine.getPieceOutline(back)!.area < 0));
    Engine.activeFabric().folded = true;
    Engine.autofitPieces();
    expect(copiesOf("Back")).toHaveLength(2);
    Engine.setFabricFolded(Engine.activeFabric(), false);
    expect(over()).toEqual([false, true, false, true]);
    // Two the same way, then a pair.
    Engine.setCutting(back, { rows: [{ fabric: "main", count: 2, mirrored: 0, onFold: false }], confirmed: true });
    Engine.syncLayoutCopies();
    Engine.autofitPieces();
    expect(over()).toEqual([false, false]);
    Engine.setCutting(back, { rows: [{ fabric: "main", count: 2, onFold: false }], confirmed: true });
    Engine.syncLayoutCopies();
    expect(over()).toEqual([false, true]);
  });

  it("fits pieces closely: two that make a rectangle together go side by side", () => {
    // Two triangles that fit together into an 8 × 10 in rectangle, on 8 in wide fabric
    const a = new scope.Layer({ name: "A" });
    new scope.Path({ segments: [[0, 0], [8 * IN, 0], [0, 10 * IN]], closed: true, strokeColor: "#000" });
    const b = new scope.Layer({ name: "B" });
    new scope.Path({ segments: [[1000, 0], [1000 + 8 * IN, 0], [1000, 10 * IN]], closed: true, strokeColor: "#000" });
    for (const layer of [a, b]) Engine.setCutting(layer, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });
    Object.assign(Engine.activeFabric(), { width: 8.5, length: 40, unit: "in", gap: 0, nap: false });
    Engine.settings.activeTool = "select";
    const res = Engine.autofitPieces();
    expect(res.placedCount).toBe(2);
    // One turned half way round beside the other: not one below the other (20 in)
    expect(res.usedLengthPx / IN).toBeLessThan(12);
    expect(onFabric(copiesOf("A")[0]).top).toBeLessThan(0.2 * IN);
  });

  describe("cutting rows", () => {
    const row = (count: number, onFold = false) => ({ fabric: "main", count, onFold });

    it("works out the copies a row needs: pairs are mirrored, an odd one is a pair and one more", () => {
      expect(Engine.layoutNeeds(null, false)).toEqual({ half: false, copies: [] });
      expect(Engine.layoutNeeds(row(1), false)).toEqual({ half: false, copies: [false] });
      expect(Engine.layoutNeeds(row(2), false)).toEqual({ half: false, copies: [false, true] });
      expect(Engine.layoutNeeds(row(3), false)).toEqual({ half: false, copies: [false, true, false] });
      expect(Engine.layoutNeeds(row(4), false)).toEqual({ half: false, copies: [false, true, false, true] });
      // On the fold: opened out, once for each piece
      expect(Engine.layoutNeeds(row(1, true), false)).toEqual({ half: true, copies: [false] });
      expect(Engine.layoutNeeds(row(2, true), false)).toEqual({ half: true, copies: [false, false] });
    });

    it("cuts the pieces the way the row says: all the same way, or some turned over", () => {
      const turned = (count: number, mirrored: number) => ({ fabric: "main", count, mirrored, onFold: false });
      expect(Engine.layoutNeeds(turned(2, 0), false).copies).toEqual([false, false]);
      expect(Engine.layoutNeeds(turned(3, 2), false).copies).toEqual([false, true, true]);
      expect(Engine.layoutNeeds(turned(2, 2), false).copies).toEqual([true, true]);
      // On folded fabric each placement cuts one each way: two the same way take two placements.
      expect(Engine.layoutNeeds(turned(2, 0), true).copies).toHaveLength(2);
      expect(Engine.layoutNeeds(turned(4, 1), true).copies).toHaveLength(3);
    });

    it("cuts two layers for each placement on folded fabric", () => {
      expect(Engine.layoutNeeds(row(1), true).copies).toHaveLength(1);
      expect(Engine.layoutNeeds(row(2), true).copies).toHaveLength(1);
      expect(Engine.layoutNeeds(row(3), true).copies).toHaveLength(2);
      expect(Engine.layoutNeeds(row(4), true).copies).toHaveLength(2);
      expect(Engine.layoutNeeds(row(1, true), true)).toEqual({ half: false, copies: [false] });
      expect(Engine.layoutNeeds(row(2, true), true)).toEqual({ half: false, copies: [false, false] });
    });

    it("shows cut 3 and cut 4 on the layout", () => {
      const three = addPiece("Three", 100, 100, 100, 100, { count: 3, raw: "Cut 3" });
      const four = addPiece("Four", 400, 100, 100, 100, { count: 4, raw: "Cut 4" });
      Engine.settings.activeTool = "select";
      Engine.syncLayoutCopies();
      const of = (name: string) => copyLayers().filter((l) => l.data.layoutCopyOf === name);
      expect(of("Three")).toHaveLength(3);
      expect(of("Four")).toHaveLength(4);
      expect(Engine.getCutting(three).confirmed).toBe(false);
      expect(Engine.getCutting(four).source).toBe("Cut 4");
    });

    it("guesses a row for each fabric in the notes, and lays out the main fabric's", () => {
      const note = { rows: [{ fabric: "main", count: 2, onFold: false }, { fabric: "interfacing", count: 2, onFold: false }], raw: "Cut 2 fabric, cut 2 interfacing" };
      const cuff = addPiece("Cuff", 100, 100, 100, 100, note);
      expect(Engine.getCutting(cuff)).toEqual({ rows: [row(2), { fabric: "interfacing", count: 2, onFold: false }], source: note.raw, confirmed: false });
      Engine.settings.activeTool = "select";
      Engine.syncLayoutCopies();
      // Main's two (one turned over); the interfacing's are for its own layout
      expect(copyLayers()).toHaveLength(2);
      expect(Engine.getCutChoice(cuff)).toBe("pair");
    });

    it("moves a piece's old cut choice and copies across when a pattern is opened", () => {
      const sleeve = addPiece("Sleeve", 400, 100, 200, 300, { count: 1, raw: "" });
      const matrix = [-1, 0, 0, 1, 900, 0];
      sleeve.data = { ...sleeve.data, layout: { cut: "pairFold", copies: [matrix] } };
      expect(Engine.getCutting(sleeve)).toEqual({ rows: [row(2, true)], confirmed: true });
      Engine.syncLayoutCopies();
      expect(sleeve.data.layout).toBeUndefined();
      expect(sleeve.data.cutting).toEqual({ rows: [row(2, true)], confirmed: true });
      expect(Engine.activeFabric().placements["Sleeve"]).toEqual([matrix]);
    });

    it("keeps a piece's rows on other fabrics when the menu changes the one being laid out", () => {
      const piece = addPiece("Piece", 100, 100, 100, 100);
      const lining = { fabric: "lining", count: 2, onFold: false };
      Engine.setCutting(piece, { rows: [row(1), lining], confirmed: false });
      Engine.setCutChoice(piece, "pair");
      expect(Engine.getCutting(piece)).toEqual({ rows: [row(2), lining], confirmed: true });
      Engine.setCutChoice(piece, "skip");
      expect(Engine.getCutting(piece).rows).toEqual([lining]);
      expect(Engine.getCutChoice(piece)).toBe("skip");
    });

    it("starts a piece's copies afresh when its rows change, and moves them with a rename", () => {
      const piece = addPiece("Piece", 100, 100, 100, 100, { count: 2, raw: "" });
      Engine.activeFabric().placements = { Piece: [[1, 0, 0, 1, 50, 50]] };
      Engine.renamePiece(piece, "Bodice");
      expect(Engine.activeFabric().placements).toEqual({ Bodice: [[1, 0, 0, 1, 50, 50]] });
      Engine.setCutting(piece, { rows: [row(4)], confirmed: true });
      expect(Engine.activeFabric().placements).toEqual({});
    });

    it("saves the fabrics and reads them back, and reads the one fabric an older pattern kept", () => {
      addPiece("Back", 400, 100, 200, 300, { count: 2, raw: "" });
      Object.assign(Engine.activeFabric(), { width: 20, length: 12, unit: "in", nap: true });
      Engine.settings.fabrics.push({ ...Engine.activeFabric(), id: "lining-1", kind: "lining", nap: false, placements: {} });
      const svg = Engine.exportSVG();
      const saved = Engine.readLayoutMetadata(svg)!;
      expect(saved.fabrics.map((f) => f.id)).toEqual(["main", "lining-1"]);
      expect(saved.fabrics[1]).toMatchObject({ kind: "lining", width: 20, nap: false });
      expect(svg).not.toContain("fabricDimensions");

      // A pattern saved with one fabric and no list
      const older = writePatternBlock(svg, () => ({ version: 1, edit: { fabricDimensions: { width: 45, length: 60, unit: "in", directional: true } } }));
      const [main, ...others] = Engine.readLayoutMetadata(older)!.fabrics;
      expect(main).toMatchObject({ id: "main", width: 45, length: 60, nap: true });
      expect(others).toEqual([]);
    });
  });

  describe("a piece made of closed shapes joined by lines", () => {
    /** Two rectangles, one above the other with a gap, and two lines across the gap at `left` and `right`. */
    function twoParts(left: number, right: number) {
      const layer = new scope.Layer({ name: "Long piece" });
      new scope.Path.Rectangle({ from: [0, 0], to: [300, 200], strokeColor: "#000" });
      new scope.Path.Rectangle({ from: [0, 300], to: [300, 500], strokeColor: "#000" });
      new scope.Path.Line({ from: [left, 200], to: [left, 300], strokeColor: "#000" });
      // Drawn the other way, and stopping a hair short of the shape
      new scope.Path.Line({ from: [right, 298], to: [right, 202], strokeColor: "#000" });
      return layer;
    }

    it("is one outline: both shapes and what the lines close off between them", () => {
      const piece = twoParts(0, 300);
      const outlines = Engine.getPieceOutlines(piece);
      expect(outlines).toHaveLength(1);
      expect(Math.abs(outlines[0].path.area)).toBeCloseTo(300 * 500, -2);
      expect(Engine.getPieceOutline(piece)!.bounds.height).toBeCloseTo(500, 0);
      // Inside the gap is inside the piece
      expect(Engine.getPieceOutline(piece)!.contains(new scope.Point(150, 250))).toBe(true);
    });

    it("takes in only what's between the lines when they're in from the sides", () => {
      const piece = twoParts(40, 260);
      const outline = Engine.getPieceOutline(piece)!;
      expect(Math.abs(outline.area)).toBeCloseTo(300 * 400 + 220 * 100, -2);
      expect(outline.contains(new scope.Point(150, 250))).toBe(true);
      expect(outline.contains(new scope.Point(20, 250))).toBe(false);
    });

    it("leaves a line out from one shape and back to it alone (a \"place on fold\" bracket)", () => {
      const layer = new scope.Layer({ name: "Bracketed" });
      new scope.Path.Rectangle({ from: [0, 0], to: [300, 200], strokeColor: "#000" });
      new scope.Path({ segments: [[300, 40], [340, 40], [340, 160], [300, 160]], strokeColor: "#000" });
      expect(Math.abs(Engine.getPieceOutline(layer)!.area)).toBeCloseTo(300 * 200, -2);
    });

    it("is laid out as one: nothing goes in the gap", () => {
      twoParts(0, 300);
      const small = addPiece("Small", 1000, 0, 80, 80);
      Engine.setCutting(small, { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });
      Engine.setCutting(Engine.getLayoutPieces()[0], { rows: [{ fabric: "main", count: 1, onFold: false }], confirmed: true });
      Object.assign(Engine.activeFabric(), { width: 300 / IN + 0.2, length: 20, unit: "in", gap: 0, nap: false });
      Engine.settings.activeTool = "select";
      Engine.syncLayoutCopies();
      Engine.autofitPieces();
      const long = Engine.getPieceOutline(Engine.getLayoutPieces()[0])!;
      const smallAt = placed(small);
      expect(long.bounds.intersects(smallAt)).toBe(false);
    });
  });

  describe("SVG save and reopen round-trip", () => {
    /** Round-trips exportSVG -> prepareSvgForPaperImport -> importSVG -> takeLayoutFromImport -> takeImportedPlacements -> syncLayoutCopies. */
    async function roundTripExportAndReimport() {
      const svg = Engine.exportSVG();
      scope.project.clear();
      Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
      const saved = Engine.readLayoutMetadata(svg);
      if (saved) Engine.settings.fabrics = saved.fabrics;
      const prep = Engine.prepareSvgForPaperImport(svg, [], { cleanUp: true });
      Engine.settings.patternLayers = prep.layers;
      const { inlineStyles } = await import("@/worker/svg-processor");
      const finalSvg = inlineStyles(prep.svg);
      await new Promise<void>((resolve) => {
        scope.project.importSVG(finalSvg, {
          onLoad: (item: paper.Item) => {
            const { scale, vb } = Engine.scaleImportedSvg(item, scope, prep);
            if (vb && vb.length >= 4 && vb[2] > 0 && vb[3] > 0) {
              const sc = isFinite(scale) && scale > 0 ? scale : 1;
              Engine.settings.svgBounds = { x: 0, y: 0, width: vb[2] * sc, height: vb[3] * sc };
            }
            Engine.normalizeImportedStrokes(item, scope);
            const fc = Engine.takeLayoutFromImport(item);
            if (fc) item.translate(fc.multiply(-1));
            Engine.settings.hiddenPieceNames = prep.hiddenPieces;
            Engine.unpackImportedSvgLayers(item, "Pattern");
            Engine.takeImportedPlacements();
            Engine.getPatternLayers().forEach((l) => (l.visible = Engine.isLayerVisible(l)));
            Engine.showPatternLayers();
            Engine.syncLayoutCopies();
            resolve();
          },
        });
      });
    }

    it("keeps a line drawn on a fabric in its place on it, and the fabric by the pattern, when either moves", async () => {
      addPiece("Front", 100, 100, 200, 300, { count: 1, raw: "" });
      Object.assign(Engine.activeFabric(), { width: 20, length: 12, unit: "in", folded: false });
      Engine.syncLayoutCopies();
      Engine.autofitPieces();
      const drawn = new scope.Layer({ name: "Markings", data: { isMarkings: true } });
      const corner = Engine.fabricOrigin();
      new scope.Path.Line({ from: corner.add([200, 50]), to: corner.add([700, 250]), strokeColor: "#000", parent: drawn });
      // Drawing on the fabric doesn't move it.
      expect(Engine.fabricOrigin().x).toBe(300 + 192);
      const fromCorner = () => {
        const line = Engine.getPatternLayers().find((l) => l.name === "Markings")!.firstChild;
        return line.bounds.topLeft.subtract(Engine.fabricOrigin());
      };

      await roundTripExportAndReimport();
      expect(fromCorner().getDistance([200, 50])).toBeLessThan(1);
      const before = Engine.fabricOrigin();
      // The pattern gets wider: the fabric moves over, and the line with it.
      addPiece("Back", 900, 100, 400, 300, { count: 0, raw: "" });
      Engine.syncLayoutCopies();
      expect(Engine.fabricOrigin().x).toBeGreaterThan(before.x + 100);
      expect(fromCorner().getDistance([200, 50])).toBeLessThan(1);
      // Only the pieces are the pattern's page.
      const svg = new DOMParser().parseFromString(Engine.exportSVG(), "image/svg+xml");
      const [x, , width] = svg.querySelector("#page-pattern")!.getAttribute("viewBox")!.split(" ").map(Number);
      expect(x + width).toBeLessThan(Engine.fabricOrigin().x);
    });

    function snapshotCopies() {
      return Engine.layoutCopies().map((c) => {
        const fab = Engine.settings.fabrics.find((f) => f.id === c.data.layoutFabric)!;
        const orig = Engine.fabricOrigin(fab);
        return {
          fabric: fab.id,
          of: c.data.layoutCopyOf as string,
          index: c.data.layoutCopyIndex as number,
          rx: c.bounds.x - orig.x,
          ry: c.bounds.y - orig.y,
          w: c.bounds.width,
          h: c.bounds.height,
        };
      });
    }

    it("keeps laid-out copies in their exact spots for transformed groups, Shapes, 2-pt lines, collinear paths, empty layers, and thick strokes", async () => {
      new scope.Layer({ name: "Empty" });

      // 1. Nested transformed Group (applyMatrix: false)
      const collar = new scope.Layer({ name: "Collar" });
      const group = new scope.Group({ applyMatrix: false });
      group.addChild(new scope.Path.Rectangle({ point: [0, 0], size: [200, 100], strokeColor: "#000" }));
      group.translate(new scope.Point(250, 180));
      group.rotate(30);
      collar.addChild(group);

      // 2. Shape.Rectangle & Shape.Circle
      const band = new scope.Layer({ name: "Band" });
      band.addChild(new scope.Shape.Rectangle({ point: [100, 350], size: [200, 100], strokeColor: "#000" }));

      // 3. Separate 2-point lines
      const cuff = new scope.Layer({ name: "Cuff" });
      cuff.addChild(new scope.Path.Line({ from: [350, 100], to: [550, 100], strokeColor: "#000" }));
      cuff.addChild(new scope.Path.Line({ from: [550, 100], to: [550, 200], strokeColor: "#000" }));
      cuff.addChild(new scope.Path.Line({ from: [550, 200], to: [350, 200], strokeColor: "#000" }));
      cuff.addChild(new scope.Path.Line({ from: [350, 200], to: [350, 100], strokeColor: "#000" }));

      // 4. Collinear 3-point path before the piece outline + thick drawn line
      const yoke = new scope.Layer({ name: "Yoke" });
      yoke.addChild(new scope.Path({ segments: [[620, 120], [620, 200], [620, 280]], strokeColor: "#000" }));
      const yokeRect = new scope.Path.Rectangle({ point: [600, 100], size: [200, 280], strokeColor: "#7341a8" });
      Engine.markDrawnLine(yokeRect);
      yoke.addChild(yokeRect);

      const fab = Engine.activeFabric();
      Object.assign(fab, { width: 60, length: 72, unit: "in", laidOut: true });
      for (const piece of [collar, band, cuff, yoke]) {
        Engine.setCutting(piece, { rows: [{ fabric: fab.id, count: 2, onFold: false }], confirmed: true });
      }
      Engine.syncLayoutCopies();

      Engine.layoutCopies().forEach((copy, i) => {
        copy.translate(new scope.Point(60 + i * 110, 80 + i * 75));
        if (i % 2 === 1) copy.rotate(90, copy.bounds.center);
      });
      Engine.recordLayoutCopyPlacements();

      const before = snapshotCopies();
      expect(before).toHaveLength(8);

      await roundTripExportAndReimport();

      const after = snapshotCopies();
      expect(after).toHaveLength(before.length);
      for (const b of before) {
        const a = after.find((x) => x.fabric === b.fabric && x.of === b.of && x.index === b.index)!;
        expect(a).toBeDefined();
        expect(a.rx).toBeCloseTo(b.rx, 1);
        expect(a.ry).toBeCloseTo(b.ry, 1);
        expect(a.w).toBeCloseTo(b.w, 1);
        expect(a.h).toBeCloseTo(b.h, 1);
      }
      expect(Engine.getLayoutPieces().some((l) => l.name === "Empty")).toBe(false);
    });
  });
});

