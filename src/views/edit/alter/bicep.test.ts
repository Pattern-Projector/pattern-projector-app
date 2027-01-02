import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";

/** A sleeve 500 wide at the underarms (y = 400), its cap's top at (350, 100), its hem 340 wide at y = 1600. */
function drawSleeve(scope: paper.PaperScope, name: string) {
  const piece = new scope.Layer({ name });
  piece.activate();
  const P = (x: number, y: number) => new scope.Point(x, y);
  const outline = new scope.Path({ closed: true, strokeColor: "black", parent: piece });
  outline.add(new scope.Segment(P(100, 400), P(0, 0), P(60, -10)));
  outline.add(new scope.Segment(P(350, 100), P(-120, 0), P(120, 0)));
  outline.add(new scope.Segment(P(600, 400), P(-60, -10), P(0, 0)));
  outline.add(P(520, 1600));
  outline.add(P(180, 1600));
  new scope.PointText({ point: [250, 1000], content: "Sleeve", parent: piece });
  piece.data = { cutCount: 2 };
  return piece;
}

describe("Bicep adjustment", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const layerNamed = (name: string) => scope.project.layers.find((l) => l.name === name);
  /** A piece's biggest closed outline, not counting the guides (the outline as it was, dashed). */
  const outlineOf = (layer: paper.Layer) =>
    (layer.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[])
      .sort((a, b) => b.bounds.area - a.bounds.area)[0];
  /** How wide a piece is at a level, edge to edge. */
  const widthAt = (layer: paper.Layer, y: number) => {
    const xs = outlineOf(layer).getIntersections(new scope.Path.Line({ from: [-1000, y], to: [3000, y], insert: false })).map((h) => h.point.x);
    return Math.max(...xs) - Math.min(...xs);
  };
  const working = () => layerNamed(alter.alteredLayerName!)!;
  const handles = () => Object.fromEntries((AlterEngine.openDefinition()?.handles?.() ?? []).map((h) => [h.key, h.point.round()]));
  /** The template's marks dragged onto the sleeve's cap, underarms and hem. */
  const placeOnSleeve = () => {
    for (const [key, x, y] of [["cap", 350, 100], ["left", 100, 400], ["right", 600, 400], ["hem", 350, 1600]] as const) {
      AlterEngine.openDefinition()!.moveHandle!(key, new scope.Point(x, y));
    }
  };
  const spread = (inches: number) => {
    alter.spreadAmount = inches;
    AlterEngine.refreshAlteration();
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    drawSleeve(scope, "Sleeve");
    Engine.settings.activeLayerName = "Sleeve";
    AlterEngine.setSeamAllowanceUnit("in");
    AlterEngine.setSeamAllowance("5/8 in");
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  it("starts as a template in the clear part of the screen, off the piece, and waits for its marks to be put on it", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    expect(alter.mode).toBe("bicep_adjustment");
    expect(Engine.settings.activeTool).toBe("alter");
    const marks = handles();
    // A sleeve, cap up: the underarms level, either side of the cap, and the hem below it.
    expect(marks.left.y).toBe(marks.right.y);
    expect(marks.cap.y).toBeLessThan(marks.left.y);
    expect(marks.hem.y).toBeGreaterThan(marks.left.y);
    expect(marks.cap.x).toBeCloseTo((marks.left.x + marks.right.x) / 2, 0);
    // With Move, Turn and Flip buttons, and the piece not changed yet.
    expect(alter.helperGroup!.children.filter((c) => c.data?.isTemplateMove || c.data?.isTemplateTurn || c.data?.isTemplateFlip)).toHaveLength(4);
    spread(1);
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(widthAt(working(), 440)).toBeCloseTo(widthAt(layerNamed("Sleeve")!, 440), 1);
  });

  it("moves, turns and flips as one, and its marks go onto the sleeve when let go of near it", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    const template = AlterEngine.openDefinition()!.template!;
    const before = handles();
    template.move(new scope.Point(10, 20));
    expect(handles().cap).toEqual(before.cap.add(new scope.Point(10, 20)));
    template.turn(90, handles().cap);
    expect(handles().hem.x).toBeLessThan(handles().cap.x);
    template.flip(false);
    expect(handles().hem.x).toBeGreaterThan(handles().cap.x);
    // Dragged near the sleeve's corners: they snap onto them.
    for (const [key, x, y] of [["cap", 352, 104], ["left", 95, 395], ["right", 606, 404], ["hem", 340, 1610]] as const) {
      AlterEngine.openDefinition()!.moveHandle!(key, new scope.Point(x, y));
    }
    expect(handles()).toEqual({ cap: new scope.Point(350, 100), left: new scope.Point(100, 400), right: new scope.Point(600, 400), hem: new scope.Point(340, 1600) });
  });

  it("puts marks dragged near a sleeve from a PDF on its outline: open and dashed, on its side, with a logo inside", () => {
    const piece = new scope.Layer({ name: "Sleeve from a PDF" });
    piece.activate();
    const P = (x: number, y: number) => new scope.Point(x, y);
    // The sleeve on its side, cap to the right: one dashed line round it, not quite closed at a corner.
    const line = new scope.Path({ strokeColor: "black", dashArray: [6, 4], parent: piece });
    line.add(P(1800, 1100), new scope.Segment(P(2100, 850), P(0, 120), P(0, -120)), P(1800, 600), P(600, 680), P(600, 1020), P(1780, 1100));
    // A logo with letters as closed shapes, and text, inside it.
    const logo = new scope.CompoundPath({ strokeColor: "black", parent: piece });
    logo.addChild(new scope.Path.Rectangle({ point: [1300, 760], size: [60, 180] }));
    logo.addChild(new scope.Path.Ellipse({ point: [1300, 960], size: [60, 60] }));
    new scope.PointText({ point: [1000, 850], content: "Sleeve, cut 2", parent: piece });
    Engine.settings.activeLayerName = piece.name;

    AlterEngine.startAlteration("bicep_adjustment");
    for (const [key, x, y] of [["cap", 2090, 860], ["left", 1795, 590], ["right", 1810, 1095], ["hem", 610, 850]] as const) {
      AlterEngine.openDefinition()!.moveHandle!(key, P(x, y));
    }
    const marks = handles();
    expect(marks.cap.x).toBeGreaterThan(2095);
    expect(marks.hem.x).toBeCloseTo(600, 0);
    // On the sleeve, not on the logo.
    spread(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    // The sleeve as it was shows, dashed, under it: its cutting line, not the logo.
    const ghost = alter.helperGroup!.getItems({ match: (i: paper.Item) => !!i.data?.isOriginalGhost && i.className === "Path" }) as paper.Path[];
    expect(Math.max(...ghost.map((g) => g.bounds.width))).toBeGreaterThan(1400);
  });

  it("spreads the sleeve the amount below the bicep line, and the cap comes down", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    const before = widthAt(working(), 440);
    spread(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(widthAt(working(), 440)).toBeCloseTo(before + 96, 1);
    expect(widthAt(working(), 1590)).toBeCloseTo(widthAt(layerNamed("Sleeve")!, 1590) + 96, 1);
    // The cap's top stays in the middle, lower.
    const centre = outlineOf(working()).getIntersections(new scope.Path.Line({ from: [350, 0], to: [350, 400], insert: false }));
    expect(centre).toHaveLength(1);
    expect(centre[0].point.y).toBeGreaterThan(140);
    // What's on the sleeve below the bicep line moves with its side.
    expect(working().getItems({ class: scope.PointText })[0].bounds.left).toBeLessThan(250 - 40);
  });

  it("overlaps the sleeve for a small bicep: narrower below the bicep line, the cap higher, the hem joined in the middle", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    alter.spreadDirection = "remove";
    spread(1);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(widthAt(working(), 440)).toBeCloseTo(widthAt(layerNamed("Sleeve")!, 440) - 96, 1);
    expect(outlineOf(working()).bounds.top).toBeLessThan(100);
    // The hem straight, from corner to corner, not doubling back on itself.
    const outline = outlineOf(working());
    const hem = outline.segments.filter((s) => s.point.y > 1590);
    expect(hem.every((s) => Math.abs(s.point.y - 1600) < 0.5)).toBe(true);
    const xs = hem.map((s) => s.point.x);
    expect(Math.min(...xs)).toBeCloseTo(228, 0);
    expect(Math.max(...xs)).toBeCloseTo(472, 0);
    expect(xs).toEqual([...xs].sort((a, b) => b - a));
    AlterEngine.commitAlteration();
    expect(layerNamed("Sleeve (Altered)")!.data.alterationRecord.settings.direction).toBe("remove");
  });

  it("trues the cap once it's spread: smooth from underarm to underarm, no kinks where its halves turned", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    spread(1.5);
    const outline = outlineOf(working());
    // Every point of the cap between the underarms: the line runs smoothly through it.
    const cap = outline.segments.filter((s) => s.point.y < 395);
    expect(cap.length).toBeGreaterThan(0);
    for (const seg of cap) {
      if (seg.handleIn.isZero() || seg.handleOut.isZero()) continue;
      const turn = Math.abs(seg.handleOut.angle - seg.handleIn.multiply(-1).angle);
      expect(Math.min(turn, 360 - turn)).toBeLessThan(3);
    }
    // And it's still close to where the spread put it: as high as the cap is now.
    expect(outline.bounds.top).toBeGreaterThan(130);
  });

  it("trues a cap drawn in two halves, as a PDF draws it, as one: smooth over the top, and kept as it was when asked", () => {
    const piece = new scope.Layer({ name: "Sleeve in pieces" });
    piece.activate();
    const P = (x: number, y: number) => new scope.Point(x, y);
    const dashed = (...segments: (paper.Point | paper.Segment)[]) => new scope.Path({ segments, strokeColor: "black", dashArray: [6, 4], parent: piece });
    // Underarm to cap and cap to underarm, broken at the notch: a short piece dashed another way
    // between them, a gap each side, and the notch across it. Then the sides and hem, end to end.
    dashed(P(100, 400), new scope.Segment(P(330, 101), P(-110, 0), P(0, 0)));
    new scope.Path({ segments: [P(338, 100), P(362, 100)], strokeColor: "black", dashArray: [3, 3], parent: piece });
    new scope.Path({ segments: [P(350, 100), P(350, 124)], strokeColor: "black", parent: piece });
    dashed(new scope.Segment(P(370, 101), P(0, 0), P(110, 0)), P(600, 400));
    dashed(P(600, 400), P(520, 1600), P(180, 1600));
    dashed(P(180, 1600), P(100, 400));
    Engine.settings.activeLayerName = piece.name;
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    spread(1.5);
    const capLines = () =>
      (working().getItems({ class: scope.Path, match: (i: paper.Item) => !i.data?.isHelper && !i.parent?.data?.isHelper }) as paper.Path[]).filter(
        (l) => l.length > 50 && l.getIntersections(new scope.Path.Line({ from: [350, 0], to: [350, 380], insert: false })).length,
      );
    // One line over the top, turning smoothly the whole way: no peak where the halves meet.
    expect(capLines()).toHaveLength(1);
    const cap = capLines()[0];
    const top = cap.getIntersections(new scope.Path.Line({ from: [350, 0], to: [350, 380], insert: false }))[0].offset;
    for (let d = -100; d < 100; d += 4) {
      const turn = Math.abs(cap.getTangentAt(top + d + 4).angle - cap.getTangentAt(top + d).angle);
      expect(Math.min(turn, 360 - turn)).toBeLessThan(6);
    }
    expect(cap.bounds.top).toBeGreaterThan(130);
    // Kept as it was: the same height, and the same each side of the middle.
    AlterEngine.setBicepKeepCapHeight(true);
    AlterEngine.refreshAlteration();
    const crossing = (x: number) => capLines()[0].getIntersections(new scope.Path.Line({ from: [x, 0], to: [x, 380], insert: false }))[0].point.y;
    expect(crossing(350)).toBeCloseTo(100, -0.5);
    expect(crossing(254)).toBeGreaterThan(110);
    expect(crossing(254)).toBeCloseTo(crossing(446), 0);
  });

  it("keeps the cap's height when asked", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    AlterEngine.setBicepKeepCapHeight(true);
    spread(1);
    expect(outlineOf(working()).bounds.top).toBeCloseTo(100, 1);
    // The cap as it was, near its top: an inch either side of the middle, where it was.
    const crossing = (layer: paper.Layer, x: number) =>
      outlineOf(layer).getIntersections(new scope.Path.Line({ from: [x, 0], to: [x, 380], insert: false }))[0].point.y;
    for (const x of [254, 350, 446]) expect(crossing(working(), x)).toBeCloseTo(crossing(layerNamed("Sleeve")!, x), 0);
    expect(widthAt(working(), 440)).toBeCloseTo(widthAt(layerNamed("Sleeve")!, 440) + 96, 1);
  });

  it.each(["add", "remove"] as const)("keeps the cap's height on every size (%s), with an outline that starts at the top of the cap and a cap broken at its notch", (direction) => {
    const piece = new scope.Layer({ name: "Sleeve in sizes" });
    piece.activate();
    const P = (x: number, y: number) => new scope.Point(x, y);
    // The biggest size: one line, from the top of the cap round to it again, not closed.
    const big = new scope.Path({ strokeColor: "black", parent: piece, data: { layer: "big" } });
    big.add(new scope.Segment(P(350, 100), P(0, 0), P(120, 0)), new scope.Segment(P(600, 400), P(-60, -10)), P(520, 1600), P(180, 1600));
    big.add(new scope.Segment(P(100, 400), P(0, 0), P(60, -10)), new scope.Segment(P(350, 100), P(-120, 0)));
    // A smaller one: its cap in two halves, a wide gap between them, and the rest.
    const small = (...segments: (paper.Point | paper.Segment)[]) => new scope.Path({ segments, strokeColor: "red", parent: piece, data: { layer: "small" } });
    const halves = [small(P(130, 400), new scope.Segment(P(335, 130), P(-110, 0))), small(new scope.Segment(P(365, 130), P(0, 0), P(110, 0)), P(570, 400))];
    small(P(570, 400), P(500, 1600), P(200, 1600), P(130, 400));
    // A notch on the biggest size's cap.
    const onCap = big.getNearestPoint(P(170, 300));
    new scope.Path({ segments: [onCap.subtract(P(8, 0)), onCap.add(P(8, 0))], strokeColor: "black", parent: piece, data: { isNotch: true } });
    Engine.settings.activeLayerName = piece.name;
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    AlterEngine.setBicepKeepCapHeight(true);
    alter.spreadDirection = direction;
    for (const inches of [0.5, 1, 2]) {
      spread(inches);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      const sizeOf = (layer: paper.Layer, size: string) => layer.getItems({ class: scope.Path, match: (i: paper.Item) => i.data?.layer === size }) as paper.Path[];
      const boxOf = (lines: paper.Path[]) => lines.reduce((box, l) => box.unite(l.bounds), lines[0].bounds);
      for (const size of ["big", "small"]) {
        const [was, now] = [sizeOf(piece, size), sizeOf(working(), size)];
        expect(boxOf(now).top).toBeCloseTo(boxOf(was).top, 0);
        expect(boxOf(now).width).toBeCloseTo(boxOf(was).width + inches * 96 * (direction === "add" ? 1 : -1), 0);
        // The cap bends smoothly through each of its points.
        for (const line of now) {
          for (const seg of line.segments.filter((sg) => sg.point.y < 390 && sg.previous && sg.next)) {
            expect(Math.abs(seg.handleIn.multiply(-1).getDirectedAngle(seg.handleOut))).toBeLessThan(3);
          }
        }
      }
      expect(sizeOf(working(), "small")).toHaveLength(halves.length + 1);
      // The notch is still on the seam.
      const notch = working().getItems({ class: scope.Path, match: (i: paper.Item) => !!i.data?.isNotch })[0].bounds.center;
      expect(sizeOf(working(), "big")[0].getNearestPoint(notch).getDistance(notch)).toBeLessThan(1);
    }
    // How much longer or shorter the cap's seam is shows, though its line starts at the top.
    const notes = (alter.helperGroup!.getItems({ class: scope.PointText }) as paper.PointText[]).map((text) => text.content);
    expect(notes.some((note) => note.startsWith("Cap seam"))).toBe(true);
    expect(notes.some((note) => /^Cap .* (lower|higher)$/.test(note))).toBe(false);
  });

  it("is saved with its marks and settings, changed as it was, and undone", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    AlterEngine.openDefinition()!.moveHandle!("hem", new scope.Point(360, 1620));
    spread(1.5);
    AlterEngine.commitAlteration();
    expect(alter.mode).toBe("none");

    const piece = layerNamed("Sleeve (Altered)")!;
    const record = piece.data.alterationRecord;
    expect(record).toMatchObject({ type: "bicep_adjustment", v: 1, originalLayerName: "Sleeve", settings: { amount: 1.5, unit: "in", direction: "add", keepCapHeight: false } });
    expect(record.parts).toBeUndefined();
    // Still the same piece: cut as it was.
    expect(piece.data.cutCount).toBe(2);
    expect(layerNamed("Sleeve")!.visible).toBe(false);

    AlterEngine.reopenAlteration(piece);
    expect(alter.mode).toBe("bicep_adjustment");
    expect(alter.spreadAmount).toBe(1.5);
    // Dragged onto the outline, where it was.
    expect(handles().hem.y).toBe(1600);
    AlterEngine.commitAlteration({ again: true });

    AlterEngine.revertAlteration(layerNamed("Sleeve (Altered)"));
    expect(layerNamed("Sleeve (Altered)")).toBeUndefined();
    expect(layerNamed("Sleeve")!.visible).toBe(true);
  });

  it("is a step: it can follow a lengthen, and is done again when the lengthen is changed", () => {
    AlterEngine.startAlteration("slash_spread", "lengthen");
    alter.spreadAmount = 1;
    AlterEngine.applySpread();
    AlterEngine.commitAlteration();
    const lengthened = layerNamed("Sleeve (Altered)")!;

    Engine.settings.activeLayerName = lengthened.name;
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    // Lengthened (here, across the cap): the cap's higher now.
    AlterEngine.openDefinition()!.moveHandle!("cap", new scope.Point(350, outlineOf(lengthened).bounds.top));
    spread(1);
    AlterEngine.commitAlteration();
    const piece = layerNamed("Sleeve (Altered)")!;
    expect(AlterEngine.alterationSteps(piece).map((step) => step.type)).toEqual(["slash_spread", "bicep_adjustment"]);
    const height = outlineOf(piece).bounds.height;
    // Only the one altered piece, and the original kept out of sight.
    expect(scope.project.layers.map((l) => l.name).filter((n) => n.startsWith("Sleeve"))).toEqual(["Sleeve", "Sleeve (Altered)"]);

    // Lengthened by 2 in instead: the bicep adjustment is done again on that.
    AlterEngine.changeStep(piece, 0);
    alter.spreadAmount = 2;
    AlterEngine.applySpread();
    AlterEngine.commitAlteration();
    const again = layerNamed("Sleeve (Altered)")!;
    expect(AlterEngine.alterationSteps(again)).toHaveLength(2);
    // About an inch longer (the bicep adjustment's marks are where they were on the piece as it was).
    expect(outlineOf(again).bounds.height).toBeGreaterThan(height + 60);
    expect(widthAt(again, 440)).toBeGreaterThan(widthAt(layerNamed("Sleeve")!, 440) + 90);
  });

  it("saves a slash and spread from before the registry in the new way once it's changed", () => {
    AlterEngine.startAlteration("slash_spread");
    alter.spreadAmount = 0.5;
    AlterEngine.applySpread();
    AlterEngine.commitAlteration();
    const piece = layerNamed("Sleeve (Altered)")!;
    const step = piece.data.alterationSteps[0];
    // As it was saved before: the settings beside the type.
    const old = { type: "slash_spread", originalLayerName: "Sleeve", ...step.settings };
    piece.data.alterationSteps = [old];
    piece.data.alterationRecord = old;

    AlterEngine.changeStep(piece, 0);
    expect(alter.mode).toBe("slash_spread");
    expect(alter.spreadAmount).toBe(0.5);
    AlterEngine.commitAlteration({ again: true });
    expect(layerNamed("Sleeve (Altered)")!.data.alterationSteps[0]).toMatchObject({ type: "slash_spread", v: 1, settings: { spreadAmount: 0.5 } });
  });

  it("can't be applied when both underarm marks are on one side", () => {
    AlterEngine.startAlteration("bicep_adjustment");
    placeOnSleeve();
    AlterEngine.openDefinition()!.moveHandle!("right", new scope.Point(150, 600));
    spread(1);
    expect(AlterEngine.isAlterationReady()).toBe(false);
    AlterEngine.commitAlteration();
    expect(alter.mode).toBe("bicep_adjustment");
  });
});

