import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paper from "paper";
import { CLEAN_UP_DRAFT_LAYER } from "@/lib/pattern-layers";
import { state } from "@/state";
import { cleanUpPointsControls, isCleaningUp, leaveCleaningUp, pauseCleaningUp, renderCleanUpPreview, renderCleanUpTab, startCleaningUp } from "./clean-up-panel";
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

  const host = (elements: HTMLElement[]): HTMLElement => {
    const div = document.createElement("div");
    div.append(...elements);
    return div;
  };
  const tab = () => {
    const { actions: bar, body } = renderCleanUpTab(actions);
    return host([...bar, ...body]);
  };
  const button = (text: string, within = tab()) => [...within.querySelectorAll("button")].find((b) => b.textContent!.trim() === text);
  const press = (text: string, within = tab()) => button(text, within)!.click();
  const row = (name: string) => [...tab().querySelectorAll<HTMLElement>(".edit-clean-up-row")].find((r) => r.querySelector(".edit-clean-up-piece > span")!.textContent === name)!;
  const pick = (name: string) => row(name).querySelector<HTMLButtonElement>(".edit-clean-up-piece")!.click();
  const open = (name: string, size: string) => {
    pick(name);
    press(size, row(name));
  };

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

  it("opens the Points tool on the size chosen, and Done goes back to the list with what's been changed", () => {
    open("Front", "10");
    expect([Engine.settings.activeTool, isCleaningUp()]).toEqual(["node", true]);
    expect(edited().bounds.width).toBeCloseTo(440, 0);
    expect(Engine.selectedPathForHandles).toBe(edited());
    // On top of the preview, which covers the pattern.
    expect(Engine.pathHandlesGroup!.layer.data.isCleanUpPreview).toBe(true);
    drag([80, 80], [60, 50]);
    expect(cornerAt(edited(), 60, 50)).toBe(true);

    press("Done");
    expect([Engine.settings.activeTool, isCleaningUp(), Engine.editedOutline(), Engine.selectedPathForHandles]).toEqual(["select", true, null, null]);
    expect(row("Front").className).toContain("active");
    expect(drafts("Front", "line").filter((l) => cornerAt(l, 60, 50))).toHaveLength(1);
    expect(Engine.getHistoryList().map((h) => h.label)).toEqual(["Opened", "Started cleaning up", "Moved points"]);
  });

  it("switches between sizes from the tab and the toolbar, without the pen, notches or moving it to another piece", () => {
    open("Front", "8");
    const first = edited();
    press("10");
    expect(edited()).not.toBe(first);
    const toolbar = renderEditToolbar({ refresh, refreshCanvas: () => {} } as unknown as EditActions);
    expect(toolbar.querySelector(".edit-clean-up-done")).not.toBeNull();
    expect(toolbar.querySelector(".edit-lines-mode, .edit-piece-choice")).toBeNull();
    expect(host(cleanUpPointsControls()).textContent).toContain("10");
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

    // Nothing picked after a press away from it, but its points stay.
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
    press("Done");

    let corner = cornerOf();
    if (again) {
      await reopen();
      corner = cornerOf();
      expect(drafts("Front", "line").map((l) => shape(l, corner))).toContainEqual(drawn);
      startCleaningUp(actions);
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

  it("keeps the points moved when a line's left out elsewhere, and Undo and Redo take each change back", () => {
    open("Front", "8");
    drag([100, 100], [60, 60]);
    drag([500, 100], [530, 70]);
    undo();
    expect([Engine.settings.activeTool, places(edited()).includes("60,60"), places(edited()).includes("530,70")]).toEqual(["node", true, false]);
    // Drawn, and its points shown, as it is now.
    expect(Engine.selectedPathForHandles).toBe(edited());
    redo();
    expect(places(edited())).toContain("530,70");
    press("Done");
    undo();
    expect([Engine.settings.activeTool, isCleaningUp()]).toEqual(["select", true]);
    undo();
    undo();
    expect([Engine.settings.cleanUp, isCleaningUp()]).toEqual([null, false]);
    redo();
    redo();
    expect([Engine.settings.activeTool, isCleaningUp(), Engine.editedOutline()]).toEqual(["select", true, null]);

    const [old] = linesIn("Back", (i) => i.data.layer === "a");
    Engine.findCleanUp((plan) => Engine.draftCleanUp(plan!), { lines: [String(old.id)], putBack: false });
    expect(drafts("Front", "line").some((l) => cornerAt(l, 60, 60))).toBe(true);
  });

  it("goes back to the list when Undo takes away the outline that's open", () => {
    const [old] = linesIn("Front", (i) => i.data.layer === "a");
    const lines = [String(old.id)];
    const fix = (putBack: boolean) => {
      Engine.pushHistory("Left a line out");
      Engine.findCleanUp((plan) => Engine.draftCleanUp(plan!), { lines, putBack });
      Engine.saveSettings();
      Engine.commitHistory();
    };
    fix(false);
    fix(true);
    redraw();
    open("Front", "8");
    undo();
    expect([Engine.settings.activeTool, isCleaningUp(), Engine.editedOutline()]).toEqual(["select", true, null]);
  });

  it("Escape lets go of the points picked, then goes back to the list, then puts it aside", () => {
    open("Front", "8");
    tap(100, 100);
    expect(Engine.getSelectedSegmentsForHandles()).toHaveLength(1);
    key("Escape");
    expect([Engine.getSelectedSegmentsForHandles().length, Engine.editedOutline() !== null]).toEqual([0, true]);
    key("Escape");
    expect([Engine.editedOutline(), isCleaningUp()]).toEqual([null, true]);
    key("Escape");
    expect(isCleaningUp()).toBe(false);
  });

  it("is put aside with its changes when another tool's picked while the points are open", () => {
    open("Front", "8");
    drag([100, 100], [60, 60]);
    expect(pauseCleaningUp()).toBe(true);
    expect([Engine.settings.activeTool, Engine.selectedPathForHandles, isCleaningUp()]).toEqual(["select", null, false]);
    startCleaningUp(actions);
    expect(drafts("Front", "line").some((l) => cornerAt(l, 60, 60))).toBe(true);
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
    const says = () => tab().textContent!;

    it("clears the one that's edited, in its size only, and Undo marks it again", () => {
      expect(says()).toContain("1 red part hasn't been checked.");
      expect([red(), row("Back").textContent!.includes("1 red part to check")]).toEqual([2, true]);
      open("Back", "8");
      expect(red()).toBe(1);
      // Away from it: it's still red.
      drag([700, 500], [680, 520]);
      expect(red()).toBe(1);
      drag([1100, 100], [1110, 110]);
      expect(red()).toBe(0);
      undo();
      expect(red()).toBe(1);
      redo();
      press("Done");
      // The other size's.
      expect(red()).toBe(1);
      expect(says()).toContain("1 red part hasn't been checked.");
    });

    it("clears all of a piece's with Looks right, which is saved, and Undo marks them again", async () => {
      expect(button("Looks right")).toBeUndefined();
      pick("Front");
      expect(button("Looks right")).toBeUndefined();
      pick("Back");
      press("Looks right");
      expect([red(), says().includes("red part"), row("Back").textContent!.includes("Filled a gap")]).toEqual([0, false, false]);
      undo();
      expect([red(), says().includes("1 red part")]).toEqual([2, true]);
      redo();
      expect(red()).toBe(0);
      await reopen();
      startCleaningUp(actions);
      expect(says()).not.toContain("red part");
      press("Apply");
      expect(toast.mock.calls.at(-1)![0]).toBe("Cleaned up 2 pieces.");
    });

    it("says how many haven't been checked on Apply, of the pieces and sizes ticked", () => {
      press("Apply");
      expect(toast.mock.calls.at(-1)![0]).toBe("Cleaned up 2 pieces. 1 red part hasn't been checked.");
      undo();
      expect(isCleaningUp()).toBe(true);
      row("Back").querySelector<HTMLInputElement>(".edit-clean-up-tick input")!.click();
      expect(says()).not.toContain("hasn't been checked");
      press("Apply");
      expect(toast.mock.calls.at(-1)![0]).toBe("Cleaned up 1 piece.");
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
      startCleaningUp(actions);
      press("Apply");
      expect(places(applied())).toEqual(found);
    });

    it("goes in as edited when it is", () => {
      const count = sleeve("line").segments.length;
      pick("Sleeve");
      press("Edit points", row("Sleeve"));
      drag([1300, 900], [1280, 930]);
      press("Done");
      press("Apply");
      expect(applied().segments).toHaveLength(count);
      expect(cornerAt(applied(), 1280, 930)).toBe(true);
    });
  });
});
