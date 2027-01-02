import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { createPenNudge } from "./pen-nudge";
import { finishTextEditing } from "./text-editor";
import * as Engine from "./engine";
import * as AlterEngine from "./alter";
import { setOpenCuttingPiece, setPickingLine } from "./cutting";
import { deleteForTool } from "./delete";
import { renderEditToolbar } from "./toolbar";
import { state } from "@/state";

const pointer = (type: string, x: number, y: number, pointerType = "mouse") =>
  new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType, bubbles: true });

describe("edit view gestures", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let cleanup: (() => void) | null = null;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    Engine.setActiveTracePath(null);
    Engine.setPiecePicked(false);
    Engine.setSelectedCopy(null);
    Engine.setSelectedFabric(null);
    Engine.settings.currentTracePoints = [];
    Engine.settings.zoom = 1;
    Engine.resetHistory();
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {} });
  });

  afterEach(() => {
    finishTextEditing();
    cleanup?.();
    cleanup = null;
    wrapper.remove();
    Engine.setActiveTracePath(null);
  });

  it("pen: drops the point where the pointer's let go, not where it was pressed", () => {
    new scope.Layer({ name: "Piece 1" });
    Engine.settings.activeTool = "trace";

    wrapper.dispatchEvent(pointer("pointerdown", 100, 100, "touch"));
    expect(Engine.activeTracePath).toBeNull();
    wrapper.dispatchEvent(pointer("pointermove", 120, 130, "touch"));
    wrapper.dispatchEvent(pointer("pointermove", 140, 150, "touch"));
    wrapper.dispatchEvent(pointer("pointerup", 140, 150, "touch"));

    const path = Engine.activeTracePath as paper.Path | null;
    expect(path?.segments.length).toBe(1);
    expect(path?.firstSegment.point.x).toBeCloseTo(140);
    expect(path?.firstSegment.point.y).toBeCloseTo(150);
  });

  it("a tap on one of a piece's lines opens its row in the list, as a tap inside it does", () => {
    const onPiecePicked = vi.fn();
    cleanup?.();
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {}, onPiecePicked });
    const front = new scope.Layer({ name: "Front" });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 500], strokeColor: "#000", parent: front });
    Engine.settings.activeTool = "select";
    for (const x of [100, 200]) {
      onPiecePicked.mockClear();
      wrapper.dispatchEvent(pointer("pointerdown", x, 300, "touch"));
      wrapper.dispatchEvent(pointer("pointerup", x, 300, "touch"));
      expect(onPiecePicked).toHaveBeenCalledWith(front);
      // Not taken for a double tap.
      vi.setSystemTime(Date.now() + 2000);
    }
    vi.useRealTimers();
  });

  it("a tap's click doesn't press what the tap opened under the finger", () => {
    const opened = document.createElement("button");
    const pressed = vi.fn();
    opened.onclick = pressed;
    document.body.append(opened);
    Engine.settings.activeTool = "select";
    wrapper.dispatchEvent(pointer("pointerdown", 50, 50, "touch"));
    wrapper.dispatchEvent(pointer("pointerup", 50, 50, "touch"));
    opened.click();
    expect(pressed).not.toHaveBeenCalled();
    // The next press is its own.
    opened.click();
    expect(pressed).toHaveBeenCalledTimes(1);
    opened.remove();
  });

  it("choosing a fold: a pointing hand over a line that can be chosen, and not off it", () => {
    const front = new scope.Layer({ name: "Front", data: { cutting: { rows: [{ fabric: "main", count: 1, onFold: true }], confirmed: true } } });
    new scope.Path.Rectangle({ from: [100, 100], to: [300, 500], strokeColor: "#000", parent: front });
    Engine.settings.activeTool = "select";
    setOpenCuttingPiece("Front");
    setPickingLine("fold");
    wrapper.dispatchEvent(pointer("pointermove", 101, 300));
    expect(wrapper.style.cursor).toBe("pointer");
    wrapper.dispatchEvent(pointer("pointermove", 200, 300));
    expect(wrapper.style.cursor).toBe("");
    wrapper.dispatchEvent(pointer("pointermove", 101, 300));
    wrapper.dispatchEvent(pointer("pointerleave", 101, 300));
    expect(wrapper.style.cursor).toBe("");
    setOpenCuttingPiece(null);
  });

  it("notch: placed where the pointer's let go, so it can be moved along the line first", () => {
    new scope.Layer({ name: "Piece 1" });
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
    Engine.settings.activeTool = "notch";
    Engine.settings.notchType = 1;
    const placed = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isNotch && i.className === "Group" && !i.data?.isHelper });
    const shown = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isNotch && i.className === "Group" && !!i.data?.isHelper });

    wrapper.dispatchEvent(pointer("pointerdown", 150, 100, "touch"));
    wrapper.dispatchEvent(pointer("pointermove", 200, 101, "touch"));
    wrapper.dispatchEvent(pointer("pointermove", 250, 101, "touch"));
    expect(placed()).toHaveLength(0);
    expect(shown()).toHaveLength(1);

    wrapper.dispatchEvent(pointer("pointerup", 250, 101, "touch"));
    expect(shown()).toHaveLength(0);
    const notches = placed();
    expect(notches).toHaveLength(1);
    expect(notches[0].bounds.center.x).toBeCloseTo(250, 0);
  });

  it("notch: places a 28x12 notch on a node or waypoint without grabbing or moving it", () => {
    new scope.Layer({ name: "Piece 1" });
    const rect = new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
    const curve = new scope.Path([new scope.Point(100, 400), new scope.Point(300, 400)]);
    curve.strokeColor = new scope.Color("black");
    Engine.addWaypoint(curve, 0, { x: 200, y: 360 });
    const wp = Engine.waypointLines(curve).get(0)![0];

    Engine.settings.activeTool = "notch";
    Engine.settings.notchType = 1;
    Engine.updatePathHandles(rect);

    const placed = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isNotch && i.className === "Group" && !i.data?.isHelper });

    // Place directly on a corner node of the closed rectangle.
    wrapper.dispatchEvent(pointer("pointerdown", 100, 100, "mouse"));
    wrapper.dispatchEvent(pointer("pointerup", 100, 100, "mouse"));

    let notches = placed();
    expect(notches).toHaveLength(1);
    const cornerMark = notches[0].children[0] as paper.Path;
    const [cLeft, cTip, cRight] = cornerMark.segments.map((s) => s.point);
    const baseMid = cLeft.add(cRight).divide(2);
    expect(baseMid.getDistance(new scope.Point(100, 100))).toBeLessThan(1);
    expect(cLeft.getDistance(cRight)).toBeCloseTo(Engine.NOTCH_WIDTH, 1);
    expect(baseMid.getDistance(cTip)).toBeCloseTo(Engine.NOTCH_LENGTH, 1);
    expect(Engine.NOTCH_LENGTH).toBe(28);
    expect(Engine.NOTCH_WIDTH).toBe(12);
    // Node did not move, and inward tip points inside the closed rectangle.
    expect(rect.segments[1].point.x).toBeCloseTo(100);
    expect(rect.segments[1].point.y).toBeCloseTo(100);
    expect(cTip.x).toBeGreaterThanOrEqual(100);
    expect(cTip.y).toBeGreaterThanOrEqual(100);

    // Show handles & waypoint on the curved path, then place a notch directly on the waypoint.
    Engine.updatePathHandles(curve);
    wrapper.dispatchEvent(pointer("pointerdown", wp.x, wp.y, "mouse"));
    wrapper.dispatchEvent(pointer("pointerup", wp.x, wp.y, "mouse"));

    notches = placed();
    expect(notches).toHaveLength(2);
    const wpMark = notches[1].children[0] as paper.Path;
    const wpBase = wpMark.segments[0].point.add(wpMark.segments[2].point).divide(2);
    expect(wpBase.getDistance(wp)).toBeLessThan(2);
    expect(Engine.waypointLines(curve).get(0)![0].getDistance(wp)).toBeCloseTo(0);
  });

  /** Taps the Nudge button, which brings up the loupe and its arrows. */
  const openNudge = () => {
    const loupe = document.querySelector<HTMLElement>(".edit-pen-nudge")!;
    expect(loupe.style.display).toBe("none");
    const open = document.querySelector<HTMLButtonElement>(".loupe-nudge-open")!;
    open.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    open.click();
    expect(loupe.style.display).toBe("block");
  };

  it("pen: the loupe's arrows move the point just dropped", () => {
    new scope.Layer({ name: "Piece 1" });
    Engine.settings.activeTool = "trace";
    Engine.settings.zoom = 2;
    const line = new scope.Path([new scope.Point(10, 10), new scope.Point(50, 60)]);
    Engine.setActiveTracePath(line);
    Engine.settings.currentTracePoints = [{ x: 10, y: 10 }, { x: 50, y: 60 }];

    const nudge = createPenNudge({ workspace: wrapper, canvas: document.createElement("canvas"), renderDrawings: () => {} });
    nudge.show();
    openNudge();
    const right = document.querySelector<HTMLButtonElement>(".edit-pen-nudge .loupe-nudge-right")!;
    right.dispatchEvent(pointer("pointerdown", 0, 0, "touch"));
    right.dispatchEvent(pointer("pointerup", 0, 0, "touch"));

    // One screen pixel: half a pattern unit at twice the size.
    expect(line.lastSegment.point.x).toBeCloseTo(50.5);
    expect(line.lastSegment.point.y).toBeCloseTo(60);
    expect(Engine.settings.currentTracePoints[1]).toEqual({ x: 50.5, y: 60 });
    expect(line.firstSegment.point.x).toBeCloseTo(10);
    nudge.destroy();
  });

  it("pen: the loupe shows the line without the points drawn on it", () => {
    new scope.Layer({ name: "Piece 1" });
    Engine.settings.activeTool = "trace";
    const line = new scope.Path([new scope.Point(10, 10), new scope.Point(50, 60)]);
    Engine.setActiveTracePath(line);
    Engine.updateTraceNodeMarkers();
    const markers = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isHelper && i.className === "Group" && i.visible });
    expect(markers()).toHaveLength(1);

    let shownWhileDrawn = -1;
    Engine.drawWithoutPointMarkers(() => {
      shownWhileDrawn = markers().length;
    });
    expect(shownWhileDrawn).toBe(0);
    expect(markers()).toHaveLength(1);
    expect(line.visible).toBe(true);
  });

  describe("points: waypoints", () => {
    const square = () => new scope.Path({ segments: [[100, 100], [300, 100], [300, 300], [100, 300]], closed: true, strokeColor: "black" });
    const onCurve = (path: paper.Path, x: number, y: number) => path.curves[0].getNearestPoint(new scope.Point(x, y)).getDistance(new scope.Point(x, y));

    beforeEach(() => {
      new scope.Layer({ name: "Piece 1" });
      Engine.settings.activeTool = "trace";
    });

    it("after the pen closes a shape, a drag from a line adds one where it's let go, as one step", () => {
      Engine.settings.activeTool = "trace";
      for (const [x, y] of [[100, 100], [300, 100], [300, 300], [100, 300], [100, 100]]) {
        wrapper.dispatchEvent(pointer("pointerdown", x, y));
        wrapper.dispatchEvent(pointer("pointerup", x, y));
      }
      // Still the pen: the shape's points are shown, to move or bend.
      expect(Engine.settings.activeTool).toBe("trace");
      const path = Engine.selectedPathForHandles!;
      expect(path.closed).toBe(true);
      // What saveSettings does after a change, with a pattern open.
      Engine.snapshotProject();
      Engine.commitHistory();
      const steps = Engine.getHistoryList().length;

      wrapper.dispatchEvent(pointer("pointerdown", 200, 100, "touch"));
      wrapper.dispatchEvent(pointer("pointermove", 200, 85, "touch"));
      wrapper.dispatchEvent(pointer("pointermove", 210, 70, "touch"));
      wrapper.dispatchEvent(pointer("pointerup", 210, 70, "touch"));
      Engine.snapshotProject();
      Engine.commitHistory();

      expect(path.segments).toHaveLength(4);
      expect(onCurve(path, 210, 70)).toBeLessThan(0.5);
      expect(Engine.getSelectedWaypoint()).toMatchObject({ path, curve: 0, index: 0 });
      expect(Engine.getHistoryList()).toHaveLength(steps + 1);
    });

    it("a drag from the line between two waypoints adds one between them", () => {
      const path = square();
      Engine.addWaypoint(path, 0, { x: 150, y: 70 });
      Engine.addWaypoint(path, 0, { x: 250, y: 70 });
      Engine.updatePathHandles(path);
      const on = path.curves[0].getNearestPoint(new scope.Point(200, 60));
      wrapper.dispatchEvent(pointer("pointerdown", on.x, on.y));
      wrapper.dispatchEvent(pointer("pointermove", on.x, on.y - 10));
      wrapper.dispatchEvent(pointer("pointermove", 200, 50));
      wrapper.dispatchEvent(pointer("pointerup", 200, 50));
      expect(Engine.waypointLines(path).get(0)!.map((p) => Math.round(p.x))).toEqual([150, 200, 250]);
      expect(Engine.getSelectedWaypoint()?.index).toBe(1);
    });

    it("a tap on a line just picks its path", () => {
      const path = square();
      wrapper.dispatchEvent(pointer("pointerdown", 300, 200));
      wrapper.dispatchEvent(pointer("pointerup", 300, 200));
      expect(Engine.selectedPathForHandles).toBe(path);
      expect(Engine.waypointLines(path).size).toBe(0);
      expect(path.curves[1].hasHandles()).toBe(false);
    });

    it("one's moved by dragging it, and Delete takes the one picked away", () => {
      const path = square();
      const ref = Engine.addWaypoint(path, 0, { x: 200, y: 80 });
      Engine.updatePathHandles(path);

      wrapper.dispatchEvent(pointer("pointerdown", 200, 80));
      wrapper.dispatchEvent(pointer("pointermove", 200, 70));
      wrapper.dispatchEvent(pointer("pointermove", 200, 60));
      wrapper.dispatchEvent(pointer("pointerup", 200, 60));
      expect(Engine.waypointPoint(ref)?.y).toBeCloseTo(60);
      expect(Engine.waypointLines(path).get(0)).toHaveLength(1);
      expect(onCurve(path, 200, 60)).toBeLessThan(0.5);

      expect(deleteForTool()).toBe(true);
      expect(Engine.waypointLines(path).size).toBe(0);
      expect(path.curves[0].hasHandles()).toBe(false);
    });

    it("the loupe's arrows move the one picked", () => {
      const path = square();
      const nudge = createPenNudge({ workspace: wrapper, canvas: document.createElement("canvas"), renderDrawings: () => {} });
      const ref = Engine.addWaypoint(path, 0, { x: 200, y: 80 });
      Engine.setSelectedWaypoint(ref);
      Engine.updatePathHandles(path);
      nudge.show();
      openNudge();
      const up = document.querySelector<HTMLButtonElement>(".edit-pen-nudge .loupe-nudge-up")!;
      up.dispatchEvent(pointer("pointerdown", 0, 0, "touch"));
      up.dispatchEvent(pointer("pointerup", 0, 0, "touch"));
      expect(Engine.waypointPoint(ref)?.y).toBeCloseTo(79);
      expect(onCurve(path, 200, 79)).toBeLessThan(0.5);
      nudge.destroy();
    });
  });

  it("pen: a drag on a line that's drawn bends it; a tap on another picks it, and a tap on the one picked starts a line there", () => {
    new scope.Layer({ name: "Piece 1" });
    Engine.settings.activeTool = "trace";
    const path = new scope.Path({ segments: [[100, 100], [300, 100]], strokeColor: "black" });
    wrapper.dispatchEvent(pointer("pointerdown", 200, 100));
    wrapper.dispatchEvent(pointer("pointermove", 200, 90));
    wrapper.dispatchEvent(pointer("pointermove", 200, 80));
    wrapper.dispatchEvent(pointer("pointerup", 200, 80));
    // Bent through a waypoint.
    expect(path.curves[0].hasHandles()).toBe(true);
    expect(Engine.waypointLines(path).get(0)?.[0].y).toBeCloseTo(80);

    // Another line: tapped, its points are shown; no line starts.
    const straight = new scope.Path({ segments: [[100, 200], [300, 200]], strokeColor: "black" });
    wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
    wrapper.dispatchEvent(pointer("pointerup", 200, 200));
    expect(Engine.selectedPathForHandles).toBe(straight);
    expect(Engine.activeTracePath).toBeNull();

    // The line whose points are shown: tapped (after the double-click's time), a line starts there.
    wrapper.dispatchEvent(pointer("pointerdown", 150, 200));
    wrapper.dispatchEvent(pointer("pointerup", 150, 200));
    expect(Engine.activeTracePath).not.toBeNull();
  });

  it("points: a double-click on a line adds a point there, picked, as one step", () => {
    new scope.Layer({ name: "Piece 1" });
    const path = new scope.Path({ segments: [[100, 100], [300, 100]], strokeColor: "black" });
    Engine.settings.activeTool = "trace";
    Engine.resetHistory();
    for (let i = 0; i < 2; i++) {
      wrapper.dispatchEvent(pointer("pointerdown", 200, 101));
      wrapper.dispatchEvent(pointer("pointerup", 200, 101));
    }
    expect(path.segments).toHaveLength(3);
    expect(path.segments[1].point.x).toBeCloseTo(200);
    expect(Engine.getSelectedSegmentsForHandles()).toEqual([path.segments[1]]);
    expect(Engine.settings.activeTool).toBe("trace");
    expect(Engine.canUndo()).toBe(true);
  });

  it("lines: an open line's end dragged onto its other end joins them, in any mode", () => {
    new scope.Layer({ name: "Piece 1" });
    const path = new scope.Path({ segments: [[100, 100], [300, 100], [300, 300], [110, 110]], strokeColor: "black" });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(path);
    wrapper.dispatchEvent(pointer("pointerdown", 110, 110));
    wrapper.dispatchEvent(pointer("pointermove", 105, 105));
    wrapper.dispatchEvent(pointer("pointermove", 102, 101));
    wrapper.dispatchEvent(pointer("pointerup", 102, 101));
    expect(path.closed).toBe(true);
    expect(path.segments).toHaveLength(3);
    // Still the pen, not a new line.
    expect(Engine.settings.activeTool).toBe("trace");
    expect(Engine.activeTracePath).toBeNull();
  });

  it("points: a point picked on a touch screen gets the loupe's arrows, and Escape lets go without leaving the pen", () => {
    new scope.Layer({ name: "Piece 1" });
    const path = new scope.Path({ segments: [[100, 100], [300, 100], [300, 300]], strokeColor: "black" });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(path);
    const nudge = createPenNudge({ workspace: wrapper, canvas: document.createElement("canvas"), renderDrawings: () => {} });
    cleanup?.();
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {}, penNudge: nudge });

    wrapper.dispatchEvent(pointer("pointerdown", 300, 100, "touch"));
    wrapper.dispatchEvent(pointer("pointerup", 300, 100, "touch"));
    openNudge();
    const right = document.querySelector<HTMLButtonElement>(".edit-pen-nudge .loupe-nudge-right")!;
    expect(right.closest<HTMLElement>(".edit-pen-nudge")!.style.display).toBe("block");
    right.dispatchEvent(pointer("pointerdown", 0, 0, "touch"));
    right.dispatchEvent(pointer("pointerup", 0, 0, "touch"));
    expect(path.segments[1].point.x).toBeCloseTo(301);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(Engine.getSelectedSegmentsForHandles()).toHaveLength(0);
    expect(Engine.settings.activeTool).toBe("trace");
    nudge.destroy();
  });

  it("measure: an end of the measurement can be dragged, and moved a pixel at a time", () => {
    new scope.Layer({ name: "Piece 1" });
    Engine.settings.activeTool = "guideline";
    Engine.addGuideline(new scope.Point(100, 100), new scope.Point(300, 100));
    const nudge = createPenNudge({ workspace: wrapper, canvas: document.createElement("canvas"), renderDrawings: () => {} });
    cleanup?.();
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {}, penNudge: nudge });

    wrapper.dispatchEvent(pointer("pointerdown", 101, 100, "touch"));
    wrapper.dispatchEvent(pointer("pointermove", 90, 100, "touch"));
    wrapper.dispatchEvent(pointer("pointermove", 80, 100, "touch"));
    wrapper.dispatchEvent(pointer("pointerup", 80, 100, "touch"));
    expect(Engine.settings.guidelines[0].points[0].x).toBeCloseTo(80);
    expect(Engine.settings.guidelines[0].points[1].x).toBeCloseTo(300);

    openNudge();
    const left = document.querySelector<HTMLButtonElement>(".edit-pen-nudge .loupe-nudge-left")!;
    left.dispatchEvent(pointer("pointerdown", 0, 0, "touch"));
    left.dispatchEvent(pointer("pointerup", 0, 0, "touch"));
    expect(Engine.settings.guidelines[0].points[0].x).toBeCloseTo(79);
    nudge.destroy();
    Engine.settings.guidelines = [];
  });

  it("measure: a tap on a line measures along it, through the paths it's drawn as, and its end moves along it", () => {
    new scope.Layer({ name: "Piece 1" });
    // An L drawn as three paths: 100 along, then 100 down (in two).
    new scope.Path.Line({ from: [100, 100], to: [200, 100], strokeColor: "#000000" });
    new scope.Path.Line({ from: [200, 100], to: [200, 150], strokeColor: "#000000" });
    new scope.Path.Line({ from: [200, 150], to: [200, 200], strokeColor: "#000000" });
    Engine.settings.activeTool = "guideline";
    cleanup?.();
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {} });

    // A tap on the down stroke: from the corner to the end, across the join.
    wrapper.dispatchEvent(pointer("pointerdown", 201, 130));
    wrapper.dispatchEvent(pointer("pointerup", 201, 130));
    const gl = Engine.settings.guidelines[0];
    expect(gl.points[0]).toEqual({ x: 200, y: 100 });
    expect(gl.points[1]).toEqual({ x: 200, y: 200 });
    expect(Number(gl.distance) * 96).toBeCloseTo(100, 0);

    // Its first end dragged back round the corner.
    wrapper.dispatchEvent(pointer("pointerdown", 200, 100));
    wrapper.dispatchEvent(pointer("pointermove", 180, 110));
    wrapper.dispatchEvent(pointer("pointermove", 150, 110));
    wrapper.dispatchEvent(pointer("pointerup", 150, 110));
    expect(Engine.settings.guidelines[0].points[0].x).toBeCloseTo(150);
    expect(Number(Engine.settings.guidelines[0].distance) * 96).toBeCloseTo(150, 0);

    // A drag off its ends still measures straight across.
    wrapper.dispatchEvent(pointer("pointerdown", 300, 300));
    wrapper.dispatchEvent(pointer("pointermove", 350, 300));
    wrapper.dispatchEvent(pointer("pointerup", 400, 300));
    expect(Engine.settings.guidelines[0].along).toBeUndefined();
    expect(Engine.settings.guidelines[0].points[1].x).toBeCloseTo(400);
    Engine.settings.guidelines = [];
  });

  it("pen: a tap off the lines starts a line, and the line whose points were shown lets go of them", () => {
    new scope.Layer({ name: "Piece 1" });
    const line = new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "black" });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(line);
    expect(Engine.selectedPathForHandles).toBe(line);

    wrapper.dispatchEvent(pointer("pointerdown", 200, 450));
    wrapper.dispatchEvent(pointer("pointerup", 200, 450));
    expect(Engine.settings.activeTool).toBe("trace");
    expect(Engine.activeTracePath).not.toBeNull();
    expect(Engine.selectedPathForHandles).toBeNull();
  });

  it("points with the lasso: a tap on a line starts no line, and a drag round points selects them", () => {
    new scope.Layer({ name: "Piece 1" });
    const line = new scope.Path({ segments: [[100, 100], [200, 100], [300, 100]], strokeColor: "black" });
    Engine.settings.activeTool = "node";
    Engine.settings.nodeSelectTool = "lasso";
    Engine.updatePathHandles(line);

    wrapper.dispatchEvent(pointer("pointerdown", 250, 101));
    wrapper.dispatchEvent(pointer("pointerup", 250, 101));
    expect(Engine.activeTracePath).toBeNull();

    wrapper.dispatchEvent(pointer("pointerdown", 180, 80));
    for (const [x, y] of [[220, 80], [220, 120], [180, 120]]) wrapper.dispatchEvent(pointer("pointermove", x, y));
    wrapper.dispatchEvent(pointer("pointerup", 180, 120));
    expect(Engine.getSelectedSegmentsForHandles()).toEqual([line.segments[1]]);
    expect(Engine.activeTracePath).toBeNull();
    Engine.settings.nodeSelectTool = "pointer";
  });

  it("lasso replaces selection by default and adds only with Shift or Select more", () => {
    new scope.Layer({ name: "Piece 1" });
    const a = new scope.Path.Line({ from: [100, 100], to: [140, 100], strokeColor: "black" });
    const b = new scope.Path.Line({ from: [300, 100], to: [340, 100], strokeColor: "black" });
    Engine.settings.activeTool = "select";
    Engine.settings.selectTool = "lasso";

    const lasso = (x1: number, y1: number, x2: number, y2: number, shift = false) => {
      wrapper.dispatchEvent(new PointerEvent("pointerdown", { clientX: x1, clientY: y1, pointerId: 1, pointerType: "mouse", bubbles: true, shiftKey: shift }));
      for (const [x, y] of [[x2, y1], [x2, y2], [x1, y2]]) wrapper.dispatchEvent(pointer("pointermove", x, y));
      wrapper.dispatchEvent(new PointerEvent("pointerup", { clientX: x1, clientY: y2, pointerId: 1, pointerType: "mouse", bubbles: true, shiftKey: shift }));
    };

    lasso(90, 80, 150, 120);
    expect(a.selected).toBe(true);
    expect(b.selected).toBe(false);

    lasso(290, 80, 350, 120);
    expect(a.selected).toBe(false);
    expect(b.selected).toBe(true);

    lasso(90, 80, 150, 120, true);
    expect(a.selected).toBe(true);
    expect(b.selected).toBe(true);
    Engine.settings.selectTool = "pointer";
  });

  it("rectangle select selects items inside or touched without picking an enclosing outline, and selects nodes in Points", () => {
    new scope.Layer({ name: "Piece 1" });
    const outer = new scope.Path.Rectangle({ point: [20, 20], size: [400, 400], strokeColor: "black" });
    const inner = new scope.Path.Line({ from: [120, 120], to: [180, 120], strokeColor: "black" });
    const touched = new scope.Path.Line({ from: [150, 80], to: [150, 220], strokeColor: "black" });
    const label = new scope.PointText({ point: [140, 145], content: "Cut 1", fillColor: "black" });
    Engine.settings.activeTool = "select";
    Engine.settings.selectTool = "rect";

    wrapper.dispatchEvent(pointer("pointerdown", 100, 100));
    wrapper.dispatchEvent(pointer("pointermove", 200, 160));
    wrapper.dispatchEvent(pointer("pointerup", 200, 160));
    expect(inner.selected).toBe(true);
    expect(touched.selected).toBe(true);
    expect(label.selected).toBe(true);
    expect(outer.selected).toBe(false);

    // Points tool rectangle select picks nodes on the path and moves them.
    Engine.settings.activeTool = "node";
    Engine.settings.nodeSelectTool = "rect";
    const poly = new scope.Path({ segments: [[500, 100], [560, 100], [620, 100]], strokeColor: "black" });
    Engine.updatePathHandles(poly);
    wrapper.dispatchEvent(pointer("pointerdown", 540, 80));
    wrapper.dispatchEvent(pointer("pointermove", 580, 120));
    wrapper.dispatchEvent(pointer("pointerup", 580, 120));
    expect(Engine.getSelectedSegmentsForHandles()).toEqual([poly.segments[1]]);
    Engine.moveSelectedNodes(10, -20);
    expect(poly.segments[1].point.x).toBe(570);
    expect(poly.segments[1].point.y).toBe(80);
    Engine.settings.selectTool = "pointer";
    Engine.settings.nodeSelectTool = "pointer";
  });

  describe("select: Style", () => {
    const tap = (x: number, y: number, shift = false) => {
      wrapper.dispatchEvent(new PointerEvent("pointerdown", { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", bubbles: true, shiftKey: shift }));
      wrapper.dispatchEvent(pointer("pointerup", x, y));
    };
    const picked = () => scope.project.selectedItems.filter((i) => i.className !== "Group");

    beforeEach(() => {
      Engine.settings.activeTool = "select";
      Engine.settings.selectTool = "style";
    });
    afterEach(() => {
      Engine.settings.selectTool = "pointer";
    });

    it("a tap on a line picks every line drawn like it, in all the pieces", () => {
      new scope.Layer({ name: "Front" });
      const a = new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "black", strokeWidth: 1 });
      const dashed = new scope.Path.Line({ from: [100, 200], to: [300, 200], strokeColor: "black", strokeWidth: 1, dashArray: [4, 4] });
      new scope.Layer({ name: "Back" });
      const b = new scope.Path.Line({ from: [100, 300], to: [300, 300], strokeColor: "black", strokeWidth: 1 });

      tap(200, 101);
      expect(picked()).toEqual(expect.arrayContaining([a, b]));
      expect(picked()).toHaveLength(2);
      expect(dashed.selected).toBe(false);
    });

    it("Shift adds another style, and a tap on a style that's picked already (with Shift) lets it go", () => {
      new scope.Layer({ name: "Front" });
      const a = new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "black", strokeWidth: 1 });
      const dashed = new scope.Path.Line({ from: [100, 200], to: [300, 200], strokeColor: "black", strokeWidth: 1, dashArray: [4, 4] });

      tap(200, 101);
      tap(200, 201, true);
      expect(picked()).toHaveLength(2);
      tap(200, 201, true);
      expect(a.selected).toBe(true);
      expect(dashed.selected).toBe(false);
    });

    it("a tap on text picks the text drawn like it", () => {
      new scope.Layer({ name: "Front" });
      const one = new scope.PointText({ point: [100, 100], content: "A", fontSize: 12, fillColor: "black" });
      const two = new scope.PointText({ point: [100, 200], content: "B", fontSize: 12, fillColor: "black" });
      const big = new scope.PointText({ point: [100, 300], content: "C", fontSize: 30, fillColor: "black" });

      tap(one.bounds.center.x, one.bounds.center.y);
      expect(one.selected && two.selected).toBe(true);
      expect(big.selected).toBe(false);
    });

    it("a tap off every line lets go of what's picked", () => {
      new scope.Layer({ name: "Front" });
      new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "black" });
      tap(200, 101);
      expect(picked()).toHaveLength(1);
      tap(600, 500);
      expect(picked()).toHaveLength(0);
    });
  });

  it("select: the button under the box moves what's picked", () => {
    new scope.Layer({ name: "Piece 1" });
    const line = new scope.Path.Line({ from: [400, 100], to: [400, 300], strokeColor: "black" });
    Engine.settings.activeTool = "select";
    wrapper.dispatchEvent(pointer("pointerdown", 401, 200));
    wrapper.dispatchEvent(pointer("pointerup", 401, 200));
    expect(Engine.getPickedPath()).toBe(line);
    const move = Engine.layoutSelectionGroup?.children.find((c) => c.data?.isMoveHandle);
    expect(move).toBeDefined();
    const at = move!.bounds.center;

    wrapper.dispatchEvent(pointer("pointerdown", at.x, at.y));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 10, at.y));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 20, at.y));
    wrapper.dispatchEvent(pointer("pointerup", at.x + 20, at.y));
    expect(line.firstSegment.point.x).toBeGreaterThan(400);
    expect(line.firstSegment.point.y).toBeCloseTo(100);
  });

  it("select: the button above a copy picked on a fabric moves that copy", () => {
    const copies = Engine.layoutCopiesGroup(true)!;
    const copy = (name: string, point: [number, number]) => {
      const group = new scope.Group({ name: `${name} (1)`, data: { isLayoutCopy: true, layoutCopyOf: name, layoutCopyIndex: 0, layoutFabric: "main" } });
      const shape = new scope.Path.Rectangle({ point, size: [100, 100], strokeColor: "black" });
      group.addChild(shape);
      copies.addChild(group);
      return shape;
    };
    new scope.Layer({ name: "Pattern" }).activate();
    const front = copy("Front", [100, 300]);
    const back = copy("Back", [300, 300]);
    Engine.settings.activeTool = "select";
    wrapper.dispatchEvent(pointer("pointerdown", 101, 350));
    wrapper.dispatchEvent(pointer("pointerup", 101, 350));
    const move = Engine.layoutSelectionGroup?.children.find((c) => c.data?.isMoveHandle);
    expect(move).toBeDefined();
    const at = move!.bounds.center;

    wrapper.dispatchEvent(pointer("pointerdown", at.x, at.y));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 10, at.y));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 20, at.y));
    wrapper.dispatchEvent(pointer("pointerup", at.x + 20, at.y));
    expect(front.bounds.left).toBeGreaterThan(100);
    expect(back.bounds.left).toBeCloseTo(300);
  });

  it("select: a tap on a copy on a fabric picks it, a press on it then moves it, and a tap on the fabric picks the fabric", () => {
    const front = new scope.Layer({ name: "Front" });
    new scope.Path.Rectangle({ point: [20, 20], size: [50, 50], strokeColor: "black" });
    const fabric = Engine.activeFabric().id;
    Engine.setCutting(front, { rows: [{ fabric, count: 1, onFold: false }], confirmed: true });
    Object.assign(Engine.activeFabric(), { width: 3, length: 4, unit: "in", laidOut: true, placements: {} });
    Engine.settings.activeTool = "select";
    Engine.syncLayoutCopies();
    const copy = () => Engine.layoutCopies()[0];
    const at = copy().bounds.center.clone();
    const tap = (x: number, y: number) => {
      wrapper.dispatchEvent(pointer("pointerdown", x, y));
      wrapper.dispatchEvent(pointer("pointerup", x, y));
    };

    // A tap on the copy: it's picked, with its fabric.
    tap(at.x, at.y);
    expect(Engine.getSelectedCopies()).toEqual([copy()]);
    expect(Engine.getSelectedFabric()?.id).toBe(fabric);
    expect(Engine.layoutSelectionGroup?.children.some((c) => c.data?.isMoveHandle)).toBe(true);

    // Pressed again and dragged: it moves, and the piece stays.
    wrapper.dispatchEvent(pointer("pointerdown", at.x, at.y));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 10, at.y + 30));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 20, at.y + 60));
    wrapper.dispatchEvent(pointer("pointerup", at.x + 20, at.y + 60));
    expect(copy().bounds.center.y).toBeCloseTo(at.y + 60, 0);
    expect(Engine.getLayerContentBounds(front)!.left).toBeCloseTo(20);

    // A tap on the fabric away from the copies: the fabric, no copy, and notifies onFabricPicked.
    const onFabricPicked = vi.fn();
    cleanup?.();
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {}, onFabricPicked });
    const page = Engine.fabricPages()[0].rect;
    tap(page.left + 10, page.bottom - 10);
    expect(Engine.getSelectedCopies()).toEqual([]);
    expect(Engine.getSelectedFabric()?.id).toBe(fabric);
    expect(onFabricPicked).toHaveBeenCalledTimes(1);

    // Off the fabric: neither.
    tap(page.left - 100, page.bottom - 10);
    expect(Engine.getSelectedFabric()).toBeNull();
    Object.assign(Engine.activeFabric(), { width: 0, length: 0, laidOut: false, placements: {} });
  });

  it("select: Shift adds copies on the fabrics to the one picked, and they move and turn over together", () => {
    const copies = Engine.layoutCopiesGroup(true)!;
    const copy = (name: string, x: number) => {
      const group = new scope.Group({ name: `${name} (1)`, data: { isLayoutCopy: true, layoutCopyOf: name, layoutCopyIndex: 0, layoutFabric: "main" } });
      group.addChild(new scope.Path.Rectangle({ point: [x, 300], size: [100, 100], strokeColor: "black" }));
      copies.addChild(group);
      return group;
    };
    const pattern = new scope.Layer({ name: "Pattern" });
    new scope.Path.Rectangle({ point: [20, 500], size: [50, 50], strokeColor: "black" });
    pattern.activate();
    const [a, b, c] = [copy("A", 100), copy("B", 300), copy("C", 500)];
    Engine.settings.activeTool = "select";
    const press = (type: string, x: number, y: number, shiftKey = false) =>
      wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", bubbles: true, shiftKey }));
    const tap = (x: number, y: number, shiftKey = false) => {
      press("pointerdown", x, y, shiftKey);
      press("pointerup", x, y, shiftKey);
    };
    tap(150, 350);
    tap(350, 350, true);
    tap(550, 350, true);
    expect(Engine.getSelectedCopies()).toEqual([a, b, c]);
    // Again with Shift: taken out.
    tap(550, 350, true);
    expect(Engine.getSelectedCopies()).toEqual([a, b]);
    // The arrow keys move both, and only them.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }));
    expect([a, b, c].map((g) => Math.round(g.bounds.left))).toEqual([110, 310, 500]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }));
    expect(pattern.bounds.left).toBeCloseTo(20, 0);

    // One box round both.
    expect(Engine.layoutSelectionGroup!.children.filter((i) => i.data?.isMoveHandle)).toHaveLength(1);

    // A drag on one moves both, and the other stays.
    press("pointerdown", 150, 350);
    press("pointermove", 160, 350);
    press("pointermove", 170, 350);
    press("pointerup", 170, 350);
    expect([a, b, c].map((g) => Math.round(g.bounds.left))).toEqual([120, 320, 500]);

    // The round Turn button turns both, and the pattern stays.
    const turn = Engine.layoutSelectionGroup!.children.find((i) => i.data?.isRotateHandle)!.bounds.center;
    press("pointerdown", turn.x, turn.y);
    press("pointermove", 270 + 200, 350);
    press("pointerup", 270 + 200, 350);
    expect(a.bounds.center.getDistance(new scope.Point(170, 350))).toBeGreaterThan(50);
    expect(b.bounds.center.getDistance(new scope.Point(370, 350))).toBeGreaterThan(50);
    expect(pattern.bounds.left).toBeCloseTo(20, 0);

    // A tap on one of them, without Shift: only it.
    tap(a.bounds.center.x, a.bounds.center.y);
    expect(Engine.getSelectedCopies()).toEqual([a]);
  });

  it("layout: a drag on a piece itself pans, and leaves it where the pattern has it", () => {
    new scope.Layer({ name: "Front" });
    const front = new scope.Path.Rectangle({ point: [100, 300], size: [100, 100], strokeColor: "black" });
    Engine.settings.activeTool = "select";
    wrapper.dispatchEvent(pointer("pointerdown", 150, 350));
    wrapper.dispatchEvent(pointer("pointermove", 170, 350));
    wrapper.dispatchEvent(pointer("pointermove", 190, 350));
    wrapper.dispatchEvent(pointer("pointerup", 190, 350));
    expect(front.bounds.left).toBeCloseTo(100);
  });

  it("select: a press on a line picks it on its own, in whichever piece it's in, and a drag moves just it", () => {
    const front = new scope.Layer({ name: "Front" });
    const square = new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
    new scope.Layer({ name: "Back" });
    const other = new scope.Path.Line({ from: [350, 100], to: [350, 300], strokeColor: "black" });
    new scope.Group([other]);
    const back = new scope.Path.Line({ from: [400, 100], to: [400, 300], strokeColor: "black" });
    new scope.Group([new scope.Group([back])]);
    front.activate();
    Engine.settings.activeTool = "select";

    // Dragging an unselected line pans instead of moving it.
    const panBefore = Engine.settings.panX;
    wrapper.dispatchEvent(pointer("pointerdown", 401, 250));
    wrapper.dispatchEvent(pointer("pointermove", 421, 250));
    wrapper.dispatchEvent(pointer("pointermove", 441, 250));
    wrapper.dispatchEvent(pointer("pointerup", 441, 250));
    expect(back.bounds.center.x).toBeCloseTo(400);
    expect(Engine.settings.panX).not.toBe(panBefore);
    Engine.settings.panX = panBefore;

    // Tapping picks it on its own; dragging it once picked moves just it.
    wrapper.dispatchEvent(pointer("pointerdown", 401, 200));
    wrapper.dispatchEvent(pointer("pointerup", 401, 200));
    expect(Engine.getPickedPath()).toBe(back);
    expect(scope.project.selectedItems).toEqual([back]);
    expect(scope.project.activeLayer.name).toBe("Back");
    expect(Engine.isPiecePicked()).toBe(false);
    // Its own box, with the button to turn it.
    const turn = Engine.layoutSelectionGroup?.children.find((c) => c.data?.isRotateHandle);
    expect(turn?.data.targetItem).toBe(back);

    wrapper.dispatchEvent(pointer("pointerdown", 401, 250));
    wrapper.dispatchEvent(pointer("pointermove", 421, 250));
    wrapper.dispatchEvent(pointer("pointermove", 441, 250));
    wrapper.dispatchEvent(pointer("pointerup", 441, 250));
    // Just it moved, not the rest of its piece.
    expect(back.bounds.center.x).toBeCloseTo(440);
    expect(other.bounds.center.x).toBeCloseTo(350);

    // With Shift, another is added to what's picked, and a drag moves both.
    wrapper.dispatchEvent(new PointerEvent("pointerdown", { clientX: 351, clientY: 200, pointerId: 1, pointerType: "mouse", shiftKey: true, bubbles: true }));
    wrapper.dispatchEvent(pointer("pointerup", 351, 200));
    expect(scope.project.selectedItems).toHaveLength(2);
    expect(Engine.getPickedPath()).toBeNull();
    wrapper.dispatchEvent(pointer("pointerdown", 441, 250));
    wrapper.dispatchEvent(pointer("pointermove", 451, 250));
    wrapper.dispatchEvent(pointer("pointermove", 461, 250));
    wrapper.dispatchEvent(pointer("pointerup", 461, 250));
    expect(back.bounds.center.x).toBeCloseTo(460);
    expect(other.bounds.center.x).toBeCloseTo(370);
    expect(square.bounds.center.x).toBeCloseTo(200);
  });

  it("select: a press inside a piece, or a double-click on its line, picks the whole piece, and stays in Select", () => {
    new scope.Layer({ name: "Piece 1" });
    const square = new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
    const dart = new scope.Path.Line({ from: [150, 150], to: [150, 250], strokeColor: "black" });
    Engine.settings.activeTool = "select";

    // Inside, off its lines: tap picks the whole piece, and dragging once picked moves all of it.
    wrapper.dispatchEvent(pointer("pointerdown", 250, 200));
    wrapper.dispatchEvent(pointer("pointerup", 250, 200));
    expect(Engine.isPiecePicked()).toBe(true);
    expect(scope.project.selectedItems).toHaveLength(0);

    wrapper.dispatchEvent(pointer("pointerdown", 250, 200));
    wrapper.dispatchEvent(pointer("pointermove", 260, 200));
    wrapper.dispatchEvent(pointer("pointermove", 270, 200));
    wrapper.dispatchEvent(pointer("pointerup", 270, 200));
    expect(square.bounds.center.x).toBeCloseTo(220);
    expect(dart.bounds.center.x).toBeCloseTo(170);

    // Off it: nothing's picked.
    wrapper.dispatchEvent(pointer("pointerdown", 600, 500));
    wrapper.dispatchEvent(pointer("pointerup", 600, 500));
    expect(Engine.isPiecePicked()).toBe(false);

    // A double-click on a line: its piece, not its points.
    for (let i = 0; i < 2; i++) {
      wrapper.dispatchEvent(pointer("pointerdown", 171, 200));
      wrapper.dispatchEvent(pointer("pointerup", 171, 200));
    }
    expect(Engine.settings.activeTool).toBe("select");
    expect(Engine.isPiecePicked()).toBe(true);
    expect(Engine.getPickedPath()).toBeNull();
    expect(scope.project.selectedItems).toHaveLength(0);
  });

  it("points: a double-click on a line shows its points, in whichever piece it's in", () => {
    new scope.Layer({ name: "Front" });
    const front = new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
    new scope.Layer({ name: "Back" });
    const back = new scope.Path.Line({ from: [400, 100], to: [400, 300], strokeColor: "black" });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(front);

    for (let i = 0; i < 2; i++) {
      wrapper.dispatchEvent(pointer("pointerdown", 401, 200));
      wrapper.dispatchEvent(pointer("pointerup", 401, 200));
    }

    expect(Engine.settings.activeTool).toBe("trace");
    expect(Engine.selectedPathForHandles).toBe(back);
  });

  it("points: the line whose points are shown stays shown through a step in the history and a save", () => {
    new scope.Layer({ name: "Piece 1" });
    const line = new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "black" });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(line);

    // A press on a point records a step first, in case it moves.
    Engine.pushHistory();
    expect(Engine.selectedPathForHandles).toBe(line);
    // An autosave.
    Engine.exportSVG();
    expect(Engine.selectedPathForHandles).toBe(line);
  });

  it("select: a press picks the nearest line, not the one drawn on top", () => {
    new scope.Layer({ name: "Piece 1" });
    const near = new scope.Path.Line({ from: [100, 200], to: [300, 200], strokeColor: "black" });
    // Drawn after (on top), and still within reach of the pointer.
    new scope.Path.Line({ from: [100, 206], to: [300, 206], strokeColor: "black" });
    Engine.settings.activeTool = "select";

    wrapper.dispatchEvent(pointer("pointerdown", 200, 201));
    wrapper.dispatchEvent(pointer("pointerup", 200, 201));

    expect(Engine.getPickedPath()).toBe(near);
  });

  it("text: selecting a text writes in it on the pattern, all one step", () => {
    new scope.Layer({ name: "Piece 1" });
    const text = new scope.PointText({ point: [200, 200], content: "Front", fontSize: 30, justification: "center" });
    Engine.settings.activeTool = "text";
    const at = text.bounds.center;

    wrapper.dispatchEvent(pointer("pointerdown", at.x, at.y));
    wrapper.dispatchEvent(pointer("pointerup", at.x, at.y));

    const input = wrapper.querySelector<HTMLInputElement>(".edit-text-on-pattern");
    expect(input).not.toBeNull();
    expect(input!.value).toBe("Front");
    input!.value = "Front bodice";
    input!.dispatchEvent(new Event("input"));
    input!.value = "Front bodice (cut 1)";
    input!.dispatchEvent(new Event("input"));
    expect(text.content).toBe("Front bodice (cut 1)");

    input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(wrapper.querySelector(".edit-text-on-pattern")).toBeNull();
    expect(Engine.getHistoryList()).toHaveLength(2);
  });

  it("text: a drag moves selected text without writing in it", () => {
    new scope.Layer({ name: "Piece 1" });
    const text = new scope.PointText({ point: [200, 200], content: "Front", fontSize: 30, justification: "center" });
    text.selected = true;
    Engine.settings.activeTool = "text";
    const at = text.bounds.center;

    wrapper.dispatchEvent(pointer("pointerdown", at.x, at.y));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 40, at.y));
    wrapper.dispatchEvent(pointer("pointermove", at.x + 80, at.y));
    wrapper.dispatchEvent(pointer("pointerup", at.x + 80, at.y));

    expect(wrapper.querySelector(".edit-text-on-pattern")).toBeNull();
    expect(text.bounds.center.x).toBeGreaterThan(at.x + 30);
  });

  it("a two-finger tap undoes and a three-finger tap redoes", () => {
    new scope.Layer({ name: "Piece 1" });
    Engine.pushHistory();
    new scope.Path.Line({ from: [10, 10], to: [90, 90], strokeColor: "black" });
    Engine.saveSettings();
    Engine.commitHistory();
    expect(Engine.canUndo()).toBe(true);
    const finger = (type: string, id: number, x: number) =>
      new PointerEvent(type, { clientX: x, clientY: 100, pointerId: id, pointerType: "touch", bubbles: true });
    const tap = (ids: number[]) => {
      ids.forEach((id) => wrapper.dispatchEvent(finger("pointerdown", id, id * 50)));
      // A finger shifts a little: still a tap.
      wrapper.dispatchEvent(finger("pointermove", ids[0], ids[0] * 50 + 3));
      // Each lift bubbles on to the window too. On a touch screen a lifted finger also leaves.
      ids.forEach((id) => {
        wrapper.dispatchEvent(finger("pointerup", id, id * 50));
        wrapper.dispatchEvent(finger("pointerleave", id, id * 50));
      });
    };
    tap([1, 2]);
    expect(Engine.canRedo()).toBe(true);
    tap([1, 2, 3]);
    expect(Engine.canRedo()).toBe(false);
    expect(Engine.canUndo()).toBe(true);
  });

  it("bust template: its Move button moves it, its Flip button flips it, and dragging its Turn button turns it, settling on a quarter turn", () => {
    const layer = new scope.Layer({ name: "Bodice" });
    layer.activate();
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black" });
    AlterEngine.startAlteration("bust_adjustment");
    const button = (key: string) => AlterEngine.alterState.helperGroup!.children.find((c) => c.data?.[key])!;
    expect(button("isTemplateMove")).toBeDefined();
    expect(button("isTemplateTurn")).toBeDefined();
    expect(button("isTemplateFlip")).toBeDefined();
    const t = () => AlterEngine.alterState.bustTemplate!;
    const along = () => t().waistSide.subtract(t().waistCenter);

    // Dragging Move translates the whole template by the drag delta without panning the canvas.
    const moveStart = button("isTemplateMove").bounds.center;
    const apexBeforeMove = t().apex.clone();
    const waistBeforeMove = t().waistCenter.clone();
    const panBeforeMove = Engine.settings.panX;
    wrapper.dispatchEvent(pointer("pointerdown", moveStart.x, moveStart.y));
    wrapper.dispatchEvent(pointer("pointermove", moveStart.x + 25, moveStart.y - 15));
    wrapper.dispatchEvent(pointer("pointerup", moveStart.x + 25, moveStart.y - 15));
    expect(t().apex.x - apexBeforeMove.x).toBeCloseTo(25, 3);
    expect(t().apex.y - apexBeforeMove.y).toBeCloseTo(-15, 3);
    expect(t().waistCenter.x - waistBeforeMove.x).toBeCloseTo(25, 3);
    expect(t().waistCenter.y - waistBeforeMove.y).toBeCloseTo(-15, 3);
    expect(Engine.settings.panX).toBe(panBeforeMove);

    // A tap on Flip turns the waist round the other way.
    const flip = button("isTemplateFlip").bounds.center;
    const waistBefore = along();
    wrapper.dispatchEvent(pointer("pointerdown", flip.x, flip.y));
    wrapper.dispatchEvent(pointer("pointerup", flip.x, flip.y));
    expect(along().dot(waistBefore)).toBeLessThan(0);

    // The other Flip turns it top to bottom; tapped twice, it's back where it was.
    const flipV = AlterEngine.alterState.helperGroup!.children.find((c) => c.data?.flipUpAndDown)!.bounds.center;
    const flippedAcross = along();
    for (let i = 0; i < 2; i++) {
      wrapper.dispatchEvent(pointer("pointerdown", flipV.x, flipV.y));
      wrapper.dispatchEvent(pointer("pointerup", flipV.x, flipV.y));
      if (i === 0) {
        expect(along().x).toBeCloseTo(flippedAcross.x, 3);
        expect(along().y).toBeCloseTo(-flippedAcross.y, 3);
      }
    }
    expect(along().y).toBeCloseTo(flippedAcross.y, 3);

    // Dragged round 88 degrees about the template's middle: it settles on 90.
    const centre = AlterEngine.bustTemplateArea()!.bounds.center;
    const start = button("isTemplateTurn").bounds.center;
    const end = start.rotate(88, centre);
    const before = along();
    const panBefore = Engine.settings.panX;
    wrapper.dispatchEvent(pointer("pointerdown", start.x, start.y));
    wrapper.dispatchEvent(pointer("pointermove", start.rotate(40, centre).x, start.rotate(40, centre).y));
    wrapper.dispatchEvent(pointer("pointermove", end.x, end.y));
    wrapper.dispatchEvent(pointer("pointerup", end.x, end.y));
    expect(before.getDirectedAngle(along())).toBeCloseTo(90, 3);
    // Turning isn't panning.
    expect(Engine.settings.panX).toBe(panBefore);

    // Adjusted, the template's put on: no buttons.
    AlterEngine.alterState.spreadAmount = 1;
    AlterEngine.applyBustAdjust();
    expect(AlterEngine.alterState.helperGroup!.children.some((c) => c.data?.isTemplateMove || c.data?.isTemplateTurn || c.data?.isTemplateFlip)).toBe(false);

    AlterEngine.cancelAlteration();
  });

  it.each(["princess", "princess_shoulder"] as const)("%s seam templates: each has its own Move, Turn and Flip buttons, which leave the other template alone", (style) => {
    new scope.Layer({ name: "Side front" }).activate();
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black" });
    AlterEngine.startAlteration("bust_adjustment");
    AlterEngine.setBustPatternType(style);
    const state = AlterEngine.alterState;
    const drawn = () => state.helperGroup!.children;
    const button = (key: string, second: boolean) => drawn().find((c) => c.data?.[key] && !!c.data.isSecondTemplate === second && !(key === "isTemplateFlip" && c.data.flipUpAndDown))!.bounds.center;
    const shape = (which: string) => drawn().find((c) => c.data?.princessShape === which)! as paper.Path;
    const outline = (which: string) => shape(which).segments.map((s) => s.point.clone());
    const same = (a: paper.Point[], b: paper.Point[]) => a.every((p, i) => p.getDistance(b[i]) < 0.01);
    const drag = (from: paper.Point, ...to: paper.Point[]) => {
      wrapper.dispatchEvent(pointer("pointerdown", from.x, from.y));
      for (const p of to) wrapper.dispatchEvent(pointer("pointermove", p.x, p.y));
      const last = to.at(-1) ?? from;
      wrapper.dispatchEvent(pointer("pointerup", last.x, last.y));
    };

    for (const [which, other, second] of [["side", "centre", false], ["centre", "side", true]] as const) {
      const still = outline(other);

      let before = outline(which);
      const move = button("isTemplateMove", second);
      const by = new scope.Point(25, -15);
      drag(move, move.add(by));
      expect(same(outline(which), before.map((p) => p.add(by)))).toBe(true);

      before = outline(which);
      let middle = shape(which).bounds.center;
      drag(button("isTemplateFlip", second));
      expect(same(outline(which), before.map((p) => new scope.Point(2 * middle.x - p.x, p.y)))).toBe(true);

      before = outline(which);
      middle = shape(which).bounds.center;
      const turn = button("isTemplateTurn", second);
      drag(turn, turn.rotate(40, middle), turn.rotate(88, middle));
      expect(same(outline(which), before.map((p) => p.rotate(90, middle)))).toBe(true);

      expect(same(outline(other), still)).toBe(true);
    }

    // Adjusted, the templates are put on: no buttons, even once it's zoomed.
    state.princessOverlapPx = 24;
    AlterEngine.applyBustAdjust(0, "in", "remove");
    AlterEngine.openDefinition()!.drawGuides!();
    expect(drawn().some((c) => c.data?.isTemplateMove || c.data?.isTemplateTurn || c.data?.isTemplateFlip)).toBe(false);

    AlterEngine.cancelAlteration();
  });

  it("princess seam templates: dragging one, or its marks, never turns it over, wherever it is over its piece", () => {
    const centre = new scope.Layer({ name: "Centre front" });
    new scope.Path.Rectangle({ point: [50, 50], size: [500, 500], strokeColor: "black", parent: centre });
    new scope.Layer({ name: "Side front" }).activate();
    new scope.Path.Rectangle({ point: [600, 50], size: [150, 500], strokeColor: "black" });
    AlterEngine.startAlteration("bust_adjustment");
    AlterEngine.setBustPatternType("princess");
    const state = AlterEngine.alterState;
    /** Which way round each template is drawn: its outline runs one way or the other. */
    const ways = () => ["side", "centre"].map((which) => (state.helperGroup!.children.find((c) => c.data?.princessShape === which) as paper.Path).clockwise);
    const was = ways();
    AlterEngine.choosePrincessCentreFront(centre);
    AlterEngine.refreshBustWorkflow();
    expect(ways()).toEqual(was);
    const { template, secondTemplate } = AlterEngine.openDefinition()!;
    for (const ops of [template!, secondTemplate!]) {
      for (const x of [-300, 300, 300, -300]) {
        ops.move(new scope.Point(x, 0));
        expect(ways()).toEqual(was);
        ops.settle();
        expect(ways()).toEqual(was);
      }
    }
    // Both ends of its panel seam, dragged right across the piece.
    const length = state.cfSeamTop!.y - state.cfSeamWaist!.y;
    for (const x of [60, 200, 400, 540, 300, 60]) {
      AlterEngine.updateBustHandle("cfSeamWaist", new scope.Point(x, 400));
      expect(ways()).toEqual(was);
      AlterEngine.updateBustHandle("cfSeamTop", new scope.Point(x, 400 + length));
      expect(ways()).toEqual(was);
    }
    // Its Flip button does.
    secondTemplate!.flip(false);
    expect(ways()).toEqual([was[0], !was[1]]);
    AlterEngine.cancelAlteration();
  });

  it("select: two fingers on a picked piece turn it without zooming, and one undo puts it back", () => {
    const layer = new scope.Layer({ name: "Front" });
    layer.activate();
    const rect = new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
    Engine.settings.activeTool = "select";
    Engine.resetHistory();

    // Pick the whole piece by tapping inside it.
    wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
    wrapper.dispatchEvent(pointer("pointerup", 200, 200));
    expect(Engine.isPiecePicked()).toBe(true);

    const touch = (type: string, id: number, x: number, y: number) =>
      new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, pointerType: "touch", bubbles: true });

    // Two fingers inside the piece at (150, 200) and (250, 200), twisted +45 deg around (200, 200).
    wrapper.dispatchEvent(touch("pointerdown", 1, 150, 200));
    wrapper.dispatchEvent(touch("pointerdown", 2, 250, 200));
    wrapper.dispatchEvent(touch("pointermove", 1, 165, 165));
    wrapper.dispatchEvent(touch("pointermove", 2, 235, 235));
    wrapper.dispatchEvent(touch("pointerup", 1, 165, 165));
    wrapper.dispatchEvent(touch("pointerleave", 1, 165, 165));
    wrapper.dispatchEvent(touch("pointerup", 2, 235, 235));
    wrapper.dispatchEvent(touch("pointerleave", 2, 235, 235));

    expect(Engine.settings.zoom).toBe(1);
    const turnedRect = layer.children.find((c) => c.className === "Path") as paper.Path;
    const edgeAngle = turnedRect.segments[1].point.subtract(turnedRect.segments[0].point).angle;
    expect(Math.abs(edgeAngle)).toBeGreaterThan(30);

    // One undo puts the piece back where it was before the twist.
    expect(Engine.canUndo()).toBe(true);
    Engine.undo();
    const restored = layer.children.find((c) => c.className === "Path") as paper.Path;
    expect(restored.bounds.left).toBeCloseTo(rect.bounds.left, 1);
  });

  it("select: two fingers outside the picked piece still zoom, and a two-finger tap on it still undoes", () => {
    const layer = new scope.Layer({ name: "Front" });
    layer.activate();
    new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
    Engine.resetHistory();
    Engine.pushHistory();
    new scope.Path.Line({ from: [120, 120], to: [180, 120], strokeColor: "black" });
    Engine.commitHistory();
    Engine.settings.activeTool = "select";

    wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
    wrapper.dispatchEvent(pointer("pointerup", 200, 200));
    expect(Engine.isPiecePicked()).toBe(true);

    const touch = (type: string, id: number, x: number, y: number) =>
      new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, pointerType: "touch", bubbles: true });

    // Two-finger tap inside the piece still undoes.
    wrapper.dispatchEvent(touch("pointerdown", 1, 180, 200));
    wrapper.dispatchEvent(touch("pointerdown", 2, 220, 200));
    wrapper.dispatchEvent(touch("pointerup", 1, 180, 200));
    wrapper.dispatchEvent(touch("pointerleave", 1, 180, 200));
    wrapper.dispatchEvent(touch("pointerup", 2, 220, 200));
    wrapper.dispatchEvent(touch("pointerleave", 2, 220, 200));
    expect(Engine.canRedo()).toBe(true);

    // Two fingers outside the piece still pinch-zoom.
    wrapper.dispatchEvent(touch("pointerdown", 1, 10, 10));
    wrapper.dispatchEvent(touch("pointerdown", 2, 60, 10));
    wrapper.dispatchEvent(touch("pointermove", 2, 110, 10));
    wrapper.dispatchEvent(touch("pointerup", 1, 10, 10));
    wrapper.dispatchEvent(touch("pointerleave", 1, 10, 10));
    wrapper.dispatchEvent(touch("pointerup", 2, 110, 10));
    wrapper.dispatchEvent(touch("pointerleave", 2, 110, 10));
    expect(Engine.settings.zoom).toBeGreaterThan(1);
  });

  it("pen: a double-click on a selected line adds a point there", () => {
    const layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    const path = new scope.Path.Line({ from: [100, 200], to: [300, 200], strokeColor: "black" });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(path);

    wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
    wrapper.dispatchEvent(pointer("pointerup", 200, 200));
    wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
    wrapper.dispatchEvent(pointer("pointerup", 200, 200));

    expect(Engine.activeTracePath).toBeNull();
    expect(path.segments).toHaveLength(3);
    expect(path.segments[1].point.x).toBeCloseTo(200);
    expect(path.segments[1].point.y).toBeCloseTo(200);
  });

  it("select: clicking an already-picked piece without dragging deselects it", () => {
    vi.useFakeTimers();
    try {
      const layer = new scope.Layer({ name: "Front" });
      layer.activate();
      new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
      Engine.settings.activeTool = "select";

      // First click picks the piece
      wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
      wrapper.dispatchEvent(pointer("pointerup", 200, 200));
      expect(Engine.isPiecePicked()).toBe(true);

      // Second click (after double-tap window) without dragging deselects it
      vi.advanceTimersByTime(500);
      wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
      wrapper.dispatchEvent(pointer("pointerup", 200, 200));
      expect(Engine.isPiecePicked()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("pen: two-finger pan and pinch mid-way through drawing a line does not place a point or end the line", () => {
    Engine.settings.activeTool = "trace";
    const panBefore = { x: Engine.settings.panX, y: Engine.settings.panY };
    const zoomBefore = Engine.settings.zoom;

    // Place the first point with one finger
    wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, clientY: 100, pointerId: 1, pointerType: "touch" }));
    wrapper.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 100, clientY: 100, pointerId: 1, pointerType: "touch" }));
    expect(Engine.activeTracePath).not.toBeNull();
    expect(Engine.activeTracePath!.segments.length).toBe(1);

    // Start drawing with finger 1, then put finger 2 down to pinch/pan
    wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 150, clientY: 150, pointerId: 1, pointerType: "touch" }));
    wrapper.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 250, clientY: 150, pointerId: 2, pointerType: "touch" }));
    wrapper.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 160, clientY: 180, pointerId: 1, pointerType: "touch" }));
    wrapper.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 300, clientY: 180, pointerId: 2, pointerType: "touch" }));
    wrapper.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 300, clientY: 180, pointerId: 2, pointerType: "touch" }));
    wrapper.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 160, clientY: 180, pointerId: 1, pointerType: "touch" }));

    // View panned/zoomed, but no extra point was placed and the line is still active
    expect(Engine.settings.zoom).not.toBe(zoomBefore);
    expect(Engine.settings.panY).not.toBe(panBefore.y);
    expect(Engine.activeTracePath).not.toBeNull();
    expect(Engine.activeTracePath!.segments.length).toBe(1);
  });

  describe("arrow keys move what's picked", () => {
    const press = (key: string, opts: KeyboardEventInit = {}) =>
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...opts }));

    beforeEach(() => {
      Engine.settings.activeTool = "select";
    });

    it("moves the line picked a pixel on screen, 10 with Shift", () => {
      new scope.Layer({ name: "Piece 1" });
      const line = new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "#000" });
      line.selected = true;
      press("ArrowRight");
      expect(line.firstSegment.point.x).toBeCloseTo(101);
      press("ArrowDown", { shiftKey: true });
      expect(line.firstSegment.point.y).toBeCloseTo(110);
      // Zoomed in, a pixel is less of the pattern
      Engine.settings.zoom = 4;
      press("ArrowLeft");
      expect(line.firstSegment.point.x).toBeCloseTo(100.75);
      Engine.settings.zoom = 1;
      // Each press is a step; holding one down is one step
      press("ArrowUp", { repeat: false });
      press("ArrowUp", { repeat: true });
      press("ArrowUp", { repeat: true });
      expect(line.firstSegment.point.y).toBeCloseTo(107);
      Engine.commitHistory();
      Engine.undo();
      const back = scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" && i.layer?.name === "Piece 1" })[0] as paper.Path;
      expect(back.firstSegment.point.y).toBeCloseTo(110);
    });

    it("moves the whole piece picked", () => {
      const piece = new scope.Layer({ name: "Piece 1" });
      const a = new scope.Path.Rectangle({ from: [100, 100], to: [200, 200], strokeColor: "#000" });
      const b = new scope.Path.Line({ from: [120, 150], to: [180, 150], strokeColor: "#000" });
      piece.activate();
      Engine.settings.activeLayerName = "Piece 1";
      Engine.setPiecePicked(true);
      press("ArrowLeft", { shiftKey: true });
      expect(a.bounds.left).toBeCloseTo(90);
      expect(b.bounds.left).toBeCloseTo(110);
    });

    it("moves the points picked on a line", () => {
      new scope.Layer({ name: "Piece 1" });
      const line = new scope.Path({ segments: [[100, 100], [200, 100], [300, 100]], strokeColor: "#000" });
      Engine.settings.activeTool = "trace";
      Engine.updatePathHandles(line);
      Engine.selectNodesInPath(new scope.Path.Rectangle({ from: [150, 50], to: [350, 150], insert: false }), false);
      expect(Engine.getSelectedSegmentsForHandles()).toHaveLength(2);
      press("ArrowDown");
      expect(line.segments.map((s) => Math.round(s.point.y))).toEqual([100, 101, 101]);
    });

    it("does nothing with nothing picked", () => {
      new scope.Layer({ name: "Piece 1" });
      const line = new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "#000" });
      press("ArrowRight");
      expect(line.firstSegment.point.x).toBe(100);
    });
  });

  it("pen: keeps a node selected on pointerup when a file is open", () => {
    const origFileName = state.currentFileName;
    state.currentFileName = "test.svg";
    try {
      new scope.Layer({ name: "Piece 1" });
      const path = new scope.Path({ segments: [[100, 100], [200, 100], [200, 200]], strokeColor: "#000" });
      Engine.settings.activeTool = "trace";
      Engine.settings.nodeSelectTool = "pointer";
      Engine.updatePathHandles(path);

      wrapper.dispatchEvent(pointer("pointerdown", 100, 100));
      expect(Engine.getSelectedSegmentsForHandles()).toEqual([path.segments[0]]);
      wrapper.dispatchEvent(pointer("pointerup", 100, 100));
      expect(Engine.getSelectedSegmentsForHandles()).toEqual([path.segments[0]]);

      const noop = () => {};
      const toolbar = renderEditToolbar({
        setTool: noop, undo: noop, redo: noop, flipH: noop, flipV: noop, rotate: noop,
        save: noop, refresh: noop, refreshCanvas: noop,
      });
      expect([...toolbar.querySelectorAll(".stepper-prefix")].map((p) => p.textContent)).toEqual(["X", "Y"]);
      expect(toolbar.querySelector(".control-group label")).toBeNull();
    } finally {
      state.currentFileName = origFileName;
    }
  });

  describe("a gesture the system cancels leaves nothing behind", () => {
    const touch = (type: string, id: number, x: number, y: number) =>
      new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, pointerType: "touch", bubbles: true });

    it("twist: the next two fingers off the piece zoom", () => {
      const layer = new scope.Layer({ name: "Front" });
      layer.activate();
      new scope.Path.Rectangle({ point: [100, 100], size: [200, 200], strokeColor: "black" });
      Engine.settings.activeTool = "select";
      Engine.resetHistory();
      wrapper.dispatchEvent(pointer("pointerdown", 200, 200));
      wrapper.dispatchEvent(pointer("pointerup", 200, 200));

      wrapper.dispatchEvent(touch("pointerdown", 1, 150, 200));
      wrapper.dispatchEvent(touch("pointerdown", 2, 250, 200));
      wrapper.dispatchEvent(touch("pointermove", 1, 165, 165));
      wrapper.dispatchEvent(touch("pointermove", 2, 235, 235));
      wrapper.dispatchEvent(touch("pointercancel", 1, 165, 165));
      wrapper.dispatchEvent(touch("pointercancel", 2, 235, 235));
      const outline = () => layer.children.find((c) => c.className === "Path") as paper.Path;
      const angle = () => outline().segments[1].point.subtract(outline().segments[0].point).angle;
      const turned = angle();

      wrapper.dispatchEvent(touch("pointerdown", 3, 10, 10));
      wrapper.dispatchEvent(touch("pointerdown", 4, 60, 10));
      wrapper.dispatchEvent(touch("pointermove", 4, 110, 40));
      wrapper.dispatchEvent(touch("pointerup", 3, 10, 10));
      wrapper.dispatchEvent(touch("pointerup", 4, 110, 40));
      expect(angle()).toBeCloseTo(turned);
      expect(Engine.settings.zoom).toBeGreaterThan(1);
    });

    it("adding a seam: a later drag on the line bends it, and doesn't move the point that was pressed", () => {
      const layer = new scope.Layer({ name: "Skirt" });
      layer.activate();
      Engine.settings.activeLayerName = "Skirt";
      new scope.Path.Rectangle({ point: [100, 100], size: [200, 300], strokeColor: "black" });
      AlterEngine.startAlteration("add_seam");
      const points = () => AlterEngine.alterState.seamPoints;
      const first = points()[0].point.clone();
      const middle = first.add(points()[1].point).divide(2);

      wrapper.dispatchEvent(pointer("pointerdown", first.x, first.y));
      wrapper.dispatchEvent(pointer("pointercancel", first.x, first.y));

      wrapper.dispatchEvent(pointer("pointerdown", middle.x, middle.y));
      wrapper.dispatchEvent(pointer("pointermove", middle.x, middle.y + 20));
      wrapper.dispatchEvent(pointer("pointerup", middle.x, middle.y + 20));
      expect(points()[0].point.x).toBeCloseTo(first.x);
      expect(points()[0].point.y).toBeCloseTo(first.y);
      AlterEngine.cancelAlteration();
      scope.project.clear();
    });

    it("a press that would have selected: a later Space-click doesn't select", () => {
      new scope.Layer({ name: "Piece 1" });
      const line = new scope.Path.Line({ from: [100, 100], to: [300, 100], strokeColor: "black" });
      Engine.settings.activeTool = "select";

      wrapper.dispatchEvent(pointer("pointerdown", 200, 100));
      wrapper.dispatchEvent(pointer("pointercancel", 200, 100));
      window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " " }));
      wrapper.dispatchEvent(pointer("pointerdown", 500, 500));
      wrapper.dispatchEvent(pointer("pointerup", 500, 500));
      window.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " " }));
      expect(line.selected).toBe(false);
    });

    it("resizing text: the next text still gets its size", () => {
      new scope.Layer({ name: "Piece 1" });
      Engine.settings.activeTool = "select";
      Engine.settings.textSize = 40;
      const text = new scope.PointText({ point: [200, 200], content: "Front", fontSize: 40, fillColor: "black" });
      text.selected = true;
      Engine.updateLayoutSelectionBoxes();
      const handle = Engine.layoutSelectionGroup!.getItems({ match: (i: paper.Item) => !!i.data?.isScaleHandle })[0];
      const from = handle.bounds.center;
      const to = from.add(from.subtract(handle.data.center || handle.data.scaleOrigin || text.bounds.center));
      wrapper.dispatchEvent(pointer("pointerdown", from.x, from.y));
      wrapper.dispatchEvent(pointer("pointermove", to.x, to.y));
      wrapper.dispatchEvent(pointer("pointercancel", to.x, to.y));
      expect(Engine.settings.textSize).toBeGreaterThan(60);
    });
  });
});
