import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import * as Engine from "./engine";
import * as AlterEngine from "./alter-engine";

describe("edit view gestures: how a drag ends", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let layer: paper.Layer;
  let cleanup: () => void;

  const send = (type: string, x: number, y: number, id = 1, pointerType = "mouse") =>
    wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, pointerType, bubbles: true }));
  const tap = (x: number, y: number) => {
    send("pointerdown", x, y);
    send("pointerup", x, y);
  };
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  /** A first finger drags, then a second lands and both lift. */
  const secondFinger = (from: [number, number], to: [number, number]) => {
    send("pointerdown", ...from, 1, "touch");
    send("pointermove", ...to, 1, "touch");
    send("pointerdown", to[0] + 60, to[1], 2, "touch");
    send("pointerup", ...to, 1, "touch");
    send("pointerup", to[0] + 60, to[1], 2, "touch");
  };
  /** The notches, not the marks inside them. */
  const notches = () =>
    scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isNotch && !i.data?.isHelper && !i.parent?.data?.isNotch });
  const previews = () => layer.children.filter((c) => c.data?.isHelper);
  const rectangles = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isRectangle && !i.data?.isHelper });
  const measurements = () => Engine.settings.guidelines;
  const outline = () => new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black", parent: layer });

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    Engine.setActiveTracePath(null);
    Engine.setPiecePicked(false);
    Engine.setActiveNotch(null);
    Engine.setActiveRectangleItem(null);
    Engine.settings.zoom = 1;
    Engine.settings.guidelines = [];
    layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    Engine.settings.activeLayerName = "Piece 1";
    Engine.resetHistory("Opened");
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {} });
  });

  afterEach(() => {
    cleanup();
    wrapper.remove();
    AlterEngine.cancelAlteration();
    Engine.clearLiveGuidelinePreview();
    vi.restoreAllMocks();
    scope.project.clear();
  });

  describe("notch", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "notch";
      new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "black", parent: layer });
    });

    it("cancelled, places nothing and takes the preview away", () => {
      send("pointerdown", 150, 105);
      send("pointermove", 200, 105);
      send("pointercancel", 200, 105);
      expect(notches()).toHaveLength(0);
      expect(previews()).toHaveLength(0);
    });

    it("a second finger places nothing", () => {
      secondFinger([150, 105], [200, 105]);
      expect(notches()).toHaveLength(0);
      expect(previews()).toHaveLength(0);
    });

    it("a press on one that's there picks it and places no other", () => {
      tap(200, 105);
      expect(notches()).toHaveLength(1);
      Engine.setActiveNotch(null);
      const at = notches()[0].bounds.center;
      tap(at.x, at.y);
      expect(notches()).toHaveLength(1);
      expect(notches()[0].selected).toBe(true);
    });
  });

  describe("rectangle", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "rectangle";
    });

    it("a second finger draws nothing", () => {
      secondFinger([100, 100], [300, 200]);
      expect(rectangles()).toHaveLength(0);
      expect(previews()).toHaveLength(0);
    });

    it("switching tools part way through cancels it, and takes its preview away", () => {
      send("pointerdown", 100, 100);
      send("pointermove", 300, 200);
      Engine.settings.activeTool = "select";
      send("pointerup", 300, 200);
      expect(rectangles()).toHaveLength(0);
      expect(previews()).toHaveLength(0);
    });

    it("Enter lets go of the one being drawn too", () => {
      send("pointerdown", 100, 100);
      send("pointermove", 300, 200);
      press("Enter");
      send("pointerup", 300, 200);
      expect(rectangles()).toHaveLength(0);
      expect(previews()).toHaveLength(0);
    });
  });

  describe("measure", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "guideline";
    });
    const ends = () => measurements()[0].points.map((p) => [p.x, p.y]);

    it("a drag measures from where it was pressed to where it's let go", () => {
      send("pointerdown", 100, 100);
      send("pointermove", 200, 100);
      send("pointerup", 300, 100);
      expect(ends()).toEqual([[100, 100], [300, 100]]);
    });

    it("a click on its own measures nothing, and nor does a second one", () => {
      tap(100, 100);
      send("pointermove", 200, 150);
      tap(300, 100);
      expect(measurements()).toHaveLength(0);
    });

    it("cancelled, the next click starts again", () => {
      send("pointerdown", 100, 100);
      send("pointermove", 200, 100);
      send("pointercancel", 200, 100);
      tap(300, 100);
      expect(measurements()).toHaveLength(0);
    });

    it("a second finger lets go of the measurement being drawn", () => {
      secondFinger([100, 100], [200, 100]);
      tap(300, 100);
      expect(measurements()).toHaveLength(0);
      expect(previews()).toHaveLength(0);
    });

    it("an end being dragged stops following once cancelled", () => {
      Engine.addGuideline(new scope.Point(100, 100), new scope.Point(300, 100), "in");
      send("pointerdown", 100, 100);
      send("pointermove", 80, 100);
      send("pointercancel", 80, 100);
      send("pointermove", 20, 100);
      expect(ends()[0]).toEqual([80, 100]);
    });
  });

  describe("alter", () => {
    const template = () => AlterEngine.alterState.bustTemplate!;
    const drag = (from: paper.Point, by: [number, number], end = "pointerup") => {
      send("pointerdown", from.x, from.y);
      send("pointermove", from.x + by[0] / 2, from.y + by[1] / 2);
      send("pointermove", from.x + by[0], from.y + by[1]);
      send(end, from.x + by[0], from.y + by[1]);
    };

    it("bust: a drag on a mark moves it, and stops once let go", () => {
      outline();
      AlterEngine.startAlteration("bust_adjustment");
      const update = vi.spyOn(AlterEngine, "updateBustHandle");
      const apex = template().apex.clone();
      drag(apex, [15, 10]);
      expect(update.mock.calls.at(-1)?.[0]).toBe("apex");
      const calls = update.mock.calls.length;
      send("pointermove", 500, 500);
      expect(update.mock.calls).toHaveLength(calls);
    });

    it("bust: undo while a mark's dragged cancels the alteration and stops the drag", () => {
      outline();
      AlterEngine.startAlteration("bust_adjustment");
      const apex = template().apex.clone();
      const update = vi.spyOn(AlterEngine, "updateBustHandle");
      send("pointerdown", apex.x, apex.y);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true }));
      send("pointermove", apex.x + 30, apex.y);
      expect(AlterEngine.alterState.mode).toBe("none");
      expect(update).not.toHaveBeenCalled();
    });

    it("bust: a drag off every mark pans", () => {
      outline();
      AlterEngine.startAlteration("bust_adjustment");
      drag(new scope.Point(700, 550), [20, 10]);
      expect([Engine.settings.panX, Engine.settings.panY]).toEqual([20, 10]);
    });

    it("bust: Flip does nothing if it's dragged or cancelled", () => {
      outline();
      AlterEngine.startAlteration("bust_adjustment");
      const flip = vi.spyOn(AlterEngine.openDefinition()!.template!, "flip");
      const button = AlterEngine.alterState.helperGroup!.children.find((c) => c.data?.isTemplateFlip)!.bounds.center;
      drag(button, [30, 0]);
      drag(button, [0, 0], "pointercancel");
      expect(flip).not.toHaveBeenCalled();
    });

    it("bust: Move, cancelled, still cuts the piece again where the template is", () => {
      outline();
      AlterEngine.startAlteration("bust_adjustment");
      const refresh = vi.spyOn(AlterEngine.openDefinition()!.template!, "settle");
      const button = AlterEngine.alterState.helperGroup!.children.find((c) => c.data?.isTemplateMove)!.bounds.center;
      drag(button, [25, 0], "pointercancel");
      expect(refresh).toHaveBeenCalledOnce();
    });

    it("slash: a press near an end, off its handle, drags that end", () => {
      outline();
      AlterEngine.startAlteration("slash_spread");
      if (!AlterEngine.alterState.slashStart) AlterEngine.performSlash(new scope.Point(50, 250), new scope.Point(350, 250));
      const end = AlterEngine.alterState.slashEnd!.clone();
      drag(end.add(new scope.Point(0, 18)), [0, 30]);
      expect(AlterEngine.alterState.slashEnd!.y).toBeCloseTo(end.y + 48);
    });

    it("slash: an L's corner drags, settling square when it's close and not otherwise", () => {
      outline();
      AlterEngine.startAlteration("slash_spread");
      AlterEngine.performSlash(new scope.Point(50, 250), new scope.Point(350, 250), []);
      AlterEngine.setCutShape("l");
      const square = () => {
        const [start, corner, end] = AlterEngine.cutPoints();
        return Math.abs(start.subtract(corner).normalize().dot(end.subtract(corner).normalize()));
      };
      const corner = AlterEngine.alterState.slashCorners[0].clone();
      expect(square()).toBeCloseTo(0);
      // Along the circle of square corners, a little off it: far enough to be a drag, not a tap.
      drag(corner, [10, -8]);
      expect(AlterEngine.alterState.slashCorners[0].getDistance(corner)).toBeGreaterThan(1);
      expect(square()).toBeCloseTo(0);
      drag(AlterEngine.alterState.slashCorners[0].clone(), [40, 0]);
      expect(square()).toBeGreaterThan(0.1);
    });

    it("dart: its seam handle slides along the edge with its point, and its point drags on its own", () => {
      outline();
      AlterEngine.startAlteration("dart");
      const handle = (key: string) => AlterEngine.openDefinition()!.handles!().find((h) => h.key === key)!.point.clone();
      expect(handle("seam").round()).toEqual(new scope.Point(200, 100));
      // Off the edge a little: it stays on it.
      drag(handle("seam"), [40, 6]);
      expect(handle("seam").round()).toEqual(new scope.Point(240, 100));
      expect(handle("point").x).toBeCloseTo(240);
      const point = handle("point");
      drag(point, [0, -50]);
      expect(handle("point").y).toBeCloseTo(point.y - 50);
      expect(handle("seam").round()).toEqual(new scope.Point(240, 100));
    });

    it("adding a seam: a double tap on a point deletes it", () => {
      outline();
      AlterEngine.startAlteration("add_seam");
      const points = () => AlterEngine.alterState.seamPoints;
      const middle = points()[0].point.add(points()[1].point).divide(2);
      tap(middle.x, middle.y);
      expect(points()).toHaveLength(3);
      const at = points()[1].point.clone();
      tap(at.x, at.y);
      tap(at.x, at.y);
      expect(points()).toHaveLength(2);
    });
  });
});
