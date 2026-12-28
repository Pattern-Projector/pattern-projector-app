import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import { CLEAN_UP_DRAFT_LAYER } from "@/lib/pattern-layers";
import { state } from "@/state";
import { cleanUpBar, cleanUpRow, isCleaningUp, leaveCleaningUp, renderCleanUpPreview, showsCleanUp, startCleaningUp } from "./clean-up-panel";
import { canDeleteForTool } from "./delete";
import * as Engine from "./engine";
import { setupEditGestures } from "./gestures";
import { importInitialSvg } from "./import-initial";
import { renderEditToolbar, type EditActions } from "./toolbar";

vi.mock("@/worker/svg-processor", async (original) => ({ ...(await original<typeof import("@/worker/svg-processor")>()), inlineStyles: (svg: string) => svg }));

const toast = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dom", async (original) => ({ ...(await original<typeof import("@/lib/dom")>()), showToast: toast }));

describe("editing the points of a clean-up's new lines", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let stopGestures: () => void;
  /** As the app does after a change: what's drawn, then the drawer, which records the step. */
  const refresh = vi.fn(() => void Engine.commitHistory());
  const actions = { refresh, refreshCanvas: () => renderCleanUpPreview(), showRect: vi.fn(), showDrawer: vi.fn() };
  const redraw = () => {
    renderCleanUpPreview();
    refresh();
  };

  const line = (d: string, layer: string) => {
    const path = new scope.Path(d);
    path.set({ strokeColor: new scope.Color(0, 0, 0), strokeWidth: 1, data: { layer } });
  };
  /** A piece in two sizes, whose tops stop `gap` short of the side. */
  const piece = (name: string, x: number, gap: number) => {
    const layer = new scope.Layer({ name });
    for (const [i, size] of ["a", "b"].entries()) {
      const [l, r, t, b] = [x - 20 * i, x + 400 + 20 * i, 100 - 20 * i, 500 + 20 * i];
      line(`M${r - gap} ${t}H${l}V${b}`, size);
      line(`M${l} ${b}H${r}V${t}`, size);
    }
    return layer;
  };

  const layerOf = (name: string) => scope.project.layers.find((l) => l.name === name)!;
  const press = (which: "Cancel" | "Apply") => cleanUpBar(actions)[which === "Cancel" ? 0 : 1].click();
  /** A piece's row in the list, opened. */
  const row = (name: string) => {
    if (!cleanUpRow(layerOf(name), actions).sizes!.isOpen) cleanUpRow(layerOf(name), actions).sizes!.toggle();
    return cleanUpRow(layerOf(name), actions);
  };
  const sizeButton = (name: string, size: string) => [...row(name).under[0].querySelectorAll("button")].find((b) => b.textContent === size)!;
  const open = (name: string, size: string) => sizeButton(name, size).click();
  const pickedSize = () => ["Front", "Back"].flatMap((name) => cleanUpRow(layerOf(name), actions).under.flatMap((u) => [...u.querySelectorAll('[aria-pressed="true"]')].map((b) => `${name} ${b.textContent}`)))[0];

  const linesIn = (name: string, match: (i: paper.Item) => boolean) => scope.project.layers.find((l) => l.name === name)!.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && match(i) }) as paper.Path[];
  const drafts = (name: string, what: string) => linesIn(name, (i) => i.data.layer === CLEAN_UP_DRAFT_LAYER && i.data.draft === what);
  const places = (path: paper.Path) => path.segments.map((s) => [Math.round(s.point.x), Math.round(s.point.y)].join()).sort();
  const edited = () => Engine.editedOutline()!.line;
  const cornerAt = (path: paper.Path, x: number, y: number) => path.segments.some((s) => s.point.getDistance(new scope.Point(x, y)) < 1);

  const pointer = (type: string, x: number, y: number) => wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", bubbles: true }));
  const tap = (x: number, y: number) => {
    pointer("pointerdown", x, y);
    pointer("pointerup", x, y);
    refresh();
  };
  const drag = (from: [number, number], to: [number, number]) => {
    pointer("pointerdown", ...from);
    pointer("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    pointer("pointermove", ...to);
    pointer("pointerup", ...to);
    refresh();
  };
  const key = (k: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, code: k, bubbles: true }));
  const undo = () => {
    Engine.undo();
    redraw();
  };
  const redo = () => {
    Engine.redo();
    redraw();
  };
  const reopen = async () => {
    const svg = Engine.exportSVG();
    leaveCleaningUp();
    state.currentSvg = svg;
    await Engine.loadSettings("test.svg");
    Engine.settings.curvesRefitted = true;
    await importInitialSvg(svg, "test.svg", { onRasterLoad: () => {}, onOpened: () => {} });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    Engine.settings.zoom = 1;
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1200, 1000));
    Engine.setPaperScope(scope);
    Engine.settings.patternLayers = [{ id: "a", name: "8", visible: true }, { id: "b", name: "10", visible: true }];
    piece("Front", 100, 0);
    piece("Back", 700, 50);
    Engine.settings.activeLayerName = "Front";
    state.currentFileName = "test.svg";
    Engine.snapshotProject();
    Engine.resetHistory("Opened");
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    stopGestures = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: renderCleanUpPreview, refreshUI: refresh });
    startCleaningUp(actions);
  });
  afterEach(() => {
    leaveCleaningUp();
    stopGestures();
    wrapper.remove();
    scope.project.clear();
    state.currentFileName = "";
    state.currentSvg = null;
  });

  it("shows the points of the size selected, and selecting it again lets it go with what's been changed", () => {
    open("Front", "10");
    expect([Engine.settings.activeTool, isCleaningUp()]).toEqual(["node", true]);
    expect(edited().bounds.width).toBeCloseTo(440, 0);
    expect(Engine.selectedPathForHandles).toBe(edited());
    // On top of the preview, which covers the pattern.
    expect(Engine.pathHandlesGroup!.layer.data.isCleanUpPreview).toBe(true);
    drag([80, 80], [60, 50]);
    expect(cornerAt(edited(), 60, 50)).toBe(true);

    expect(pickedSize()).toBe("Front 10");
    open("Front", "10");
    expect([Engine.settings.activeTool, isCleaningUp(), Engine.editedOutline(), Engine.selectedPathForHandles]).toEqual(["select", true, null, null]);
    expect(cleanUpRow(layerOf("Front"), actions).sizes!.isOpen).toBe(true);
    expect(drafts("Front", "line").filter((l) => cornerAt(l, 60, 50))).toHaveLength(1);
    expect(Engine.getHistoryList().map((h) => h.label)).toEqual(["Opened", "Started cleaning up", "Moved points"]);
  });

  it("selects a size with a tap on its line, and another with a tap on that", () => {
    tap(100, 300);
    expect([edited().bounds.width, pickedSize(), Engine.selectedPathForHandles === edited()]).toEqual([400, "Front 8", true]);
    tap(300, 520);
    expect([edited().bounds.width, pickedSize()]).toEqual([440, "Front 10"]);
    tap(1100, 300);
    expect([edited().bounds.width, pickedSize()]).toEqual([400, "Back 8"]);
    // Its own line, then nothing: it's let go, and the piece there is opened.
    tap(900, 500);
    expect(pickedSize()).toBe("Back 8");
    tap(300, 300);
    expect([Engine.editedOutline(), Engine.settings.activeTool, cleanUpRow(layerOf("Front"), actions).sizes!.isOpen]).toEqual([null, "select", true]);
    expect(Engine.getHistoryList().map((h) => h.label)).toEqual(["Opened", "Started cleaning up"]);
  });

  it("picks the nearer of two lines that are both in reach", () => {
    open("Front", "8");
    tap(300, 512);
    expect(pickedSize()).toBe("Front 10");
    tap(300, 507);
    expect(pickedSize()).toBe("Front 8");
  });

  it("has the Points tool's own options, without the pen or moving it to another piece", () => {
    open("Front", "10");
    const toolbar = renderEditToolbar({ refresh, refreshCanvas: () => {} } as unknown as EditActions);
    expect(toolbar.querySelector(".edit-lines-mode, .edit-piece-choice")).toBeNull();
    expect(toolbar.textContent).not.toContain("Done");
  });

  it("can't be picked while it's hidden, by its piece or its size", () => {
    Engine.setPatternLayersVisible(["b"], false);
    tap(300, 520);
    expect(pickedSize()).toBeUndefined();
    Engine.setLayerVisible(layerOf("Front"), false);
    tap(100, 300);
    expect(pickedSize()).toBeUndefined();
  });

  it("picks only the line that's open: not another size, an old line, or the line itself to delete it", () => {
    open("Front", "8");
    const before = scope.project.exportJSON();
    const others = () => [drafts("Front", "line").filter((l) => l !== edited()), linesIn("Front", (i) => i.data.layer !== CLEAN_UP_DRAFT_LAYER), drafts("Front", "found")].flat().map((l) => l.pathData);
    const was = others();
    // The other size's corner and side, and an end of an old line that's also the new one's corner.
    drag([80, 80], [40, 40]);
    drag([80, 300], [40, 300]);
    expect(places(edited())).toEqual(["100,100", "100,500", "500,100", "500,500"]);
    drag([100, 100], [130, 130]);
    expect(places(edited())).toContain("130,130");
    expect(others()).toEqual(was);
    undo();

    // A press away from it lets go of the point picked first: its points stay.
    tap(100, 100);
    tap(300, 300);
    expect([Engine.getSelectedSegmentsForHandles().length, Engine.selectedPathForHandles === edited(), canDeleteForTool()]).toEqual([0, true, false]);
    key("Delete");
    expect(drafts("Front", "line")).toHaveLength(2);
    expect(scope.project.exportJSON().length).toBe(before.length);
  });

  it.each([false, true])("keeps a point moved, added and deleted, and a line bent, when it's applied (saved and opened again first: %s)", async (again) => {
    open("Front", "8");
    drag([100, 100], [60, 60]);
    // Added on the bottom, and moved.
    tap(300, 500);
    tap(300, 500);
    drag([300, 500], [300, 560]);
    tap(500, 500);
    key("Delete");
    // The side bends out through a waypoint.
    drag([400, 330], [440, 340]);
    const now = edited();
    expect(places(now)).toEqual(expect.arrayContaining(["60,60", "300,560"]));
    expect(cornerAt(now, 500, 500)).toBe(false);
    expect(Engine.waypointLines(now).size).toBe(1);
    // From the corner of all the lines, as opening it again can move it.
    const cornerOf = () => linesIn("Front", (i) => i.data.layer !== CLEAN_UP_DRAFT_LAYER).map((i) => i.bounds).reduce((a, b) => a.unite(b)).topLeft;
    const shape = (path: paper.Path, from: paper.Point) => [path.length, ...path.segments.flatMap((s) => [s.point.x - from.x, s.point.y - from.y])].map((n) => Math.round(n * 10) / 10 || 0);
    const drawn = shape(now, cornerOf());
    const [other] = drafts("Front", "line").filter((l) => l !== now).map((l) => shape(l, cornerOf()));

    let corner = cornerOf();
    if (again) {
      await reopen();
      corner = cornerOf();
      expect(drafts("Front", "line").map((l) => shape(l, corner))).toContainEqual(drawn);
    }
    press("Apply");
    const lines = linesIn("Front", (i) => !Engine.isSetAside(i)).sort((a, b) => a.data.layer.localeCompare(b.data.layer));
    expect(lines.map((l) => [l.data.layer, l.closed, !!l.visible, l.locked])).toEqual([["a", true, true, false], ["b", true, true, false]]);
    expect(shape(lines[0], corner)).toEqual(drawn);
    expect(shape(lines[1], corner)).toEqual(other);
    expect(linesIn("Front", Engine.isOriginalLine)).toHaveLength(4);
    // Only what a line of the pattern has: its waypoint can still be moved.
    expect(Object.keys(lines[0].data).sort()).toEqual(["cleanedUp", "layer", lines[0].data.waypoints ? "waypoints" : "waypointRuns"]);
    expect(Object.keys(lines[1].data).sort()).toEqual(["cleanedUp", "layer"]);
    expect(Engine.waypointLines(lines[0]).size).toBe(1);
  });

  it("takes each change back with Undo and Redo", () => {
    open("Front", "8");
    drag([100, 100], [60, 60]);
    drag([500, 100], [530, 70]);
    undo();
    expect([Engine.settings.activeTool, places(edited()).includes("60,60"), places(edited()).includes("530,70")]).toEqual(["node", true, false]);
    // Drawn, and its points shown, as it is now.
    expect(Engine.selectedPathForHandles).toBe(edited());
    redo();
    expect(places(edited())).toContain("530,70");
    open("Front", "8");
    undo();
    expect([Engine.settings.activeTool, isCleaningUp()]).toEqual(["select", true]);
    undo();
    undo();
    expect([Engine.settings.cleanUp, isCleaningUp()]).toEqual([null, false]);
    redo();
    redo();
    expect([Engine.settings.activeTool, isCleaningUp(), Engine.editedOutline()]).toEqual(["select", true, null]);

  });

  it("Escape lets go of the points picked, then of the size, and leaves the rest", () => {
    open("Front", "8");
    tap(100, 100);
    expect(Engine.getSelectedSegmentsForHandles()).toHaveLength(1);
    key("Escape");
    expect([Engine.getSelectedSegmentsForHandles().length, Engine.editedOutline() !== null]).toEqual([0, true]);
    key("Escape");
    expect([Engine.editedOutline(), isCleaningUp()]).toEqual([null, true]);
    key("Escape");
    expect([isCleaningUp(), showsCleanUp()]).toEqual([true, true]);
  });

  it("shows the pattern as it was with another tool, and comes back with Select", () => {
    Engine.settings.activeTool = "measure";
    redraw();
    expect([isCleaningUp(), scope.project.layers.some((l) => l.data?.isCleanUpPreview)]).toEqual([true, false]);
    Engine.settings.activeTool = "select";
    redraw();
    expect(scope.project.layers.some((l) => l.data?.isCleanUpPreview)).toBe(true);
  });

  it("stays drawn in the same order when the pattern's saved, with the fade under the new lines", () => {
    const order = () => scope.project.layers.find((l) => l.data?.isCleanUpPreview)!.children.map((c) => c.id);
    redraw();
    const list = order();
    expect(list.length).toBeGreaterThan(3);
    Engine.exportSVG();
    expect(order()).toEqual(list);
  });

  describe("red parts", () => {
    const red = () => scope.project.layers.find((l) => l.data?.isCleanUpPreview)!.getItems({ match: (i: paper.Item) => i.className === "Path" && i.strokeColor?.toCSS(true) === "#ef4444" && i.strokeColor.alpha === 1 && (i as paper.Path).segments.length === 2 }).length;
    const labels = () => (scope.project.layers.find((l) => l.data?.isCleanUpPreview)!.getItems({ className: "PointText" }) as paper.PointText[]).map((i) => i.content);
    const dots = () => ["Front", "Back"].map((name) => cleanUpRow(layerOf(name), actions).dot.length);

    it("says what the one selected is, clears it once it's edited, in its size only, and Undo marks it again", () => {
      expect([red(), dots(), labels()]).toEqual([2, [0, 1], []]);
      open("Back", "8");
      expect([red(), labels()]).toEqual([1, ["Gap filled"]]);
      // Away from it: it's still red.
      drag([700, 500], [680, 520]);
      expect(red()).toBe(1);
      drag([1100, 100], [1110, 110]);
      expect([red(), labels(), sizeButton("Back", "8").children.length, sizeButton("Back", "10").children.length]).toEqual([0, [], 0, 1]);
      undo();
      expect([red(), labels()]).toEqual([1, ["Gap filled"]]);
      redo();
      key("Escape");
      key("Escape");
      // The other size's.
      expect([red(), dots()]).toEqual([1, [0, 1]]);
    });

    it("don't hold up Apply", () => {
      press("Apply");
      expect(toast.mock.calls.at(-1)![0]).toBe("Cleaned up 2 pieces.");
    });
  });

  describe("on a line with many points close together", () => {
    /** How far along the hem's wave each point is: the turns are uneven, as in a curve drawn on a computer. */
    const hem = Array.from({ length: 41 }, (_, i) => [1300 + 20 * i, 500 + 60 * Math.sin((i / 40) * Math.PI * 2) + (i % 2) * 0.6]);
    beforeEach(() => {
      press("Cancel");
      new scope.Layer({ name: "Sleeve" });
      line(`M${hem.map((p) => p.join(" ")).join("L")}`, "a");
      line(`M${hem[40].join(" ")}V900H1300V${hem[0][1]}`, "a");
      startCleaningUp(actions);
    });
    const sleeve = (what: string) => drafts("Sleeve", what)[0];
    const applied = () => linesIn("Sleeve", (i) => i.data.cleanedUp)[0];

    it("has fewer to edit, near where the line was", () => {
      const [now, found] = [sleeve("line"), sleeve("found")];
      expect(now.segments.length).toBeLessThan(found.segments.length / 2);
      for (let i = 0; i <= 100; i++) {
        const at = now.getPointAt((now.length * i) / 100);
        expect(found.getNearestPoint(at).getDistance(at)).toBeLessThan(1.05);
      }
    });

    it("goes in as it was found when it isn't edited", async () => {
      await reopen();
      const found = places(sleeve("found"));
      press("Apply");
      expect(places(applied())).toEqual(found);
    });

    it("goes in as edited when it is", () => {
      const count = sleeve("line").segments.length;
      open("Sleeve", "8");
      drag([1300, 900], [1280, 930]);
        press("Apply");
      expect(applied().segments).toHaveLength(count);
      expect(cornerAt(applied(), 1280, 930)).toBe(true);
    });
  });

  describe("with a dart drawn in dashes inside a piece", () => {
    /** A dart from the bottom of the front in size 8, its point at (300, 300), its legs short of it and of the outline. */
    const TIP = [300, 300];
    const darts = () => drafts("Front", "dart");
    const pathsOn = (size: string) => linesIn("Front", (i) => i.data.layer === size && i.visible);
    beforeEach(() => {
      press("Cancel");
      layerOf("Front").activate();
      for (const side of [-1, 1]) for (const [from, to] of [[496, 440], [430, 370], [360, 305]]) line(`M${300 + (side * 40 * (from - 300)) / 200} ${from}L${300 + (side * 40 * (to - 300)) / 200} ${to}`, "a");
      startCleaningUp(actions);
      redraw();
    });

    it("draws it again as one line, and shows its points with its size's", () => {
      expect(darts().map(places)).toEqual([["260,500", "300,300", "340,500"]]);
      open("Front", "8");
      redraw();
      expect(Engine.editedOutline()!.lines).toEqual([edited(), darts()[0]]);
      const shown = Engine.pathHandlesGroup!.children.filter((c) => c.data.handleType === "vertex").map((c) => c.data.path);
      expect(shown.filter((p) => p === darts()[0])).toHaveLength(3);
      expect(shown.filter((p) => p === edited())).toHaveLength(edited().segments.length);
    });

    it("moves its point with a drag, and Undo puts it back", () => {
      open("Front", "8");
      redraw();
      drag([TIP[0], TIP[1]], [310, 280]);
      expect(places(darts()[0])).toContain("310,280");
      expect(pickedSize()).toBe("Front 8");
      undo();
      expect(places(darts()[0])).toContain("300,300");
    });

    it("picks its size with a tap on it", () => {
      tap(280, 400);
      expect(pickedSize()).toBe("Front 8");
    });

    it("puts it in place of its dashes on Apply, and Undo brings them back", () => {
      const before = pathsOn("a").length;
      open("Front", "8");
      redraw();
      drag([TIP[0], TIP[1]], [310, 280]);
      press("Apply");
      expect(pathsOn("a").filter((p) => !p.closed).map(places)).toEqual([["260,500", "310,280", "340,500"]]);
      undo();
      expect(isCleaningUp()).toBe(true);
      expect(pathsOn("a")).toHaveLength(before);
    });

    it("is still there when the pattern's opened again", async () => {
      await reopen();
      expect(isCleaningUp()).toBe(true);
      // The whole pattern's moved as it's opened.
      expect(darts().map(({ segments, bounds }) => [segments.length, Math.round(bounds.width), Math.round(bounds.height)])).toEqual([[3, 80, 200]]);
      press("Apply");
      expect(pathsOn("a").filter((p) => !p.closed)).toHaveLength(1);
    });

    it("goes when it's cancelled, with its dashes as they were", () => {
      const before = pathsOn("a").length;
      press("Cancel");
      expect(darts()).toHaveLength(0);
      expect(pathsOn("a")).toHaveLength(before);
    });
  });
});
