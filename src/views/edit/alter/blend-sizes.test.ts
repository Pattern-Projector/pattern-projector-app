import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import { blendSizesUi } from "../alterations/blend-sizes";
import * as AlterEngine from "../alter-engine";
import "../alterations/blend-sizes";

describe("Blending between sizes", () => {
  let scope: paper.PaperScope;
  const layerNamed = (name: string) => scope.project.layers.find((l) => l.name === name);

  /** A piece's outline as drawn for a size: a rectangle centred at 400, 400, with a notch cut into its top edge. */
  const drawSize = (layer: string, width: number, height: number) => {
    const top = 400 - height / 2;
    new scope.Path.Rectangle({ point: [400 - width / 2, top], size: [width, height], strokeColor: "black", strokeWidth: 1, data: { layer }, parent: scope.project.activeLayer });
    new scope.Path.Line({ from: [400 - width / 4, top], to: [400 - width / 4, top + 12], strokeColor: "black", strokeWidth: 1, data: { layer }, parent: scope.project.activeLayer });
  };
  /** The lines of a piece that are closed outlines, biggest first. */
  const outlines = (layer: paper.Layer) =>
    (layer.getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed }) as paper.Path[]).sort((a, b) => b.bounds.area - a.bounds.area);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    Engine.settings.patternLayers = [
      { id: "layer-8", name: "Size 8", visible: true },
      { id: "layer-10", name: "Size 10", visible: true },
      { id: "layer-12", name: "Size 12", visible: true },
    ];
    const piece = new scope.Layer({ name: "Front" });
    piece.activate();
    Engine.settings.activeLayerName = "Front";
    drawSize("layer-8", 200, 400);
    drawSize("layer-10", 240, 440);
    drawSize("layer-12", 280, 480);
    Engine.settings.measurementSizes = { bust: "layer-8", waist: "layer-10", hip: "layer-12" };
  });

  afterEach(() => {
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  type Saved = { lines: { at: number; size: string }[] };
  const now = () => AlterEngine.openDefinition()!.current() as Saved;
  const sizesNow = () => now().lines.map((l) => l.size);

  it("starts with two lines, the smallest size at the top one and the largest at the bottom", () => {
    Engine.settings.measurementSizes = null;
    AlterEngine.startAlteration("blend_sizes");
    expect(sizesNow()).toEqual(["layer-8", "layer-12"]);
  });

  it("offers only the sizes whose layers are shown", () => {
    Engine.settings.patternLayers![2].visible = false;
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendSizeChoices().map((s) => s.id)).toEqual(["layer-8", "layer-10"]);
    expect(sizesNow()).toEqual(["layer-8", "layer-10"]);
    AlterEngine.addBlendLine();
    expect(sizesNow()).not.toContain("layer-12");
  });

  it("with one line, takes its size for the whole piece, leaving that size's outline and its notch", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.removeBlendLine(0);
    AlterEngine.pickBlendSize(0, "layer-10");
    expect(AlterEngine.blendProblem()).toBeNull();
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();

    const piece = layerNamed("Front (Altered)")!;
    expect(piece.data.alterationRecord.settings.lines).toMatchObject([{ size: "layer-10" }]);
    // Only the size 10 outline is left, with one notch.
    const closed = outlines(piece);
    expect(closed).toHaveLength(1);
    expect(closed[0].bounds.width).toBeCloseTo(240, 3);
    expect(closed[0].bounds.height).toBeCloseTo(440, 3);
    const notches = piece.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed });
    expect(notches).toHaveLength(1);
    expect(notches[0].bounds.center.x).toBeCloseTo(400 - 60, 3);
    expect(notches[0].bounds.center.y).toBeCloseTo(400 - 220 + 6, 3);
  });

  it("blends down the piece from the top line's size to the bottom line's", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.commitAlteration();
    const blended = outlines(layerNamed("Front (Altered)")!);
    expect(blended).toHaveLength(1);
    expect(blended[0].bounds.width).toBeGreaterThan(200);
    expect(blended[0].bounds.width).toBeLessThanOrEqual(280.001);
  });

  it("repeats on another piece, with the same sizes on its own lines", () => {
    const back = new scope.Layer({ name: "Back" });
    back.activate();
    drawSize("layer-8", 180, 400);
    drawSize("layer-10", 220, 440);
    drawSize("layer-12", 260, 480);
    layerNamed("Front")!.activate();
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.removeBlendLine(0);
    AlterEngine.pickBlendSize(0, "layer-10");
    AlterEngine.commitAlteration();

    AlterEngine.repeatStep(layerNamed("Front (Altered)")!, 0, back);
    expect(sizesNow()).toEqual(["layer-10"]);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();
    const closed = outlines(layerNamed("Back (Altered)")!);
    expect(closed).toHaveLength(1);
    expect(closed[0].bounds.width).toBeCloseTo(220, 3);
  });

  it("adds a line between the others, and removes all but the last", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.addBlendLine();
    const at = now().lines.map((l) => l.at);
    expect(at).toHaveLength(3);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    AlterEngine.removeBlendLine(0);
    AlterEngine.removeBlendLine(0);
    AlterEngine.removeBlendLine(0);
    expect(now().lines).toHaveLength(1);
  });

  const lineColours = () => (scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isBlendLine }) as paper.Path[]).map((l) => l.strokeColor!.toCSS(true));
  /** Drags a line's handle `by` down the piece from where it is, and gives its key after. */
  const dragLine = (key: string, by: number) => {
    const def = AlterEngine.openDefinition()!;
    const { point } = def.handles!().find((h) => h.key === key)!;
    return def.moveHandle!(key, new scope.Point(point.x, point.y + by));
  };

  it("jumps a line over another once it's dragged past it, taking its size along", () => {
    AlterEngine.startAlteration("blend_sizes");
    const [a, b] = now().lines;
    const apart = b.at - a.at;
    // Close to the other line, it waits on its own side of it.
    expect(dragLine("line:0", apart - 5)).toBe("line:0");
    expect(sizesNow()).toEqual(["layer-8", "layer-12"]);
    expect(now().lines[0].at).toBeCloseTo(b.at - 24);
    // Just past it, it's on the other side, and the drag carries on with the same line.
    const key = dragLine("line:0", 24 + 5);
    expect(key).toBe("line:1");
    expect(sizesNow()).toEqual(["layer-12", "layer-8"]);
    expect(now().lines[1].at).toBeCloseTo(b.at + 24);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    // And back again.
    expect(dragLine(key as string, -apart)).toBe("line:0");
    expect(sizesNow()).toEqual(["layer-8", "layer-12"]);
  });

  it("drags a line past two others, and no further than the end of the piece", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.addBlendLine();
    const [first, ...rest] = sizesNow();
    expect(dragLine("line:0", 5000)).toBe("line:2");
    expect(sizesNow()).toEqual([...rest, first]);
    expect(now().lines[2].at).toBeCloseTo(480);
  });

  it("keeps the lines' colours while one is dragged past another, and puts them in order when it's let go", () => {
    AlterEngine.startAlteration("blend_sizes");
    dragLine("line:0", 5000);
    expect(lineColours()).toEqual(["#e69f00", "#0072b2"]);
    AlterEngine.openDefinition()!.dropHandle!();
    expect(lineColours()).toEqual(["#0072b2", "#e69f00"]);
  });

  it("opens a blend saved with bust, waist and hip as a line for each, where it was", () => {
    const old = { type: "blend_sizes", v: 1, originalLayerName: "Front", settings: { used: ["bust", "waist", "hip"], levels: { bust: 48, waist: 96, hip: 144 } } };
    expect(AlterEngine.settingsOf(old as never)).toEqual({
      lines: [{ at: 48, size: "layer-8" }, { at: 96, size: "layer-10" }, { at: 144, size: "layer-12" }],
      angle: 0,
    });
    // A sleeve that took the bust alone is one line.
    expect(AlterEngine.settingsOf({ ...old, settings: { ...old.settings, used: ["bust"] } } as never)).toMatchObject({ lines: [{ size: "layer-8" }] });
  });

  it("opens a blend saved with bands as a line at each edge of the band", () => {
    const old = { type: "blend_sizes", v: 2, originalLayerName: "Front", settings: { sizes: ["layer-8", "layer-12"], lines: [{ at: 100, width: 40 }], angle: 0 } };
    expect(AlterEngine.settingsOf(old as never)).toEqual({ lines: [{ at: 80, size: "layer-8" }, { at: 120, size: "layer-12" }], angle: 0 });
  });

  it("says why when a piece's sizes can't be matched, and can't be applied", () => {
    // The largest size is a triangle: its corners can't be matched to the other sizes'.
    scope.project.activeLayer.children.filter((c) => c.data.layer === "layer-12").forEach((c) => c.remove());
    new scope.Path({ segments: [[260, 160], [540, 160], [260, 640]], closed: true, strokeColor: "black", strokeWidth: 1, data: { layer: "layer-12" }, parent: scope.project.activeLayer });
    Engine.settings.measurementSizes = { bust: "layer-10", hip: "layer-12" };
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendProblem()).toMatch(/Couldn't match the sizes of Front/);
    expect(AlterEngine.isAlterationReady()).toBe(false);

    // Clean up is offered, as the outlines drawn again often match up.
    const controls = blendSizesUi.controls({ cleanUp: () => {}, refresh: () => {}, refreshCanvas: () => {} } as never);
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.some((c) => c.matches(".edit-blend-clean-up") || c.querySelector(".edit-blend-clean-up"))).toBe(true);
  });

  describe("matching corners by hand", () => {
    /** The largest size as a triangle: the app can't match its three corners to the others' four. */
    const triangle = [[200, 100], [680, 100], [200, 700]];
    beforeEach(() => {
      scope.project.activeLayer.children.filter((c) => c.data.layer === "layer-12").forEach((c) => c.remove());
      new scope.Path({ segments: triangle, closed: true, strokeColor: "black", strokeWidth: 1, data: { layer: "layer-12" }, parent: scope.project.activeLayer });
      Engine.settings.measurementSizes = { bust: "layer-10", hip: "layer-12" };
    });
    const tap = (x: number, y: number) => AlterEngine.tapCorner({ x, y }, 10);
    /** The corners of size 10 with the ones of the triangle they go with. */
    const pairs = [[280, 180, 200, 100], [520, 180, 680, 100], [280, 620, 200, 700]];
    const matchAll = () => {
      AlterEngine.startMatchingCorners();
      for (const [x, y, u, v] of pairs) {
        tap(x + 3, y - 2);
        tap(u, v);
      }
    };

    it("grades a piece whose sizes couldn't be matched, asking for the same corner on each size in turn", () => {
      AlterEngine.startAlteration("blend_sizes");
      expect(AlterEngine.isAlterationReady()).toBe(false);
      AlterEngine.startMatchingCorners();
      expect(AlterEngine.nextToMatch()).toEqual({ id: "layer-10", same: false });
      expect(AlterEngine.cornersLeft()).toBe(4);
      expect(tap(400, 400)).toBe(false);
      // It settles on the corner.
      expect(tap(284, 176)).toBe(true);
      expect(AlterEngine.nextToMatch()).toEqual({ id: "layer-12", same: true });
      expect(tap(200, 100)).toBe(true);
      expect(AlterEngine.cornersLeft()).toBe(3);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      for (const [x, y, u, v] of pairs.slice(1)) {
        tap(x, y);
        tap(u, v);
      }
      expect(AlterEngine.isAlterationReady()).toBe(true);
      AlterEngine.doneMatchingCorners();
      expect(AlterEngine.blendProblem()).toBeNull();
      AlterEngine.commitAlteration();
      const [outline] = outlines(layerNamed("Front (Altered)")!);
      expect(outline.bounds.top).toBeCloseTo(180, 0);
      expect(outline.bounds.bottom).toBeCloseTo(700, 0);
    });

    it("keeps the corners with the grading, to open again, and with the piece, to grade it again", () => {
      AlterEngine.startAlteration("blend_sizes");
      matchAll();
      AlterEngine.doneMatchingCorners();
      const corners = (now() as Saved & { corners: unknown[] }).corners;
      expect(corners).toHaveLength(3);
      AlterEngine.commitAlteration();
      AlterEngine.reopenAlteration(layerNamed("Front (Altered)")!);
      expect((now() as Saved & { corners: unknown[] }).corners).toEqual(corners);
      expect(AlterEngine.isAlterationReady()).toBe(true);
      AlterEngine.cancelAlteration();
      AlterEngine.revertAlteration(layerNamed("Front (Altered)")!);

      // Moved since: they go with it.
      const front = layerNamed("Front")!;
      for (const item of front.children) item.translate(new scope.Point(50, 20));
      front.activate();
      Engine.settings.activeLayerName = "Front";
      AlterEngine.startAlteration("blend_sizes");
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("leaves out corners kept with a piece that's been turned since", () => {
      AlterEngine.startAlteration("blend_sizes");
      matchAll();
      AlterEngine.doneMatchingCorners();
      AlterEngine.cancelAlteration();
      const front = layerNamed("Front")!;
      for (const item of front.children) item.scale(-1, 1, new scope.Point(400, 400));
      front.activate();
      AlterEngine.startAlteration("blend_sizes");
      expect(AlterEngine.isAlterationReady()).toBe(false);
    });

    it("goes back to the corners the app finds with fewer than two matched", () => {
      AlterEngine.startAlteration("blend_sizes");
      AlterEngine.startMatchingCorners();
      tap(280, 180);
      tap(200, 100);
      AlterEngine.doneMatchingCorners();
      expect(now()).not.toHaveProperty("corners");
      expect(AlterEngine.blendProblem()).toMatch(/Couldn't match/);
    });

    it("says when a corner is out of order, until it's dragged to its place or taken out", () => {
      AlterEngine.startAlteration("blend_sizes");
      matchAll();
      AlterEngine.moveCorner(1, "layer-12", new scope.Point(200, 400), 5);
      expect(AlterEngine.hasWrongCorner()).toBe(true);
      expect(AlterEngine.isAlterationReady()).toBe(false);
      AlterEngine.moveCorner(1, "layer-12", new scope.Point(678, 102), 5);
      expect(AlterEngine.hasWrongCorner()).toBe(false);
      // Picked with a tap, then taken out.
      expect(AlterEngine.canRemoveCorner()).toBe(false);
      tap(520, 180);
      expect(AlterEngine.canRemoveCorner()).toBe(true);
      AlterEngine.removeCorner();
      expect(AlterEngine.nextToMatch()).toEqual({ id: "layer-10", same: false });
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("starts from the corners the app matched, when it could", () => {
      Engine.settings.measurementSizes = { bust: "layer-8", hip: "layer-10" };
      AlterEngine.startAlteration("blend_sizes");
      AlterEngine.startMatchingCorners();
      expect(AlterEngine.cornersLeft()).toBe(0);
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("are still there once the pattern's saved and opened again", () => {
      AlterEngine.startAlteration("blend_sizes");
      matchAll();
      AlterEngine.doneMatchingCorners();
      AlterEngine.cancelAlteration();
      const { svg } = Engine.prepareSvgForPaperImport(Engine.exportSVG());
      scope.project.clear();
      Engine.unpackImportedSvgLayers(scope.project.importSVG(svg), "pattern.svg");
      layerNamed("Front")!.activate();
      Engine.settings.activeLayerName = "Front";
      AlterEngine.startAlteration("blend_sizes");
      expect(AlterEngine.isAlterationReady()).toBe(true);
    });

    it("draws a new size from them", () => {
      expect(Engine.addGradedSize({ dir: 1, name: "14" }).failed).toEqual(["Front"]);
      AlterEngine.startAlteration("blend_sizes");
      matchAll();
      AlterEngine.doneMatchingCorners();
      AlterEngine.cancelAlteration();
      expect(Engine.addGradedSize({ dir: 1, name: "14" })).toEqual({ graded: 1, failed: [] });
    });
  });

  it("blends a piece whose largest size has a ledge in its side, as the same corners", () => {
    scope.project.activeLayer.children.filter((c) => c.data.layer === "layer-12").forEach((c) => c.remove());
    new scope.Path({ segments: [[260, 160], [540, 160], [540, 300], [520, 300], [520, 640], [260, 640]], closed: true, strokeColor: "black", strokeWidth: 1, data: { layer: "layer-12" }, parent: scope.project.activeLayer });
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendProblem()).toBeNull();
  });

  it("blends anyway when the sizes have different notches, putting each at the nearest point and saying so", () => {
    // The largest size has a second notch the others don't.
    new scope.Path.Line({ from: [400, 400 - 240], to: [400, 400 - 240 + 12], strokeColor: "black", strokeWidth: 1, data: { layer: "layer-12" }, parent: scope.project.activeLayer });
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendProblem()).toBeNull();
    expect(AlterEngine.blendNote()).toMatch(/nearest point/);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();
    const piece = layerNamed("Front (Altered)")!;
    const notches = piece.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed });
    expect(notches).toHaveLength(2);
    // Each is on the blended outline.
    const outline = outlines(piece)[0];
    for (const n of notches) expect(outline.getNearestPoint((n as paper.Path).firstSegment.point).getDistance((n as paper.Path).firstSegment.point)).toBeLessThan(1);
  });

  it("blends only the sizes picked, so another that can't be matched doesn't stop it", () => {
    // Size 12 is a triangle: its corners can't be matched to the others'.
    const l = new scope.Path({ segments: [[260, 160], [540, 160], [260, 640]], closed: true, strokeColor: "black", strokeWidth: 1, data: { layer: "layer-12" }, parent: scope.project.activeLayer });
    scope.project.activeLayer.getItems({ data: { layer: "layer-12" } }).filter((i) => i !== l).forEach((i) => i.remove());
    Engine.settings.measurementSizes = { bust: "layer-10", hip: "layer-8" };
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendProblem()).toBeNull();
    AlterEngine.pickBlendSize(1, "layer-12");
    expect(AlterEngine.blendProblem()).toMatch(/corners/);
  });

  it("grades a printed dart's legs with the outline, and Cancel leaves them as they were", () => {
    // A dart in the bottom edge of each size, its legs drawn as two lines.
    const front = layerNamed("Front")!;
    for (const [layer, height, wide] of [["layer-8", 400, 30], ["layer-10", 440, 34], ["layer-12", 480, 38]] as const) {
      const bottom = 400 + height / 2;
      for (const side of [-1, 1]) new scope.Path.Line({ from: [400, bottom - 150], to: [400 + side * wide, bottom], strokeColor: "black", strokeWidth: 1, data: { layer }, parent: front });
    }
    const legsOf = (name: string) =>
      (layerNamed(name)!.getItems({ match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && !i.data?.isHelper && i.bounds.height > 100 }) as paper.Path[]);
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.cancelAlteration();
    expect(legsOf("Front")).toHaveLength(6);
    expect(legsOf("Front").every((l) => l.opacity === 1)).toBe(true);

    AlterEngine.startAlteration("blend_sizes");
    // The change between sizes ends part way up the dart.
    AlterEngine.openDefinition()!.moveHandle!("line:1", new scope.Point(400, 560));
    AlterEngine.commitAlteration();
    const legs = legsOf("Front (Altered)");
    expect(legs).toHaveLength(2);
    const [a, b] = legs;
    expect(a.firstSegment.point.getDistance(b.firstSegment.point)).toBeLessThan(0.01);
    const [outline] = outlines(layerNamed("Front (Altered)")!);
    for (const leg of legs) expect(outline.getNearestPoint(leg.lastSegment.point).getDistance(leg.lastSegment.point)).toBeLessThan(0.01);
  });

  it("tints the piece blue, pink and orange, and marks each line with its size", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.appendChild(scope.view.element);
    AlterEngine.startAlteration("blend_sizes");
    const tint = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isHelper && i.className === "Path" && !!i.fillColor && i.fillColor.type === "gradient" });
    expect(tint).toHaveLength(1);
    expect(AlterEngine.lineColour(0)).toBe("#0072b2");
    expect(AlterEngine.lineColour(0.5)).toBe("#cc79a7");
    expect(AlterEngine.lineColour(1)).toBe("#e69f00");
    expect(host.querySelectorAll("[data-line]")).toHaveLength(2);
    AlterEngine.pickBlendSize(1, "layer-10");
    expect(host.querySelector('[data-line="1"] .dropdown-label')?.textContent).toContain("Size 10");
    host.querySelector<HTMLElement>(".edit-blend-remove-line")!.click();
    expect(host.querySelectorAll("[data-line]")).toHaveLength(1);
    AlterEngine.cancelAlteration();
    expect(host.querySelector(".edit-level-pickers")).toBeNull();
    host.remove();
  });

  it("gives each line its own colour, whatever its size", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.addBlendLine();
    for (const i of [0, 1, 2]) AlterEngine.pickBlendSize(i, "layer-10");
    expect(lineColours()).toEqual(["#0072b2", "#cc79a7", "#e69f00"]);
  });

  it("keeps the colours when the guides are drawn again for a zoom", () => {
    AlterEngine.startAlteration("blend_sizes");
    Engine.settings.zoom = 3;
    AlterEngine.openDefinition()!.drawGuides!();
    const tint = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isHelper && i.className === "Path" && !!i.fillColor && i.fillColor.type === "gradient" });
    expect(tint).toHaveLength(1);
  });

  const grainlineTo = (x: number, y: number) => {
    const group = new scope.Group({ parent: scope.project.activeLayer });
    group.data = { isGrainline: true, grainlineArrows: "both" };
    new scope.Path.Line({ from: [400, 400], to: [400 + x, 400 + y], strokeColor: "black", parent: group });
  };
  const angleNow = () => (AlterEngine.openDefinition()!.current() as { angle: number }).angle;

  it("blends along the grainline to start with", () => {
    grainlineTo(0, 100);
    AlterEngine.startAlteration("blend_sizes");
    expect(angleNow()).toBeCloseTo(0);
  });

  it("starts upright on a piece cut on the bias", () => {
    grainlineTo(100, 100);
    AlterEngine.startAlteration("blend_sizes");
    expect(angleNow()).toBeCloseTo(45);
  });

  it("turns with its handle, settling on 45° and 90°, and keeps the turn with the step", () => {
    AlterEngine.startAlteration("blend_sizes");
    const def = AlterEngine.openDefinition()!;
    const turnTo = (degrees: number) => {
      const r = (degrees * Math.PI) / 180;
      def.moveHandle!("turn", new scope.Point(400 + 300 * Math.sin(r), 400 - 300 * Math.cos(r)));
    };
    turnTo(20);
    expect(angleNow()).toBeCloseTo(20);
    turnTo(43);
    expect(angleNow()).toBe(45);
    turnTo(88);
    expect(angleNow()).toBe(90);
    AlterEngine.commitAlteration();
    expect(AlterEngine.savedAlteration(layerNamed("Front (Altered)")!)?.settings).toMatchObject({ angle: 90 });
  });

  it("mixes the colours in HSL, the short way round the hues", () => {
    // Halfway from pink to orange is a warm red, not the brown that mixing in RGB gives.
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(AlterEngine.lineColour(0.75).slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(180);
    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(b);
  });

  it("has nothing to blend in a pattern with one size", () => {
    Engine.settings.patternLayers = [{ id: "layer-8", name: "Size 8", visible: true }];
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(AlterEngine.blendProblem()).toMatch(/can't be told apart/);
  });

  it("is a step: it can be opened again and changed", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.removeBlendLine(0);
    AlterEngine.commitAlteration();
    const piece = layerNamed("Front (Altered)")!;
    expect(AlterEngine.alterationSteps(piece).map((s) => s.type)).toEqual(["blend_sizes"]);
    expect(AlterEngine.savedAlteration(piece)?.settings).toMatchObject({ lines: [{ size: "layer-12" }] });
  });

  describe("with darts", () => {
    const open = (name: string) => {
      Engine.settings.activeLayerName = name;
      layerNamed(name)!.activate();
    };
    /** Adds a dart 1" wide to the middle of the largest size's top edge, its point at y = `tipY`. */
    const addDart = (name: string, tipY = 400) => {
      open(name);
      AlterEngine.startAlteration("dart");
      AlterEngine.openDefinition()!.moveHandle!("point", new scope.Point(400, tipY));
      AlterEngine.alterState.spreadAmount = 1;
      AlterEngine.refreshAlteration();
      AlterEngine.commitAlteration();
    };
    const stepTypes = () => AlterEngine.alterationSteps(layerNamed("Front (Altered)")).map((s) => s.type);
    const legsOf = (layer: paper.Layer) => layer.getItems({ match: (i: paper.Item) => !!i.data?.isDartLegs }) as paper.Path[];
    /** The piece has one outline, and its one dart's legs end at points of it, with the cap between them. */
    const expectLegsOnSeam = () => {
      const piece = layerNamed("Front (Altered)")!;
      const closed = outlines(piece);
      expect(closed).toHaveLength(1);
      const legs = legsOf(piece);
      expect(legs).toHaveLength(1);
      const at = [legs[0].firstSegment, legs[0].lastSegment].map((end) => closed[0].segments.findIndex((s) => s.point.getDistance(end.point) < 0.01));
      expect(Math.min(...at)).toBeGreaterThanOrEqual(0);
      const n = closed[0].segments.length;
      expect([2, n - 2]).toContain(Math.abs(at[0] - at[1]));
      return { outline: closed[0], legs: legs[0] };
    };

    it("goes before a dart already made, which is made again on the blended seam", () => {
      addDart("Front");
      open("Front (Altered)");
      AlterEngine.startAlteration("blend_sizes");
      expect(AlterEngine.blendProblem()).toBeNull();
      expect(AlterEngine.blendNote()).toMatch(/darts go back on/);
      AlterEngine.commitAlteration();
      expect(stepTypes()).toEqual(["blend_sizes", "dart"]);
      // The smallest size is at the top: its seam is at y = 200, not the largest's 160.
      const { legs } = expectLegsOnSeam();
      expect(legs.firstSegment.point.y).toBeCloseTo(200, 1);
      expect(scope.project.layers.map((l) => l.name).sort()).toEqual(["Front", "Front (Altered)"]);
    });

    it("goes after the steps before the dart, and Cancel leaves the piece as it was", () => {
      open("Front");
      AlterEngine.startAlteration("slash_spread", "lengthen");
      AlterEngine.applySpread(1);
      AlterEngine.commitAlteration();
      addDart("Front (Altered)");
      open("Front (Altered)");
      AlterEngine.startAlteration("blend_sizes");
      AlterEngine.cancelAlteration();
      expect(stepTypes()).toEqual(["slash_spread", "dart"]);
      expect(layerNamed("Front (Altered)")!.visible).toBe(true);
      expect(scope.project.layers).toHaveLength(2);
      AlterEngine.startAlteration("blend_sizes");
      AlterEngine.commitAlteration();
      expect(stepTypes()).toEqual(["slash_spread", "blend_sizes", "dart"]);
      expectLegsOnSeam();
    });

    it("has a moved dart turn the blended outline", () => {
      open("Front");
      AlterEngine.startAlteration("dart", "wedge");
      const def = AlterEngine.openDefinition()!;
      def.moveHandle!("source", new scope.Point(400, 160));
      def.moveHandle!("apex", new scope.Point(400, 400));
      def.moveHandle!("target", new scope.Point(540, 400));
      AlterEngine.alterState.spreadAmount = 0.5;
      AlterEngine.refreshAlteration();
      AlterEngine.commitAlteration();
      open("Front (Altered)");
      AlterEngine.startAlteration("blend_sizes");
      AlterEngine.commitAlteration();
      expect(stepTypes()).toEqual(["blend_sizes", "dart"]);
      expectLegsOnSeam();
    });

    it("says so when the dart doesn't fit the blended piece, instead of leaving it off quietly", () => {
      // The point is in the largest size, above the smallest's top edge.
      addDart("Front", 180);
      open("Front (Altered)");
      AlterEngine.startAlteration("blend_sizes");
      AlterEngine.commitAlteration();
      expect(stepTypes()).toEqual(["blend_sizes"]);
      expect(document.body.textContent).toMatch(/was taken off/);
    });

    it("puts a dart on the largest size shown, leaving the hidden ones as they were", () => {
      Engine.settings.patternLayers![2].visible = false;
      Engine.showPatternLayers();
      addDart("Front");
      const piece = layerNamed("Front (Altered)")!;
      // Size 10's top edge is at 180; size 12, hidden, is still a plain rectangle.
      expect(legsOf(piece)[0].segments[0].point.y).toBeCloseTo(180, 0);
      expect(outlines(piece).find((p) => p.data.layer === "layer-12")!.segments).toHaveLength(4);
    });

    it("says a dart is on the largest size, only on a piece with several", () => {
      open("Front");
      AlterEngine.startAlteration("dart");
      expect(AlterEngine.onLargestSize()).toBe(true);
      AlterEngine.cancelAlteration();
      Engine.settings.patternLayers = [{ id: "layer-8", name: "Size 8", visible: true }];
      AlterEngine.startAlteration("dart");
      expect(AlterEngine.onLargestSize()).toBe(false);
      AlterEngine.cancelAlteration();
      Engine.settings.patternLayers = [
        { id: "layer-8", name: "Size 8", visible: false },
        { id: "layer-10", name: "Size 10", visible: false },
        { id: "layer-12", name: "Size 12", visible: true },
      ];
      AlterEngine.startAlteration("dart");
      expect(AlterEngine.onLargestSize()).toBe(false);
    });
  });
});
