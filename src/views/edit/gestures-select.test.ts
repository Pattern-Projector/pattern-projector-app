import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { finishTextEditing } from "./text-editor";
import * as FindPieces from "./find-pieces";
import * as Engine from "./engine";
import { state } from "@/state";

describe("edit view gestures: panning, picking and moving", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let layer: paper.Layer;
  let cleanup: () => void;

  const send = (type: string, x: number, y: number, id = 1, pointerType = "mouse") =>
    wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, pointerType, bubbles: true }));
  const touch = (type: string, id: number, x: number, y: number) => send(type, x, y, id, "touch");
  const tap = (x: number, y: number) => {
    send("pointerdown", x, y);
    send("pointerup", x, y);
  };
  const drag = (from: [number, number], to: [number, number], end = "pointerup") => {
    send("pointerdown", ...from);
    send("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    send("pointermove", ...to);
    send(end, ...to);
  };
  const pan = () => [Engine.settings.panX, Engine.settings.panY];
  const line = (y = 200) => new scope.Path.Line({ from: [100, y], to: [300, y], strokeColor: "black", parent: layer });
  /** Picked already: a tap just before a drag would make the press a double-click. */
  const picked = (l: paper.Path) => {
    l.selected = true;
    Engine.setPickedPath(l);
    return l;
  };
  const text = () => new scope.PointText({ point: [200, 400], content: "Front", fontSize: 40, fillColor: "black", parent: layer });
  const piece = () => scope.project.layers.find((l) => l.name === "Piece 1")!;
  const editor = () => wrapper.querySelector(".edit-text-on-pattern");
  const handle = (key: string) => Engine.layoutSelectionGroup!.getItems({ match: (i: paper.Item) => !!i.data?.[key] })[0].bounds.center;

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
    Engine.setActiveRectangleItem(null);
    Engine.setActiveGrainlineItem(null);
    Engine.setSelectMore(false);
    // The last test's box outlasts its pattern, and its buttons would catch presses.
    Engine.clearLayoutSelectionBoxes();
    Engine.settings.zoom = 1;
    Engine.settings.activeTool = "select";
    layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    Engine.settings.activeLayerName = "Piece 1";
    state.currentFileName = "test.svg";
    Engine.resetHistory();
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {} });
  });

  afterEach(() => {
    finishTextEditing();
    cleanup();
    wrapper.remove();
    state.currentFileName = "";
    vi.restoreAllMocks();
    scope.project.clear();
  });

  describe("two fingers, then one", () => {
    it("after a pinch, the finger left carries on panning", () => {
      touch("pointerdown", 1, 500, 500);
      touch("pointerdown", 2, 600, 500);
      touch("pointerup", 2, 600, 500);
      const before = pan();
      touch("pointermove", 1, 530, 540);
      expect(pan()).toEqual([before[0] + 30, before[1] + 40]);
      touch("pointerup", 1, 530, 540);
      touch("pointermove", 1, 600, 600);
      expect(pan()).toEqual([before[0] + 30, before[1] + 40]);
    });

    it("after a twist, the finger left moves nothing", () => {
      new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black", parent: layer });
      tap(200, 200);
      expect(Engine.isPiecePicked()).toBe(true);
      touch("pointerdown", 1, 150, 200);
      touch("pointerdown", 2, 250, 200);
      touch("pointerup", 2, 250, 200);
      touch("pointermove", 1, 180, 240);
      expect(pan()).toEqual([0, 0]);
      expect(piece().bounds.left).toBeCloseTo(100);
    });

    it("after a third finger, nothing zooms or pans until they've all lifted", () => {
      touch("pointerdown", 1, 500, 500);
      touch("pointerdown", 2, 600, 500);
      touch("pointerdown", 3, 700, 500);
      touch("pointerup", 3, 700, 500);
      touch("pointerup", 2, 600, 500);
      const before = pan();
      touch("pointermove", 1, 530, 540);
      expect(pan()).toEqual(before);
    });

    it("a second finger while a line's moved keeps the move, as a step", () => {
      const l = picked(line());
      Engine.resetHistory();
      touch("pointerdown", 1, 200, 200);
      touch("pointermove", 1, 200, 230);
      touch("pointerdown", 2, 400, 230);
      touch("pointerup", 1, 200, 230);
      touch("pointerup", 2, 400, 230);
      expect(l.position.y).toBeCloseTo(230);
    });

    it("a second finger on the picked piece doesn't deselect it", () => {
      new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black", parent: layer });
      tap(200, 200);
      // Away from the tap, so it isn't a double-click.
      touch("pointerdown", 1, 150, 150);
      touch("pointerdown", 2, 600, 500);
      // Moved, so it isn't a two-finger tap (which undoes).
      touch("pointermove", 2, 640, 500);
      touch("pointerup", 1, 150, 150);
      touch("pointerup", 2, 600, 500);
      expect(Engine.isPiecePicked()).toBe(true);
    });

    it("a second finger takes away a box being drawn round things", () => {
      line();
      Engine.settings.selectTool = "rect";
      const before = layer.children.length;
      touch("pointerdown", 1, 50, 50);
      touch("pointermove", 1, 400, 400);
      touch("pointerdown", 2, 600, 500);
      touch("pointerup", 1, 400, 400);
      touch("pointerup", 2, 600, 500);
      expect(layer.children).toHaveLength(before);
      expect(scope.project.selectedItems).toHaveLength(0);
    });
  });

  it("switching tools while drawing a box takes it away, picking nothing", () => {
    line();
    Engine.settings.selectTool = "rect";
    const before = layer.children.length;
    send("pointerdown", 50, 50);
    send("pointermove", 400, 400);
    Engine.settings.activeTool = "trace";
    send("pointerup", 400, 400);
    expect(layer.children).toHaveLength(before);
    expect(scope.project.selectedItems).toHaveLength(0);
  });

  describe.each(["rect", "lasso"] as const)("Shift-click with the %s", (tool) => {
    const shiftTap = (x: number, y: number) => {
      for (const type of ["pointerdown", "pointerup"]) wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", shiftKey: true, bubbles: true }));
    };

    it("lets go of the line there, then picks it again, leaving the others", () => {
      const [a, b] = [line(200), line(208)];
      a.selected = b.selected = true;
      Engine.settings.selectTool = tool;
      shiftTap(150, 209);
      expect([a.selected, b.selected]).toEqual([true, false]);
      shiftTap(250, 209);
      expect([a.selected, b.selected]).toEqual([true, true]);
    });

    it("leaves what's picked alone when nothing's there, even on a filled page", () => {
      const page = new scope.Path.Rectangle({ point: [0, 0], size: [700, 500], fillColor: "white", parent: layer });
      const l = line();
      l.selected = true;
      Engine.settings.selectTool = tool;
      shiftTap(400, 400);
      expect([l.selected, page.selected]).toEqual([true, false]);
    });
  });

  describe("a box dragged to the edge", () => {
    let frames: FrameRequestCallback[];
    const frame = () => frames.splice(0).forEach((f) => f(performance.now() + 50));

    beforeEach(() => {
      frames = [];
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
      vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => { frames = []; });
      vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
      Engine.settings.selectTool = "rect";
    });

    it("pans while it's held there, and stops when it's let go", () => {
      send("pointerdown", 400, 300);
      send("pointermove", 795, 300);
      frame();
      frame();
      const [x, y] = pan();
      expect(x).toBeLessThan(0);
      expect(y).toBe(0);
      send("pointerup", 795, 300);
      frame();
      expect(pan()).toEqual([x, y]);
    });

    it("doesn't pan away from the edge, nor for a box started beside it", () => {
      send("pointerdown", 790, 300);
      send("pointermove", 770, 340);
      frame();
      send("pointermove", 500, 340);
      frame();
      expect(pan()).toEqual([0, 0]);
      send("pointerup", 500, 340);
    });
  });

  describe("select all of a style", () => {
    const dashed = (y: number, dashArray: number[], color = "#221f21") => {
      const l = line(y);
      l.set({ strokeColor: color, dashArray, strokeScaling: false });
      return l;
    };
    beforeEach(() => {
      Engine.settings.selectTool = "style";
    });

    it("tells dashes apart, but not the same ones stretched to fit", () => {
      const [size8, size8Too, size10, solid] = [dashed(100, [15, 5]), dashed(200, [15.6, 5.2]), dashed(300, [4, 3]), line(400)];
      tap(200, 100);
      expect([size8, size8Too, size10, solid].map((l) => l.selected)).toEqual([true, true, false, false]);
    });

    it("picks the nearest line's, not the one drawn on top", () => {
      const [under, over] = [dashed(200, [15, 5]), dashed(207, [4, 3])];
      tap(200, 201);
      expect([under.selected, over.selected]).toEqual([true, false]);
    });

    it("tells filled shapes from lines of the same colour", () => {
      const l = line(100);
      const fill = new scope.Path.Rectangle({ point: [400, 400], size: [20, 20], fillColor: "black", parent: layer });
      tap(200, 100);
      expect([l.selected, fill.selected]).toEqual([true, false]);
    });
  });

  describe("a drag pans and a tap picks", () => {
    it.each([
      ["select", () => line()],
      ["rectangle", () => {
        const r = new scope.Path.Rectangle({ point: [200, 200], size: [200, 100], strokeColor: "black", parent: layer });
        r.data = { isRectangle: true };
        return r;
      }],
    ] as const)("%s", (tool, make) => {
      const item = make();
      Engine.settings.activeTool = tool;
      const at: [number, number] = [item.bounds.left + 1, item.bounds.center.y];
      const where = item.position.clone();
      drag(at, [at[0] + 40, at[1] + 30]);
      expect(pan()).toEqual([40, 30]);
      expect(item.selected).toBe(false);
      expect(item.position.equals(where)).toBe(true);
      tap(...at);
      expect(item.selected).toBe(true);
    });

    it("switching tools part way through a pan doesn't stop it", () => {
      send("pointerdown", 500, 500);
      send("pointermove", 520, 500);
      Engine.settings.activeTool = "notch";
      send("pointermove", 560, 500);
      expect(pan()).toEqual([60, 0]);
    });

    it("finding pieces: a tap picks on the canvas, and a drag pans", () => {
      vi.spyOn(FindPieces, "isFindPiecesWizardActive").mockReturnValue(true);
      const pick = vi.spyOn(FindPieces, "handleFindPiecesCanvasPick").mockReturnValue(true);
      drag([500, 500], [540, 500]);
      expect(pick).not.toHaveBeenCalled();
      expect(pan()).toEqual([40, 0]);
      tap(500, 500);
      expect(pick).toHaveBeenCalledOnce();
    });
  });

  describe("moving, turning and resizing", () => {
    it("each drag of a picked line is its own step", () => {
      picked(line());
      Engine.resetHistory();
      drag([200, 200], [200, 220]);
      Engine.commitHistory();
      drag([200, 220], [200, 250]);
      Engine.commitHistory();
      const y = () => piece().children.find((c) => c.className === "Path" && !c.data?.isHelper)!.position.y;
      expect(y()).toBeCloseTo(250);
      Engine.undo();
      expect(y()).toBeCloseTo(220);
    });

    it("resizing text sets the size for the next one", () => {
      const t = text();
      t.selected = true;
      Engine.updateLayoutSelectionBoxes();
      const from = handle("isScaleHandle");
      const to = from.add(from.subtract(t.bounds.center));
      drag([from.x, from.y], [to.x, to.y]);
      expect(Engine.settings.textSize).toBeGreaterThan(60);
    });

    it("the Turn button turns the picked piece, and a press elsewhere doesn't carry on turning it", () => {
      const outline = new scope.Path.Rectangle({ point: [100, 200], size: [200, 100], strokeColor: "black", parent: layer });
      tap(200, 250);
      const from = handle("isRotateHandle");
      const to = from.rotate(90, new scope.Point(200, 250));
      drag([from.x, from.y], [to.x, to.y]);
      // The piece's own line, not the layer: its bounds take in the selection box's row of buttons.
      expect(outline.bounds.width).toBeCloseTo(100, 0);
      send("pointermove", 700, 100);
      expect(outline.bounds.width).toBeCloseTo(100, 0);
    });
  });

  describe("the Move button", () => {
    it("hovering over it shows the move cursor, until the pointer's off it or Space is held", () => {
      new scope.Path.Rectangle({ point: [100, 200], size: [200, 100], strokeColor: "black", parent: layer });
      tap(200, 250);
      const { x, y } = handle("isMoveHandle");
      const hover = (px: number, py: number) => send("pointermove", px, py, 9);
      hover(x, y);
      expect(wrapper.dataset.cursor).toBe("move");
      hover(700, 100);
      expect(wrapper.dataset.cursor).toBeUndefined();
      hover(x, y);
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " " }));
      hover(x, y);
      expect(wrapper.dataset.cursor).not.toBe("move");
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " " }));
    });

    it("drags only the picked line when it's inside a group of other lines", () => {
      const inGroup = (y: number) => new scope.Path.Line({ from: [100, y], to: [300, y], strokeColor: "black" });
      const one = inGroup(200);
      const other = inGroup(300);
      new scope.Group({ children: [one, other], parent: layer });
      picked(one);
      Engine.updateLayoutSelectionBoxes();
      const from = handle("isMoveHandle");
      drag([from.x, from.y], [from.x + 50, from.y + 20]);
      expect(one.bounds.left).toBeCloseTo(150);
      expect(other.bounds.left).toBeCloseTo(100);
    });

    it("drags the picked piece, and one undo puts it back", () => {
      new scope.Path.Rectangle({ point: [100, 200], size: [200, 100], strokeColor: "black", parent: layer });
      Engine.resetHistory();
      tap(200, 250);
      const from = handle("isMoveHandle");
      drag([from.x, from.y], [from.x + 50, from.y + 20]);
      expect(piece().bounds.left).toBeCloseTo(150);
      expect(pan()).toEqual([0, 0]);
      Engine.commitHistory();
      Engine.undo();
      expect(piece().bounds.left).toBeCloseTo(100);
    });
  });

  it.each([
    ["text", () => text() as paper.Item],
    ["rectangle", () => new scope.Path.Rectangle({ point: [150, 350], size: [100, 80], strokeColor: "black", parent: layer, data: { isRectangle: true } }) as paper.Item],
  ] as const)("%s: each drag of what's picked is its own undo step", (tool, make) => {
    Engine.settings.activeTool = tool;
    const item = make();
    item.name = "dragged";
    item.selected = true;
    if (tool === "rectangle") Engine.setActiveRectangleItem(item as paper.Path);
    Engine.resetHistory();
    const dragged = () => piece().children.find((c) => c.name === "dragged")!;
    const at = () => dragged().position.x;
    const start = at();
    for (let n = 0; n < 2; n++) {
      const { center, leftCenter } = dragged().bounds;
      const from: [number, number] = tool === "text" ? [at(), center.y] : [leftCenter.x, leftCenter.y];
      drag(from, [from[0] + 50, from[1]]);
      finishTextEditing();
      Engine.commitHistory();
    }
    expect(at()).toBeCloseTo(start + 100);
    Engine.undo();
    expect(at()).toBeCloseTo(start + 50);
  });

  describe("writing text", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "text";
    });

    it("a new one is written in even if the pointer's dragged", () => {
      drag([200, 200], [260, 200]);
      expect(editor()).not.toBeNull();
      expect(pan()).toEqual([0, 0]);
    });

    it("cancelled, no editor opens", () => {
      drag([200, 200], [260, 200], "pointercancel");
      expect(editor()).toBeNull();
    });
  });

  it("moves and turns everything a box picked, lines and text together", () => {
    const l = line(200);
    const t = text();
    Engine.selectItemsInPath(new scope.Path.Rectangle({ from: [50, 150], to: [350, 450], insert: false }));
    Engine.updateLayoutSelectionBoxes();

    const move = handle("isMoveHandle");
    drag([move.x, move.y], [move.x + 30, move.y]);
    expect(l.firstSegment.point.x).toBeCloseTo(130);
    expect(t.point.x).toBeCloseTo(230);

    const turn = handle("isRotateHandle");
    const center = l.bounds.unite(t.bounds).center;
    const to = center.add(turn.subtract(center).rotate(90, new scope.Point(0, 0)));
    send("pointerdown", turn.x, turn.y);
    send("pointermove", to.x, to.y);
    send("pointerup", to.x, to.y);
    expect(l.bounds.width).toBeCloseTo(0);
    expect(t.rotation).toBeCloseTo(90);
  });
});
