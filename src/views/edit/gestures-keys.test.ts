import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { cancelJoiningPieces, isJoiningPieces, startJoiningPieces } from "./join-pieces";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";
import * as Magnifier from "@/lib/magnifier";
import { state } from "@/state";

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", bubbles: true, ...init });

describe("edit view gestures: more keys, the loupe, the cursor and finding lines", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let magnifier: HTMLDivElement;
  let layer: paper.Layer;
  let cleanup: () => void;
  const refreshUI = vi.fn();

  const send = (type: string, x: number, y: number, init?: PointerEventInit) => wrapper.dispatchEvent(pointer(type, x, y, init));
  const tap = (x: number, y: number) => {
    send("pointerdown", x, y);
    send("pointerup", x, y);
  };
  const press = (key: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(e);
    return e;
  };
  const line = (from: [number, number], to: [number, number], parent: paper.Item = layer) =>
    new scope.Path.Line({ from, to, strokeColor: "black", parent });
  const paths = () => layer.children.filter((c) => c.className === "Path" && !c.data?.isHelper);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    Engine.setActiveTracePath(null);
    Engine.setPiecePicked(false);
    Engine.setSelectedCopy(null);
    Engine.setSelectedFabric(null);
    Engine.setPickedPath(null);
    Engine.setActiveStampItem(null);
    Engine.clearPathHandles();
    Engine.settings.zoom = 1;
    Engine.settings.activeTool = "select";
    layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    Engine.settings.activeLayerName = "Piece 1";
    state.currentFileName = "test.svg";
    Engine.resetHistory("Opened");
    refreshUI.mockClear();
    // The loupe copies the canvas's pixels, which the test canvas hasn't.
    vi.spyOn(Magnifier, "drawMagnified").mockImplementation(() => {});
    wrapper = document.createElement("div");
    canvas = document.createElement("canvas");
    magnifier = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, {
      canvas,
      magnifier,
      magCanvas: document.createElement("canvas"),
      updateTransform: () => {},
      renderDrawings: () => {},
      refreshUI,
    });
  });

  afterEach(() => {
    cleanup();
    cancelJoiningPieces();
    wrapper.remove();
    AlterEngine.cancelAlteration();
    state.currentFileName = "";
    vi.restoreAllMocks();
    scope.project.clear();
  });

  describe("keys", () => {
    it("Delete takes away what's picked", () => {
      line([100, 100], [300, 100]).selected = true;
      press("Delete");
      expect(paths()).toHaveLength(0);
      expect(refreshUI).toHaveBeenCalled();
    });

    it("copies and pastes, and duplicates", () => {
      line([100, 100], [300, 100]).selected = true;
      press("c", { ctrlKey: true });
      press("v", { ctrlKey: true });
      expect(paths()).toHaveLength(2);
      press("d", { ctrlKey: true });
      expect(paths()).toHaveLength(3);
    });

    it("undoes and redoes", () => {
      Engine.pushHistory("Added a line");
      line([100, 100], [300, 100]);
      Engine.saveSettings();
      Engine.commitHistory();
      press("z", { ctrlKey: true });
      expect(Engine.canRedo()).toBe(true);
      press("z", { ctrlKey: true, shiftKey: true });
      expect(Engine.canRedo()).toBe(false);
    });

    it("undo cancels an alteration being set up before anything else", () => {
      new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: layer });
      AlterEngine.startAlteration("add_seam");
      press("z", { ctrlKey: true });
      expect(AlterEngine.alterState.mode).toBe("none");
    });

    it("Escape lets go of the points picked, then of the line", () => {
      Engine.settings.activeTool = "node";
      const path = line([100, 100], [300, 100]);
      Engine.setSelectedSegmentsForHandles([path.firstSegment]);
      Engine.updatePathHandles(path);
      press("Escape");
      expect(Engine.getSelectedSegmentsForHandles()).toHaveLength(0);
      expect(Engine.selectedPathForHandles).toBe(path);
      press("Escape");
      expect(Engine.selectedPathForHandles).toBeNull();
    });

    it("Escape stops joining pieces", () => {
      startJoiningPieces(layer);
      press("Escape");
      expect(isJoiningPieces()).toBe(false);
    });

    it("Escape lets go of the fabric picked, from the canvas or from the fabric's own fields", () => {
      const id = Engine.activeFabric().id;
      Engine.setSelectedFabric(id);
      press("Escape");
      expect(Engine.getSelectedFabric()).toBeNull();

      Engine.setSelectedFabric(id);
      const controls = document.createElement("div");
      controls.className = "edit-fabric-controls";
      const input = document.createElement("input");
      controls.appendChild(input);
      document.body.appendChild(controls);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      controls.remove();
      expect(Engine.getSelectedFabric()).toBeNull();
    });

    it("Escape lets go of the measurement being drawn", () => {
      Engine.settings.activeTool = "guideline";
      Engine.settings.guidelines = [];
      wrapper.dispatchEvent(new PointerEvent("pointerdown", { clientX: 100, clientY: 100, pointerId: 1, bubbles: true }));
      wrapper.dispatchEvent(new PointerEvent("pointermove", { clientX: 300, clientY: 100, pointerId: 1, bubbles: true }));
      press("Escape");
      wrapper.dispatchEvent(new PointerEvent("pointerup", { clientX: 300, clientY: 100, pointerId: 1, bubbles: true }));
      expect(Engine.settings.guidelines).toHaveLength(0);
    });

    it("arrow keys move the points picked on a line", () => {
      Engine.settings.activeTool = "node";
      const path = line([100, 100], [300, 100]);
      Engine.setSelectedSegmentsForHandles([path.firstSegment]);
      Engine.updatePathHandles(path);
      const e = press("ArrowDown", { shiftKey: true });
      expect(e.defaultPrevented).toBe(true);
      expect(path.firstSegment.point.y).toBeCloseTo(110);
      expect(path.lastSegment.point.y).toBeCloseTo(100);
    });
  });

  describe("loupe and cursor", () => {
    it("the loupe shows while a point's being placed, follows a pan, and goes when it's dropped", () => {
      Engine.settings.activeTool = "trace";
      send("pointerdown", 200, 200);
      expect(magnifier.style.display).toBe("block");
      const draws = vi.mocked(Magnifier.drawMagnified).mock.calls.length;
      wrapper.dispatchEvent(new WheelEvent("wheel", { deltaY: 10, cancelable: true }));
      expect(vi.mocked(Magnifier.drawMagnified).mock.calls.length).toBeGreaterThan(draws);
      send("pointercancel", 200, 200);
      expect(magnifier.style.display).toBe("none");
    });

    it("over the selection box's Turn button the cursor turns, and it's let go off it", () => {
      line([100, 200], [300, 200]).selected = true;
      Engine.setPickedPath(paths()[0] as paper.Path);
      Engine.updateLayoutSelectionBoxes();
      const turn = Engine.layoutSelectionGroup!.getItems({ match: (i: paper.Item) => !!i.data?.isRotateHandle })[0].bounds.center;
      send("pointermove", turn.x, turn.y);
      expect(wrapper.dataset.cursor).toBe("rotate");
      send("pointermove", 700, 500);
      expect(wrapper.dataset.cursor).toBeUndefined();
    });

    it("Space shows the grab cursor until it's let go", () => {
      press(" ", { code: "Space" });
      expect([wrapper.style.cursor, canvas.style.cursor]).toEqual(["grab", "grab"]);
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
      expect([wrapper.style.cursor, canvas.style.cursor]).toEqual(["", ""]);
    });
  });

  describe("finding what's under the pointer", () => {
    it("a line in a turned and scaled group can be bent", () => {
      Engine.settings.activeTool = "trace";
      const group = new scope.Group({ parent: layer, applyMatrix: false });
      const path = line([100, 200], [300, 200], group);
      group.scale(2, new scope.Point(200, 200));
      group.rotate(90, new scope.Point(200, 200));
      // The line now runs from (200, 0) to (200, 400).
      send("pointerdown", 200, 150);
      send("pointermove", 220, 150);
      send("pointermove", 240, 150);
      send("pointerup", 240, 150);
      const middle = path.localToGlobal(path.getPointAt(path.length / 2));
      expect(middle.x).toBeGreaterThan(205);
    });

    it("of two stamps that aren't picked, the nearer is the one pressed", () => {
      Engine.settings.activeTool = "stamp";
      const stamp = (x: number) => {
        const g = new scope.Group({ parent: layer });
        g.data = { isStamp: true, icon: "star", size: 96, rotation: 0 };
        Engine.drawStampMarks(g, "star", new scope.Point(x, 200), 96);
        return g;
      };
      const left = stamp(200);
      const right = stamp(240);
      tap(205, 200);
      expect(Engine.getSelectedStampItem()).toBe(left);
      expect(right.selected).toBe(false);
    });
  });
});
