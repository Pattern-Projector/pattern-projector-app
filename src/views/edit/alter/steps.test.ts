import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import * as AlterEngine from "../alter-engine";
import { listedPieces, renderAlterations } from "../drawer-alterations";
import { deletePieceLayer } from "../delete";
import { importInitialSvg } from "../import-initial";
import { alignTo } from "./show-original";
import type { SavedAlteration, SlashSettings } from "./types";

/** A slash and spread step's settings. */
const settings = (step: SavedAlteration) => AlterEngine.settingsOf(step) as SlashSettings;
const stepKind = (step: SavedAlteration) => AlterEngine.slashKind(settings(step));

describe("A piece's slash and spread steps", () => {
  let scope: paper.PaperScope;
  const alter = AlterEngine.alterState;
  const layerNamed = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const names = () => scope.project.layers.map((l) => l.name).sort();
  const heightOf = (layer: paper.Layer) =>
    (layer.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[])[0].bounds.height;

  /** Slashes and spreads the skirt, then lengthens the result: two steps. */
  function twoSteps(): paper.Layer {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.applySpread(0.5);
    AlterEngine.commitAlteration();
    const first = layerNamed("Skirt (Altered)");
    first.activate();
    Engine.settings.activeLayerName = first.name;
    AlterEngine.startAlteration("slash_spread", "lengthen");
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();
    return layerNamed("Skirt (Altered)");
  }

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
    // Nothing left for a later frame to draw (the test canvas can't draw curves).
    scope.project.clear();
  });

  it("Undo after Cancel goes back to before the alteration, not to its working copy", () => {
    Engine.resetHistory();
    Engine.pushHistory();
    const before = names();
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.applySpread(0.5);
    // The toolbar and drawer being drawn again records what changed.
    Engine.snapshotProject();
    Engine.commitHistory();
    AlterEngine.cancelAlteration();
    Engine.snapshotProject();
    Engine.commitHistory();
    expect(names()).toEqual(before);
    Engine.undo();
    expect(names().filter((n) => n.includes("(Altered)"))).toEqual([]);
    expect(names()).toEqual(before);
  });

  it("a new step starts at 0", () => {
    AlterEngine.startAlteration("slash_spread");
    expect(alter.spreadAmount).toBe(0);
    AlterEngine.cancelAlteration();
    AlterEngine.startAlteration("slash_spread", "lengthen");
    expect(alter.spreadAmount).toBe(0);
    expect(alter.spreadType).toBe("parallel");
  });

  it("a second slash and spread is another step, on the same piece", () => {
    const piece = twoSteps();
    const steps = AlterEngine.alterationSteps(piece);

    expect(steps).toHaveLength(2);
    expect(settings(steps[0]).spreadType).toBe("pivot");
    expect(settings(steps[1]).spreadType).toBe("parallel");
    expect(stepKind(steps[1])).toBe("lengthen");
    // One altered piece with the one name, and the piece it began as kept out of sight.
    expect(names()).toEqual(["Skirt", "Skirt (Altered)"]);
    expect(piece.visible).toBe(true);
    expect(layerNamed("Skirt").visible).toBe(false);
    expect(piece.data.alterationOriginal).toBe("Skirt");
    expect(piece.data.alterationRecord.originalLayerName).toBe("Skirt");
  });

  it("a lengthen makes the piece longer than the step before it left it", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.applySpread(0.5);
    AlterEngine.commitAlteration();
    const before = heightOf(layerNamed("Skirt (Altered)"));
    AlterEngine.startAlteration("slash_spread", "lengthen");
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();
    expect(heightOf(layerNamed("Skirt (Altered)"))).toBeGreaterThan(before + 90);
  });

  it("changing an earlier step does the later ones again", () => {
    const piece = twoSteps();
    const lengthened = AlterEngine.alterationSteps(piece)[1];

    AlterEngine.changeStep(piece, 0);
    expect(alter.mode).toBe("slash_spread");
    expect(alter.stepsBefore).toHaveLength(0);
    expect(alter.stepsAfter).toHaveLength(1);
    expect(alter.spreadAmount).toBe(0.5);
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();

    const changed = layerNamed("Skirt (Altered)");
    const steps = AlterEngine.alterationSteps(changed);
    expect(steps).toHaveLength(2);
    expect(settings(steps[0]).spreadAmount).toBe(1);
    expect(settings(steps[1]).spreadAmount).toBe(settings(lengthened).spreadAmount);
    expect(names()).toEqual(["Skirt", "Skirt (Altered)"]);
    expect(changed.visible).toBe(true);
  });

  /** Changes a saved piece so it isn't what its steps would make now, as one made by an older version can be. */
  function madeBefore(piece: paper.Layer) {
    const line = piece.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper })[0] as paper.Path;
    line.segments[0].point.x -= 30;
    return () => (layerNamed("Skirt (Altered)").getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper }) as paper.Path[]).map((p) => p.pathData);
  }

  it("a step opened and applied with nothing changed leaves the piece as it was saved", () => {
    const piece = twoSteps();
    const lines = madeBefore(piece);
    const before = lines();
    const steps = JSON.stringify(piece.data.alterationSteps);
    for (const index of [0, 1]) {
      AlterEngine.changeStep(layerNamed("Skirt (Altered)"), index);
      AlterEngine.commitAlteration();
      expect(alter.mode).toBe("none");
      expect(lines()).toEqual(before);
      expect(JSON.stringify(layerNamed("Skirt (Altered)").data.alterationSteps)).toBe(steps);
      expect(names()).toEqual(["Skirt", "Skirt (Altered)"]);
      expect(layerNamed("Skirt (Altered)").visible).toBe(true);
    }
  });

  it("a step changed and put back leaves the piece as it was; one that's changed is worked out again", () => {
    const lines = madeBefore(twoSteps());
    const before = lines();
    AlterEngine.changeStep(layerNamed("Skirt (Altered)"), 1);
    AlterEngine.applySpread(2);
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();
    expect(lines()).toEqual(before);
    AlterEngine.changeStep(layerNamed("Skirt (Altered)"), 1);
    AlterEngine.applySpread(2);
    AlterEngine.commitAlteration();
    expect(lines()).not.toEqual(before);
    expect(settings(layerNamed("Skirt (Altered)").data.alterationSteps[1]).spreadAmount).toBe(2);
  });

  it("changing the last step starts from the steps before it", () => {
    const piece = twoSteps();
    AlterEngine.changeStep(piece, 1);
    try {
      expect(alter.stepsBefore).toHaveLength(1);
      expect(alter.stepsAfter).toHaveLength(0);
      expect(alter.spreadType).toBe("parallel");
      // The piece before the step is kept as a layer of its own while it's changed, then goes.
      expect(scope.project.layers.some((l) => l.data?.isStepBase)).toBe(true);
    } finally {
      AlterEngine.commitAlteration({ again: true });
    }
    expect(scope.project.layers.some((l) => l.data?.isStepBase)).toBe(false);
    expect(names()).toEqual(["Skirt", "Skirt (Altered)"]);
  });

  it("cancelling a changed step leaves the piece as it was", () => {
    const piece = twoSteps();
    const height = heightOf(piece);
    AlterEngine.changeStep(piece, 1);
    AlterEngine.cancelAlteration();

    expect(names()).toEqual(["Skirt", "Skirt (Altered)"]);
    const back = layerNamed("Skirt (Altered)");
    expect(back.visible).toBe(true);
    expect(layerNamed("Skirt").visible).toBe(false);
    expect(heightOf(back)).toBeCloseTo(height);
    expect(AlterEngine.alterationSteps(back)).toHaveLength(2);
  });

  it("only the last step can be deleted; with only the one, the alteration is undone", () => {
    const piece = twoSteps();
    AlterEngine.deleteAlterationStep(piece, 0);
    expect(AlterEngine.alterationSteps(layerNamed("Skirt (Altered)"))).toHaveLength(2);

    AlterEngine.deleteAlterationStep(piece, 1);
    const left = layerNamed("Skirt (Altered)");
    const steps = AlterEngine.alterationSteps(left);
    expect(steps).toHaveLength(1);
    expect(stepKind(steps[0])).not.toBe("lengthen");
    expect(names()).toEqual(["Skirt", "Skirt (Altered)"]);

    AlterEngine.deleteAlterationStep(left, 0);
    expect(names()).toEqual(["Skirt"]);
    expect(layerNamed("Skirt").visible).toBe(true);
  });

  it("deleting the last step keeps how the piece is cut", () => {
    const piece = twoSteps();
    piece.data.cutInfo = "Cut 4";
    AlterEngine.deleteAlterationStep(piece, 1);
    expect(layerNamed("Skirt (Altered)").data.cutInfo).toBe("Cut 4");
  });

  it("selecting another step in the list while one is open opens that one", () => {
    const piece = twoSteps();
    AlterEngine.changeStep(piece, 1);
    // The list's rows belong to the copy being altered, which stands in for the piece.
    AlterEngine.changeStep(layerNamed(alter.alteredLayerName!), 0);
    expect(alter.mode).toBe("slash_spread");
    expect(alter.stepsBefore).toHaveLength(0);
    expect(alter.stepsAfter).toHaveLength(1);
  });

  it("a save while a step is open keeps the piece and its steps, not the copy being altered", async () => {
    twoSteps();
    AlterEngine.changeStep(layerNamed("Skirt (Altered)"), 1);
    const svg = Engine.exportSVG();
    AlterEngine.cancelAlteration();

    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    await importInitialSvg(svg, "pattern.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    expect(listedPieces().map((l) => l.name)).toEqual(["Skirt (Altered)"]);
    expect(AlterEngine.alterationSteps(layerNamed("Skirt (Altered)"))).toHaveLength(2);
  });

  it("an added seam's original is put away too, and kept in the file so it can be taken back", async () => {
    AlterEngine.startAlteration("add_seam");
    AlterEngine.commitAlteration();
    expect(listedPieces().map((l) => l.name).sort()).toEqual(["Skirt part 1", "Skirt part 2"]);
    const svg = Engine.exportSVG();

    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    await importInitialSvg(svg, "pattern.svg", { onRasterLoad: () => {}, onOpened: () => {} });
    expect(listedPieces().map((l) => l.name).sort()).toEqual(["Skirt part 1", "Skirt part 2"]);
    AlterEngine.revertAlteration(layerNamed("Skirt part 1"));
    expect(listedPieces().map((l) => l.name)).toEqual(["Skirt"]);
    expect(Engine.isLayerVisible(layerNamed("Skirt"))).toBe(true);
  });

  it("deleting an altered piece deletes the piece it was altered from too", () => {
    twoSteps();
    deletePieceLayer(layerNamed("Skirt (Altered)"));
    expect(scope.project.layers.filter((l) => l.name)).toHaveLength(0);
  });

  it("joining an altered piece to another takes away the piece it was altered from", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.applySpread(0.5);
    AlterEngine.commitAlteration();
    const other = new scope.Layer({ name: "Yoke" });
    new scope.Path.Rectangle({ point: [100, 20], size: [200, 80], strokeColor: "black", parent: other });
    expect(Engine.joinPieceLayers([layerNamed("Skirt (Altered)"), other])).not.toBeNull();
    expect(scope.project.layers.some((l) => l.name === "Skirt")).toBe(false);
  });

  it("a step is named for how it was started, not for how its cut lies", () => {
    AlterEngine.startAlteration("slash_spread", "lengthen");
    AlterEngine.performSlash(new paper.Point(80, 200), new paper.Point(320, 320));
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();
    const piece = layerNamed("Skirt (Altered)");
    piece.activate();
    AlterEngine.startAlteration("slash_spread");
    alter.spreadType = "parallel";
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();
    expect(AlterEngine.alterationSteps(layerNamed("Skirt (Altered)")).map(stepKind)).toEqual(["lengthen", "slashSpread"]);
  });

  const panel = (layer: paper.Layer) => renderAlterations(layer, { refresh: () => {}, refreshCanvas: () => {} }, () => {}, () => {})!;

  it("selecting another step in the panel applies the one that's open first", () => {
    twoSteps();
    AlterEngine.changeStep(layerNamed("Skirt (Altered)"), 1);
    AlterEngine.applySpread(2);
    const rows = panel(layerNamed(alter.alteredLayerName!)).querySelectorAll<HTMLElement>(".edit-alter-step");
    rows[0].click();
    expect(alter.stepsBefore).toHaveLength(0);
    expect(settings(alter.stepsAfter[0]).spreadAmount).toBe(2);
  });

  it("the panel says why only the last step has an ×", () => {
    AlterEngine.startAlteration("slash_spread");
    const open = panel(layerNamed(alter.alteredLayerName!));
    expect(open.querySelector(".edit-alter-hint")).toBeNull();
    // The step being made is listed, and can't be left for another.
    expect(open.querySelector(".edit-alter-step")?.getAttribute("aria-disabled")).toBe("true");
    AlterEngine.cancelAlteration();

    const piece = twoSteps();
    const list = panel(piece);
    expect(list.querySelector(".edit-alter-hint")?.textContent).toBe("Only the last alteration can be deleted.");
    expect(list.querySelectorAll(".edit-alter-step-delete")).toHaveLength(1);
  });

  it("Show original draws the piece as it was under it, following it when it's moved", () => {
    const piece = twoSteps();
    new scope.Layer({ name: "Background" });
    const ghosts = () => {
      AlterEngine.syncShownOriginal();
      return scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isShownOriginal });
    };
    expect(ghosts()).toHaveLength(0);
    panel(piece).querySelector<HTMLElement>(".edit-alter-show-original")!.click();
    expect(ghosts()).toHaveLength(1);
    expect(panel(piece).querySelector(".edit-alter-show-original")?.getAttribute("aria-pressed")).toBe("true");
    panel(piece).querySelector<HTMLElement>(".edit-alter-show-original")!.click();
    expect(ghosts()).toHaveLength(0);
  });

  it("Show original is drawn over the piece, so a filled piece doesn't hide it", () => {
    const piece = twoSteps();
    for (const item of piece.getItems({ class: scope.Path })) (item as paper.Path).fillColor = new scope.Color("#fdfeff");
    AlterEngine.setOriginalShown("Skirt");
    try {
      AlterEngine.syncShownOriginal();
      const ghost = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isShownOriginal })[0];
      expect(ghost.layer).toBe(piece);
      expect(piece.children.slice(ghost.index + 1).every((c) => c.data?.isHelper)).toBe(true);
      // Being in the piece doesn't make it draw again every time.
      AlterEngine.syncShownOriginal();
      expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isShownOriginal })).toEqual([ghost]);
    } finally {
      AlterEngine.setOriginalShown(null);
      AlterEngine.syncShownOriginal();
    }
  });

  it("Show original leaves out lines that are hidden", () => {
    // Another size, around the one shown.
    const other = new scope.Path.Rectangle({ point: [50, 50], size: [300, 400], strokeColor: "black", parent: layerNamed("Skirt") });
    other.data = { layer: "xl" };
    const piece = twoSteps();
    other.visible = false;
    new scope.Layer({ name: "Background" });
    AlterEngine.setOriginalShown("Skirt");
    try {
      AlterEngine.syncShownOriginal();
      const ghost = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isShownOriginal })[0];
      expect(ghost.children).toHaveLength(1);
      expect(ghost.bounds.width).toBeLessThan(other.bounds.width);
      expect(piece.visible).toBe(true);
    } finally {
      AlterEngine.setOriginalShown(null);
      AlterEngine.syncShownOriginal();
    }
  });

  it("the original stays with the part that wasn't altered when the piece is moved", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.applySpread(1.5);
    AlterEngine.commitAlteration();
    const piece = layerNamed("Skirt (Altered)");
    new scope.Layer({ name: "Background" });
    AlterEngine.setOriginalShown("Skirt");
    try {
      Engine.translateLayerItems(piece, new paper.Point(137, 61));
      AlterEngine.syncShownOriginal();
      const ghost = scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isShownOriginal })[0];
      expect(ghost.bounds.x).toBeCloseTo(237, 0);
      expect(ghost.bounds.y).toBeCloseTo(161, 0);
    } finally {
      AlterEngine.setOriginalShown(null);
      AlterEngine.syncShownOriginal();
    }
  });

  it("the original lines up with a piece that was moved and turned", () => {
    const from = new scope.Path({ segments: [[0, 0], [200, 0], [230, 300], [0, 340]], closed: true, insert: false });
    const to = from.clone({ insert: false }) as paper.Path;
    to.segments[2].point = new paper.Point(290, 310);
    to.rotate(30, new paper.Point(0, 0));
    to.translate(new paper.Point(500, 120));
    const m = alignTo([from], [to]);
    for (const i of [0, 1, 3]) expect(m.transform(from.segments[i].point).getDistance(to.segments[i].point)).toBeLessThan(0.75);
  });

  it("the original lines up with a piece that was flipped", () => {
    const from = new scope.Path({ segments: [[0, 0], [200, 0], [230, 300], [0, 340]], closed: true, insert: false });
    const to = from.clone({ insert: false }) as paper.Path;
    to.scale(-1, 1, new paper.Point(400, 0));
    const m = alignTo([from], [to]);
    for (const i of [0, 1, 2, 3]) expect(m.transform(from.segments[i].point).getDistance(to.segments[i].point)).toBeLessThan(0.75);
  });

  it("an added seam is in the panel too, and its × takes it off", () => {
    AlterEngine.startAlteration("add_seam");
    AlterEngine.commitAlteration();
    const row = panel(layerNamed("Skirt part 1")).querySelector<HTMLElement>(".edit-alter-step")!;
    expect(row.querySelector(".edit-alter-step-name")?.textContent).toBe("Add a seam");
    row.querySelector<HTMLElement>(".edit-alter-step-delete")!.click();
    expect(listedPieces().map((l) => l.name)).toEqual(["Skirt"]);
  });

  it("Apply is ready once an amount is set", async () => {
    const { renderEditToolbar } = await import("../toolbar");
    Engine.settings.activeTool = "alter";
    AlterEngine.startAlteration("slash_spread");
    const noop = () => {};
    const toolbar = renderEditToolbar({ setTool: noop, save: noop, project: noop, refresh: noop, refreshCanvas: noop } as never);
    document.body.append(toolbar);
    try {
      const apply = toolbar.querySelector<HTMLButtonElement>(".edit-alter-apply")!;
      expect(apply.disabled).toBe(true);
      const amount = toolbar.querySelector<HTMLInputElement>('input[aria-label="How much"]')!;
      // The step in the drawer shows the amount as it's typed too.
      const panelEl = renderAlterations(layerNamed(alter.alteredLayerName!), { refresh: () => {}, refreshCanvas: () => {} }, () => {}, () => {})!;
      document.body.append(panelEl);
      // Ready as it's typed, not only once it's entered.
      amount.value = "1";
      amount.dispatchEvent(new Event("input"));
      expect(apply.disabled).toBe(false);
      expect(panelEl.querySelector(".is-editing .edit-alter-step-amount")?.textContent).toBe("1 in");
      panelEl.remove();
      amount.value = "0";
      amount.dispatchEvent(new Event("input"));
      expect(apply.disabled).toBe(true);
    } finally {
      toolbar.remove();
    }
  });

  it("a lengthen has no pivot option: it's always spread evenly", async () => {
    const { renderEditToolbar } = await import("../toolbar");
    Engine.settings.activeTool = "alter";
    const noop = () => {};
    const actions = { setTool: noop, save: noop, project: noop, refresh: noop, refreshCanvas: noop } as never;
    AlterEngine.startAlteration("slash_spread", "lengthen");
    expect(renderEditToolbar(actions).querySelector(".edit-alter-spread-type")).toBeNull();
    AlterEngine.cancelAlteration();
    AlterEngine.startAlteration("slash_spread");
    expect(renderEditToolbar(actions).querySelector(".edit-alter-spread-type")).not.toBeNull();
  });

  it("a piece altered before steps were kept has the one", () => {
    const layer = new scope.Layer({ name: "Old" });
    layer.data = { alterationRecord: { type: "slash_spread", originalLayerName: "Skirt", spreadAmount: 1 } };
    expect(AlterEngine.alterationSteps(layer)).toHaveLength(1);
    layer.data = { alterationRecord: { type: "add_seam" } };
    expect(AlterEngine.alterationSteps(layer)).toHaveLength(0);
  });

  it("the drawer lists the altered piece, not the one it came from", () => {
    expect(listedPieces().map((l) => l.name)).toEqual(["Skirt"]);
    twoSteps();
    expect(listedPieces().map((l) => l.name)).toEqual(["Skirt (Altered)"]);
  });

  /** A grainline for the skirt, from a to b. */
  function grainlineFrom(a: [number, number], b: [number, number]) {
    const group = new scope.Group({ parent: layerNamed("Skirt") });
    group.data = { isGrainline: true, grainlineArrows: "both" };
    new scope.Path.Line({ from: a, to: b, strokeColor: "black", parent: group });
  }

  it("a lengthen starts square to the grainline", () => {
    grainlineFrom([200, 150], [200, 350]);
    AlterEngine.startAlteration("slash_spread", "lengthen");
    expect(alter.alongGrain).toBe(true);
    expect(alter.grainAngle).toBeCloseTo(90);
    expect(alter.slashStart!.y).toBeCloseTo(alter.slashEnd!.y);
    expect(alter.slashStart!.x).toBeLessThan(alter.slashEnd!.x);
  });

  it("an even spread goes along a slanted grainline, and is kept with the step", () => {
    grainlineFrom([200, 350], [230, 150]);
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.performSlash(new paper.Point(80, 300), new paper.Point(720, 300));
    alter.spreadType = "parallel";
    AlterEngine.applySpread(1);
    const move = alter.currentSpreadTranslation!;
    const off = Math.abs((((move.angle - alter.grainAngle!) % 180) + 180) % 180);
    expect(Math.min(off, 180 - off)).toBeLessThan(0.01);
    expect(move.length).toBeCloseTo(96);
    AlterEngine.commitAlteration();
    expect(settings(AlterEngine.alterationSteps(layerNamed("Skirt (Altered)"))[0]).grainAngle).toBeCloseTo(alter.grainAngle ?? 0, 0);
  });

  it("with the grainline off, an even spread goes straight out from the cut", () => {
    grainlineFrom([200, 350], [230, 150]);
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.performSlash(new paper.Point(80, 300), new paper.Point(720, 300));
    alter.spreadType = "parallel";
    alter.alongGrain = false;
    AlterEngine.applySpread(1);
    expect(alter.currentSpreadTranslation!.x).toBeCloseTo(0);
    expect(AlterEngine.alterState.currentSpreadTranslation!.length).toBeCloseTo(96);
  });

  it("a pivot opens the edges at the cut: the side below stays, the side above turns with it", () => {
    AlterEngine.startAlteration("slash_spread");
    AlterEngine.performSlash(new paper.Point(80, 350), new paper.Point(320, 350));
    AlterEngine.applySpread(1);
    const outline = (layerNamed(alter.alteredLayerName!).getItems({ match: (i: paper.Item) => i.className === "Path" && (i as paper.Path).closed && !i.data?.isHelper }) as paper.Path[])[0];
    const points = outline.segments.map((sg) => sg.point);
    // Two points where the cut crosses each side edge.
    expect(points).toHaveLength(8);
    // Below the cut nothing moves: the hem corners, and a point at each crossing.
    for (const kept of [[100, 400], [300, 400], [100, 350], [300, 350]]) {
      expect(points.some((pt) => pt.getDistance(new paper.Point(kept[0], kept[1])) < 1e-6)).toBe(true);
    }
    // At the right edge, the far side's point has moved away from the one that stayed: the gap.
    const right = points.filter((pt) => Math.abs(pt.y - 350) < 100 && pt.x > 250 && pt.getDistance(new paper.Point(300, 400)) > 1);
    const gap = Math.max(...right.map((pt) => pt.getDistance(new paper.Point(300, 350))));
    expect(gap).toBeGreaterThan(50);
    // The side above turned as one: its edge is as long as it was.
    const topRight = points.reduce((a, b) => (b.y + -b.x < a.y + -a.x ? b : a));
    const moved = right.reduce((a, b) => (b.getDistance(new paper.Point(300, 350)) > a.getDistance(new paper.Point(300, 350)) ? b : a));
    expect(topRight.getDistance(moved)).toBeCloseTo(250, 0);
  });

  it("a pivot doesn't go by the grainline: its cut doesn't snap to it", () => {
    grainlineFrom([200, 150], [200, 350]);
    AlterEngine.startAlteration("slash_spread");
    expect(alter.spreadType).toBe("pivot");
    expect(AlterEngine.spreadGrain()).toBeNull();
    expect(AlterEngine.snapToGrain(new paper.Point(100, 300), new paper.Point(500, 310)).y).toBeCloseTo(310);
  });

  it("a cut end settles square to the grainline when it's close, and not otherwise", () => {
    grainlineFrom([200, 150], [200, 350]);
    AlterEngine.startAlteration("slash_spread");
    alter.spreadType = "parallel";
    const fixed = new paper.Point(100, 300);
    const near = AlterEngine.snapToGrain(fixed, new paper.Point(500, 310));
    expect(near.y).toBeCloseTo(300);
    const far = AlterEngine.snapToGrain(fixed, new paper.Point(500, 360));
    expect(far.y).toBeCloseTo(360);
  });

  it("a printed line along the cut stays on both edges of the gap", () => {
    const printed = new scope.Path.Line({ from: [120, 300], to: [280, 300], strokeColor: "black", parent: layerNamed("Skirt") });
    expect(printed.segments).toHaveLength(2);
    AlterEngine.startAlteration("slash_spread", "lengthen");
    AlterEngine.applySpread(1);
    AlterEngine.commitAlteration();
    const lines = (layerNamed("Skirt (Altered)").getItems({
      match: (i: paper.Item) => i.className === "Path" && !(i as paper.Path).closed && (i as paper.Path).segments.length === 2,
    }) as paper.Path[]).map((p) => Math.round(p.bounds.y)).sort((a, b) => a - b);
    expect(lines).toEqual([204, 300]);
  });

  it("with no grainline, a tap on a line inside the piece picks the line to go by", () => {
    new scope.Path.Line({ from: [200, 150], to: [200, 350], strokeColor: "black", parent: layerNamed("Skirt") });
    AlterEngine.startAlteration("slash_spread");
    expect(alter.grainAngle).toBeNull();
    alter.pickingGrain = true;
    expect(AlterEngine.pickGrainAt(new paper.Point(200, 250), 5)).toBe(true);
    expect(alter.grainAngle).toBeCloseTo(90);
    expect(alter.alongGrain).toBe(true);
    expect(alter.pickingGrain).toBe(false);
    expect(AlterEngine.pickGrainAt(new paper.Point(20, 20), 5)).toBe(false);
  });
});
