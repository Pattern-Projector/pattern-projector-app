import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import "../alterations/blend-sizes";

describe("Blending between sizes", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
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

  it("takes one size for the whole piece, leaving that size's outline and its notch", () => {
    AlterEngine.startAlteration("blend_sizes");
    expect(alter.mode).toBe("blend_sizes");
    expect(AlterEngine.blendProblem()).toBeNull();
    // A piece that uses one measurement is that size all over.
    AlterEngine.setBlendUses("bust", false);
    AlterEngine.setBlendUses("hip", false);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    AlterEngine.commitAlteration();

    const piece = layerNamed("Front (Altered)")!;
    expect(layerNamed("Front (Altered)")?.data.alterationRecord.type).toBe("blend_sizes");
    expect(piece.data.alterationRecord.settings.used).toEqual(["waist"]);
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

  it("blends down the piece from the size at the top to the size at the bottom", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.commitAlteration();
    const piece = layerNamed("Front (Altered)")!;
    const blended = outlines(piece);
    expect(blended).toHaveLength(1);
    // Between the smallest (200 wide) and the largest (280), and no wider than that.
    expect(blended[0].bounds.width).toBeGreaterThan(200);
    expect(blended[0].bounds.width).toBeLessThanOrEqual(280.001);
    expect(piece.data.alterationRecord.settings.used).toEqual(["bust", "waist", "hip"]);
    expect(Object.keys(piece.data.alterationRecord.settings.levels)).toEqual(["bust", "waist", "hip"]);
  });

  it("moves a level line with its handle, keeping the lines in order", () => {
    AlterEngine.startAlteration("blend_sizes");
    const def = AlterEngine.openDefinition()!;
    const before = def.current() as { levels: Record<string, number> };
    const handle = def.handles!().find((h) => h.key === "waist")!;
    def.moveHandle!("waist", new scope.Point(handle.point.x, handle.point.y + 5000));
    const after = def.current() as { levels: Record<string, number> };
    // Dragged past the hip line, it stops just short of it.
    expect(after.levels.waist).toBeGreaterThan(before.levels.waist);
    expect(after.levels.waist).toBeLessThan(after.levels.hip);
    def.moveHandle!("bust", new scope.Point(handle.point.x, -5000));
    expect((def.current() as { levels: Record<string, number> }).levels.bust).toBe(0);
  });

  it("says why when a piece's sizes can't be matched, and can't be applied", () => {
    // The largest size is a triangle: its corners can't be matched to the other sizes'.
    scope.project.activeLayer.children.filter((c) => c.data.layer === "layer-12").forEach((c) => c.remove());
    new scope.Path({ segments: [[260, 160], [540, 160], [260, 640]], closed: true, strokeColor: "black", strokeWidth: 1, data: { layer: "layer-12" }, parent: scope.project.activeLayer });
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendProblem()).toMatch(/Couldn't match the sizes of Front/);
    expect(AlterEngine.isAlterationReady()).toBe(false);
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
    Engine.settings.measurementSizes = { bust: "layer-8", waist: "layer-8", hip: "layer-10" };
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendProblem()).toBeNull();
    Engine.settings.measurementSizes = { bust: "layer-8", waist: "layer-10", hip: "layer-12" };
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.blendProblem()).toMatch(/corners/);
  });

  it("tints the piece from blue through purple to yellow, and puts a picker at the end of each level line", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.appendChild(scope.view.element);
    AlterEngine.startAlteration("blend_sizes");
    const tint = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isHelper && i.className === "Path" && !!i.fillColor && i.fillColor.type === "gradient" });
    expect(tint).toHaveLength(1);
    expect(AlterEngine.sizeColour(0)).toBe("#2563eb");
    expect(AlterEngine.sizeColour(0.5)).toBe("#7341a8");
    expect(AlterEngine.sizeColour(1)).toBe("#f2b632");
    const pickers = [...host.querySelectorAll<HTMLElement>(".edit-level-picker")];
    expect(pickers.map((p) => p.dataset.measurement)).toEqual(["bust", "waist", "hip"]);
    // Picking a size there is the same as in the toolbar.
    AlterEngine.pickBlendSize("hip", "layer-10");
    expect(host.querySelector('[data-measurement="hip"] .dropdown-label')?.textContent).toContain("Size 10");
    AlterEngine.cancelAlteration();
    expect(host.querySelector(".edit-level-pickers")).toBeNull();
    host.remove();
  });

  it("has nothing to blend in a pattern with one size", () => {
    Engine.settings.patternLayers = [{ id: "layer-8", name: "Size 8", visible: true }];
    AlterEngine.startAlteration("blend_sizes");
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(AlterEngine.blendProblem()).toMatch(/can't be told apart/);
  });

  it("needs a measurement to use, and picking a size has the piece use it again", () => {
    AlterEngine.startAlteration("blend_sizes");
    for (const m of ["bust", "waist", "hip"] as const) AlterEngine.setBlendUses(m, false);
    expect(AlterEngine.isAlterationReady()).toBe(false);
    expect(AlterEngine.blendProblem()).toMatch(/at least one measurement/);
    AlterEngine.pickBlendSize("waist", "layer-12");
    expect(AlterEngine.blendUses("waist")).toBe(true);
    expect(AlterEngine.isAlterationReady()).toBe(true);
    expect(Engine.settings.measurementSizes?.waist).toBe("layer-12");
    expect(AlterEngine.blendSizeChoices().map((s) => s.name)).toEqual(["Size 8", "Size 10", "Size 12"]);
  });

  it("is a step: it can be opened again and changed", () => {
    AlterEngine.startAlteration("blend_sizes");
    AlterEngine.setBlendUses("bust", false);
    AlterEngine.setBlendUses("waist", false);
    AlterEngine.commitAlteration();
    const piece = layerNamed("Front (Altered)")!;
    expect(AlterEngine.alterationSteps(piece).map((s) => s.type)).toEqual(["blend_sizes"]);
    expect(AlterEngine.savedAlteration(piece)?.settings).toMatchObject({ used: ["hip"] });
  });
});
