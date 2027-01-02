import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { finishTextEditing } from "./text-editor";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";
import { state } from "@/state";

const pointer = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", bubbles: true, ...init });

describe("edit view gestures: tools, cancelling, keys and the wheel", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let layer: paper.Layer;
  let cleanup: () => void;
  const onShortcut = vi.fn(() => true);
  const onSave = vi.fn();

  const send = (type: string, x: number, y: number, init?: PointerEventInit) => wrapper.dispatchEvent(pointer(type, x, y, init));
  const tap = (x: number, y: number, init?: PointerEventInit) => {
    send("pointerdown", x, y, init);
    send("pointerup", x, y, init);
  };
  const drag = (from: [number, number], to: [number, number], init?: PointerEventInit, end = "pointerup") => {
    send("pointerdown", ...from, init);
    send("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, init);
    send("pointermove", ...to, init);
    send(end, ...to, init);
  };
  const press = (key: string, init: KeyboardEventInit = {}) =>
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  const rectangles = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isRectangle && !i.data?.isHelper });
  const stamps = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isStamp && !i.data?.isHelper });
  const outline = () => new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: layer });
  /** The middle of one of the selection box's buttons. */
  const handle = (key: string) =>
    Engine.layoutSelectionGroup!.getItems({ match: (i: paper.Item) => !!i.data?.[key] })[0].bounds.center;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    // The last test's selection box would still be there, its buttons catching presses.
    Engine.clearLayoutSelectionBoxes();
    Engine.setActiveTracePath(null);
    Engine.setPiecePicked(false);
    Engine.setSelectedCopy(null);
    Engine.setSelectedFabric(null);
    Engine.setPickedPath(null);
    Engine.setActiveStampItem(null);
    Engine.setActiveRectangleItem(null);
    Engine.settings.zoom = 1;
    layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    Engine.settings.activeLayerName = "Piece 1";
    Engine.resetHistory();
    onShortcut.mockClear();
    onSave.mockClear();
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {}, onShortcut, onSave });
  });

  afterEach(() => {
    finishTextEditing();
    cleanup();
    state.currentFileName = "";
    wrapper.remove();
    AlterEngine.cancelAlteration();
    scope.project.clear();
  });

  describe("moving round the canvas", () => {
    it("the wheel scrolls", () => {
      wrapper.dispatchEvent(new WheelEvent("wheel", { deltaX: 10, deltaY: 30, cancelable: true }));
      expect([Engine.settings.panX, Engine.settings.panY]).toEqual([-10, -30]);
    });

    it("the wheel with Ctrl zooms about the pointer, between 0.1 and 10", () => {
      const zoom = (deltaY: number) =>
        wrapper.dispatchEvent(new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: 100, clientY: 50, cancelable: true }));
      zoom(-10);
      const z = Math.pow(1.01, 10);
      expect(Engine.settings.zoom).toBeCloseTo(z);
      expect(Engine.settings.panX).toBeCloseTo(100 - 100 * z);
      expect(Engine.settings.panY).toBeCloseTo(50 - 50 * z);
      zoom(-10000);
      expect(Engine.settings.zoom).toBe(10);
      zoom(10000);
      expect(Engine.settings.zoom).toBe(0.1);
    });

    it("a middle-button drag pans, whatever the tool", () => {
      Engine.settings.activeTool = "rectangle";
      drag([100, 100], [130, 150], { button: 1 });
      expect([Engine.settings.panX, Engine.settings.panY]).toEqual([30, 50]);
      expect(rectangles()).toHaveLength(0);
    });

    it("a drag with Space held pans, whatever the tool", () => {
      Engine.settings.activeTool = "rectangle";
      press(" ", { code: "Space" });
      drag([100, 100], [130, 150]);
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space" }));
      expect([Engine.settings.panX, Engine.settings.panY]).toEqual([30, 50]);
      expect(rectangles()).toHaveLength(0);
    });
  });

  describe("rectangle", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "rectangle";
    });

    it("a drag draws one, any way round, and its size shows", () => {
      drag([292, 196], [100, 100]);
      expect(rectangles()).toHaveLength(1);
      const b = rectangles()[0].bounds;
      expect([b.left, b.top, b.width, b.height]).toEqual([100, 100, 192, 96]);
      expect([Engine.settings.rectangleWidth, Engine.settings.rectangleHeight]).toEqual(["2.00", "1.00"]);
    });

    it("a tap makes one the size showing, centred there", () => {
      Engine.settings.rectangleWidth = "2.00";
      Engine.settings.rectangleHeight = "1.00";
      tap(300, 300);
      const b = rectangles()[0].bounds;
      expect([b.center.x, b.center.y, b.width, b.height]).toEqual([300, 300, 192, 96]);
    });

    it("a drag on the picked one moves it", () => {
      drag([100, 100], [300, 200]);
      drag([100, 150], [140, 170]);
      expect(rectangles()).toHaveLength(1);
      expect(rectangles()[0].bounds.left).toBeCloseTo(140);
      expect(rectangles()[0].bounds.top).toBeCloseTo(120);
    });

    it("cancelled, a drag draws nothing", () => {
      drag([100, 100], [300, 200], undefined, "pointercancel");
      expect(rectangles()).toHaveLength(0);
      expect(scope.project.activeLayer.children).toHaveLength(0);
    });

    it("Escape lets go of the one being drawn", () => {
      send("pointerdown", 100, 100);
      send("pointermove", 300, 200);
      press("Escape");
      send("pointerup", 300, 200);
      expect(rectangles()).toHaveLength(0);
    });
  });

  describe("stamp", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "stamp";
      // Big enough that its middle is clear of the selection box's buttons.
      Engine.settings.stampSize = 96;
    });

    it("a press places one, which follows the pointer until let go", () => {
      drag([200, 200], [240, 230]);
      expect(stamps()).toHaveLength(1);
      expect(stamps()[0].position.x).toBeCloseTo(240, 0);
      expect(stamps()[0].position.y).toBeCloseTo(230, 0);
    });

    it("a drag on the picked one moves it and places no other", () => {
      tap(200, 200);
      drag([200, 200], [260, 200]);
      expect(stamps()).toHaveLength(1);
      expect(stamps()[0].position.x).toBeCloseTo(260, 0);
    });

    it("dropping a symbol on the pattern places it there", () => {
      const drop = new Event("drop", { cancelable: true }) as DragEvent;
      Object.assign(drop, { clientX: 150, clientY: 160, dataTransfer: { getData: () => "star" } });
      wrapper.dispatchEvent(drop);
      expect(stamps()).toHaveLength(1);
      expect(stamps()[0].data.icon).toBe("star");
      expect(stamps()[0].position.x).toBeCloseTo(150, 0);
    });

    it("the Turn button turns it, and the next one goes the same way round", () => {
      tap(200, 200);
      const from = handle("isRotateHandle");
      const centre = stamps()[0].bounds.center;
      const to = from.rotate(90, centre);
      send("pointerdown", from.x, from.y);
      send("pointermove", to.x, to.y);
      send("pointerup", to.x, to.y);
      expect(Engine.settings.stampRotation).toBeCloseTo(90, 0);
    });

    it("cancelled, resizing still sets the size for the next one", () => {
      tap(200, 200);
      const size = Engine.settings.stampSize;
      const from = handle("isScaleHandle");
      const to = from.add(from.subtract(stamps()[0].bounds.center));
      drag([from.x, from.y], [to.x, to.y], undefined, "pointercancel");
      expect(Engine.settings.stampSize).toBeGreaterThan(size * 1.4);
    });
  });

  describe("text", () => {
    it("a tap off any text adds an empty one there, to write in", () => {
      Engine.settings.activeTool = "text";
      tap(200, 200);
      const texts = layer.children.filter((i) => i.className === "PointText") as paper.PointText[];
      expect(texts).toHaveLength(1);
      expect([texts[0].point.x, texts[0].point.y]).toEqual([200, 200]);
      expect(wrapper.querySelector(".edit-text-on-pattern")).not.toBeNull();
    });
  });

  describe("seam allowance", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "seam_allowance";
    });
    const allowances = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isSeamAllowance });

    it("a tap on a line adds seam allowance all round, and another picks that side", () => {
      const path = outline();
      tap(100, 200);
      expect(allowances()).toHaveLength(1);
      tap(100, 200);
      expect(allowances()).toHaveLength(1);
      expect(path.curves.filter((c) => c.selected).length).toBeGreaterThan(0);
    });

    it("a tap far from any line does nothing", () => {
      outline();
      tap(700, 550);
      expect(allowances()).toHaveLength(0);
    });
  });

  describe("select", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "select";
    });

    it("cancelled, a drag of the picked piece leaves it where it got to, as one step", () => {
      state.currentFileName = "test.svg";
      const path = outline();
      Engine.resetHistory();
      tap(200, 250);
      drag([200, 250], [230, 250], undefined, "pointercancel");
      expect(path.bounds.left).toBeCloseTo(130);
      // Nothing's still being dragged.
      send("pointermove", 300, 250);
      expect(path.bounds.left).toBeCloseTo(130);
      Engine.undo();
      // Undo rebuilds the pattern, so the piece is looked up again.
      expect(scope.project.layers.find((l) => l.name === "Piece 1")!.children[0].bounds.left).toBeCloseTo(100);
    });

    it("a mouse leaving the canvas ends the drag", () => {
      const path = outline();
      tap(200, 250);
      drag([200, 250], [230, 250], undefined, "pointerleave");
      send("pointermove", 300, 250);
      expect(path.bounds.left).toBeCloseTo(130);
    });

    it("let go outside the canvas, the drag ends", () => {
      const path = outline();
      tap(200, 250);
      send("pointerdown", 200, 250);
      send("pointermove", 230, 250);
      window.dispatchEvent(pointer("pointerup", 900, 250));
      send("pointermove", 300, 250);
      expect(path.bounds.left).toBeCloseTo(130);
    });

    it("cancelled, a box selection picks nothing and leaves no box", () => {
      outline();
      Engine.settings.selectTool = "rect";
      const before = layer.children.length;
      drag([50, 50], [400, 500], undefined, "pointercancel");
      expect(scope.project.selectedItems).toHaveLength(0);
      expect(layer.children).toHaveLength(before);
    });
  });

  describe("alter", () => {
    it("slash and spread: an end of the slash can be dragged", () => {
      outline();
      AlterEngine.startAlteration("slash_spread");
      if (!AlterEngine.alterState.slashStart) AlterEngine.performSlash(new scope.Point(50, 250), new scope.Point(350, 250));
      const start = AlterEngine.alterState.slashStart!.clone();
      drag([start.x, start.y], [start.x, start.y + 40]);
      expect(AlterEngine.alterState.slashStart!.y).toBeCloseTo(start.y + 40);
    });

    it("adding a seam: a tap on the line adds a point, and a drag moves one", () => {
      outline();
      AlterEngine.startAlteration("add_seam");
      const points = () => AlterEngine.alterState.seamPoints;
      const middle = points()[0].point.add(points()[1].point).divide(2);
      tap(middle.x, middle.y);
      expect(points()).toHaveLength(3);
      const moved = points()[1].point.clone();
      drag([moved.x, moved.y], [moved.x, moved.y + 30]);
      expect(points()[1].point.y).toBeCloseTo(moved.y + 30);
    });

    it("Escape cancels the alteration", () => {
      outline();
      AlterEngine.startAlteration("add_seam");
      press("Escape");
      expect(AlterEngine.alterState.mode).toBe("none");
    });
  });

  describe("keys", () => {
    it("Ctrl+S saves", () => {
      press("s", { ctrlKey: true });
      expect(onSave).toHaveBeenCalledOnce();
    });

    it("a tool's key goes to the view", () => {
      press("n");
      expect(onShortcut).toHaveBeenCalledWith("editNotch");
    });

    it("typing in a field does nothing", () => {
      const input = document.createElement("input");
      document.body.appendChild(input);
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
      input.remove();
      expect(onShortcut).not.toHaveBeenCalled();
    });

    it("cleaning up stops listening", () => {
      cleanup();
      press("n");
      wrapper.dispatchEvent(new WheelEvent("wheel", { deltaY: 30, cancelable: true }));
      expect(onShortcut).not.toHaveBeenCalled();
      expect(Engine.settings.panY).toBe(0);
      cleanup = () => {};
    });
  });

  it("keeps hearing from the pointer while an alteration's mark is dragged, but not while panning", () => {
    outline();
    AlterEngine.startAlteration("bicep_adjustment");
    const capture = vi.fn();
    wrapper.setPointerCapture = capture;
    const cap = AlterEngine.openDefinition()!.handles!()[0].point;
    drag([cap.x, cap.y], [cap.x + 30, cap.y + 30], { pointerType: "touch" });
    expect(capture).toHaveBeenCalledTimes(1);
    drag([790, 590], [760, 560], { pointerType: "touch" });
    expect(capture).toHaveBeenCalledTimes(1);
    AlterEngine.cancelAlteration();
  });
});