describe("Saved alterations", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const layerNamed = (name: string) => scope.project.layers.find((l) => l.name === name);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    const piece = new scope.Layer({ name: "Skirt" });
    piece.activate();
    Engine.settings.activeLayerName = "Skirt";
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: piece });
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  const addSeam = () => {
    AlterEngine.startAlteration("add_seam");
    const points = alter.seamPoints.map((p) => p.point.clone());
    AlterEngine.commitAlteration();
    return points;
  };

  it("keep their settings apart from what every alteration keeps", () => {
    addSeam();
    const record = layerNamed("Skirt part 1")!.data.alterationRecord;
    expect(record).toMatchObject({ type: "add_seam", v: 1, originalLayerName: "Skirt", parts: ["Skirt part 1", "Skirt part 2"] });
    expect(record.settings.seamPoints).toHaveLength(2);
    expect(record.settings.seamAllowance).toBe(alter.seamAllowanceStr);
  });

  it("open an added seam saved before the registry, to change", () => {
    const points = addSeam();
    for (const name of ["Skirt part 1", "Skirt part 2"]) {
      const layer = layerNamed(name)!;
      const old = { ...layer.data.alterationRecord, seamPoints: layer.data.alterationRecord.settings.seamPoints, seamAllowanceStr: "1 cm", seamAllowanceUnit: "cm" };
      delete old.v;
      delete old.settings;
      layer.data.alterationRecord = old;
    }
    AlterEngine.reopenAlteration(layerNamed("Skirt part 1"));
    expect(alter.mode).toBe("add_seam");
    expect(alter.seamPoints.map((p) => p.point)).toEqual(points);
    expect(alter.seamAllowanceUnit).toBe("cm");
    expect(alter.seamAllowanceStr).toBe("1 cm");
  });

  it("can't be changed when saved by a version that can't be opened, only undone", () => {
    addSeam();
    for (const name of ["Skirt part 1", "Skirt part 2"]) layerNamed(name)!.data.alterationRecord.v = 99;
    AlterEngine.reopenAlteration(layerNamed("Skirt part 1"));
    expect(alter.mode).toBe("none");
    expect(layerNamed("Skirt part 1")).toBeDefined();
    AlterEngine.revertAlteration(layerNamed("Skirt part 1"));
    expect(layerNamed("Skirt")!.visible).toBe(true);
  });
});
