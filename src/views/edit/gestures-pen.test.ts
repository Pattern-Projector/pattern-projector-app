import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { finishTextEditing } from "./text-editor";
import * as Engine from "./engine";
import { state } from "@/state";

describe("edit view gestures: pen and points", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let layer: paper.Layer;
  let cleanup: () => void;

  const send = (type: string, x: number, y: number, id = 1, pointerType = "mouse", shiftKey = false) =>
    wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, pointerType, shiftKey, bubbles: true }));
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
  /** A drag with one finger, stopped by a second, which moves so it isn't a two-finger tap. */
  const interrupted = (from: [number, number], to: [number, number]) => {
    touch("pointerdown", 1, ...from);
    touch("pointermove", 1, ...to);
    touch("pointerdown", 2, 600, 500);
    touch("pointermove", 2, 640, 500);
    touch("pointerup", 1, ...to);
    touch("pointerup", 2, 640, 500);
    Engine.commitHistory();
  };
  /** A line with its points shown. */
  const shownLine = (...points: [number, number][]) => {
    const path = new scope.Path({ segments: points, strokeColor: "black", parent: layer });
    Engine.saveSettings();
    Engine.resetHistory("Opened");
    Engine.updatePathHandles(path);
    return path;
  };
  /** Looked up again each time: undo rebuilds the pattern. */
  const theLine = () => scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !i.parent?.data?.isHelper })[0] as paper.Path;
  const at = (p: paper.Point) => [Math.round(p.x), Math.round(p.y)];
  const steps = () => Engine.getHistoryList().length;
  const previews = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isTracePreview });

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    Engine.setActiveTracePath(null);
    Engine.setPiecePicked(false);
    Engine.setPickedPath(null);
    Engine.setSelectedWaypoint(null);
    Engine.setSelectMore(false);
    Engine.clearSelectedSegmentsForHandles();
    Engine.clearPathHandles();
    Engine.clearLayoutSelectionBoxes();
    Engine.settings.zoom = 1;
    Engine.settings.activeTool = "node";
    layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    Engine.settings.activeLayerName = "Piece 1";
    state.currentFileName = "test.svg";
    Engine.resetHistory("Opened");
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {} });
  });

  afterEach(() => {
    finishTextEditing();
    cleanup();
    wrapper.remove();
    state.currentFileName = "";
    Engine.setActiveTracePath(null);
    vi.restoreAllMocks();
    scope.project.clear();
  });

  describe("dragging a point", () => {
    const line = () => shownLine([100, 200], [200, 200], [300, 200]);

    it("moves it, as one step", () => {
      const path = line();
      drag([200, 200], [200, 260]);
      Engine.commitHistory();
      expect(at(path.segments[1].point)).toEqual([200, 260]);
      expect(steps()).toBe(2);
    });

    it("cancelled, keeps the move as a step, and stops following", () => {
      const path = line();
      drag([200, 200], [200, 260], "pointercancel");
      Engine.commitHistory();
      send("pointermove", 200, 400);
      expect(at(path.segments[1].point)).toEqual([200, 260]);
      expect(steps()).toBe(2);
    });

    it("stopped by a second finger, keeps the move as a step", () => {
      line();
      interrupted([200, 200], [200, 260]);
      expect(steps()).toBe(2);
      Engine.undo();
      expect(at(theLine().segments[1].point)).toEqual([200, 200]);
    });

    it("a press that hardly moves leaves it where it was, with no step", () => {
      const path = line();
      drag([200, 200], [201, 201]);
      Engine.commitHistory();
      expect(at(path.segments[1].point)).toEqual([200, 200]);
      expect(steps()).toBe(1);
    });

    it("Shift keeps a line with two points straight", () => {
      const path = shownLine([100, 200], [300, 200]);
      send("pointerdown", 300, 200);
      send("pointermove", 300, 204, 1, "mouse", true);
      send("pointerup", 300, 204);
      expect(path.lastSegment.point.y).toBeCloseTo(200);
    });
  });

  describe("bending a line through a waypoint", () => {
    const line = () => shownLine([100, 200], [500, 200]);
    const waypoints = () => [...Engine.waypointLines(theLine()).values()].flat().map(at);

    it("a drag from the line adds one where it's let go, as one step", () => {
      line();
      drag([200, 200], [200, 260]);
      Engine.commitHistory();
      expect(waypoints()).toEqual([[200, 260]]);
      expect(steps()).toBe(2);
    });

    it("stopped before it moved, leaves the line alone", () => {
      line();
      touch("pointerdown", 1, 200, 200);
      touch("pointerdown", 2, 600, 500);
      touch("pointermove", 2, 640, 500);
      touch("pointermove", 1, 200, 260);
      touch("pointerup", 1, 200, 260);
      touch("pointerup", 2, 640, 500);
      expect(waypoints()).toEqual([]);
    });

    it("cancelled, keeps the waypoint where it got to", () => {
      line();
      drag([200, 200], [200, 260], "pointercancel");
      Engine.commitHistory();
      send("pointermove", 200, 400);
      expect(waypoints()).toEqual([[200, 260]]);
      expect(steps()).toBe(2);
    });

    it("stopped by a second finger, keeps the waypoint as a step", () => {
      line();
      interrupted([200, 200], [200, 260]);
      expect(waypoints()).toEqual([[200, 260]]);
      expect(steps()).toBe(2);
    });

    it("after a second finger stops a waypoint's drag, the next drag is its own step", () => {
      line();
      drag([200, 200], [200, 260]);
      Engine.commitHistory();
      interrupted([200, 260], [200, 290]);
      drag([200, 290], [200, 320]);
      Engine.commitHistory();
      expect(waypoints()).toEqual([[200, 320]]);
      Engine.undo();
      expect(waypoints()).toEqual([[200, 290]]);
    });

    it("a tap on a waypoint picks it, without moving it", () => {
      line();
      drag([200, 200], [200, 260]);
      Engine.commitHistory();
      Engine.setSelectedWaypoint(null);
      tap(202, 261);
      expect(Engine.getSelectedWaypoint()).not.toBeNull();
      expect(waypoints()).toEqual([[200, 260]]);
    });

    it("a drag on the line near a waypoint moves it, rather than adding another beside it", () => {
      line();
      drag([200, 200], [200, 260]);
      Engine.commitHistory();
      drag([215, 258], [215, 300]);
      expect(waypoints()).toEqual([[215, 300]]);
    });

    it("a drag from where two of a line's cubics meet bends it: that's not a point of the user's", () => {
      const path = shownLine([100, 200], [500, 200]);
      for (const [x, y] of [[160, 260], [200, 150], [240, 260], [280, 150], [320, 260], [360, 150]]) {
        Engine.addWaypoint(path, 0, { x, y }, path.getNearestPoint(new paper.Point(x, 200)));
      }
      const made = path.segments.find((seg) => !Engine.userSegments(path).includes(seg))!;
      expect(made).toBeTruthy();
      // The line's points aren't shown: the pen's on a fresh line.
      Engine.clearPathHandles();
      Engine.settings.activeTool = "trace";
      const before = Engine.waypointLines(path).get(0)!.length;
      // A pixel or two off it, as a press is.
      const from: [number, number] = [made.point.x + 1, made.point.y + 2];
      drag(from, [from[0], from[1] + 30]);
      expect(Engine.activeTracePath).toBeNull();
      expect(Engine.waypointLines(path).get(0)!.length).toBe(before + 1);
    });

    it("a drag on the line further off adds another", () => {
      line();
      drag([200, 200], [200, 260]);
      Engine.commitHistory();
      const far = theLine().getNearestPoint(new paper.Point(400, 230));
      drag([far.x, far.y], [400, 250]);
      expect(waypoints()).toHaveLength(2);
    });
  });

  describe("two-finger tap", () => {
    it("with the first finger on a point, undoes what was done before", () => {
      shownLine([100, 200], [200, 200], [300, 200]);
      drag([200, 200], [200, 260]);
      Engine.commitHistory();
      touch("pointerdown", 1, 300, 200);
      touch("pointerdown", 2, 600, 500);
      touch("pointerup", 1, 300, 200);
      touch("pointerup", 2, 600, 500);
      expect(at(theLine().segments[1].point)).toEqual([200, 200]);
    });
  });

  describe("pen: placing a point", () => {
    beforeEach(() => {
      Engine.settings.activeTool = "trace";
    });
    const end = () => at((previews().find((i) => i.className === "Path" && (i as paper.Path).segments.length === 2) as paper.Path).lastSegment.point);

    it("the dashed line follows the pointer until it's let go", () => {
      tap(100, 100);
      send("pointerdown", 400, 100);
      send("pointermove", 400, 150);
      send("pointermove", 400, 200);
      expect(end()).toEqual([400, 200]);
      expect(Engine.activeTracePath!.segments).toHaveLength(1);
      send("pointerup", 400, 200);
      expect(Engine.activeTracePath!.segments).toHaveLength(2);
    });

    it("a hovering stylus is passed over, and the line follows it once it's down", () => {
      tap(100, 100);
      const preview = () => previews().find((i) => i.className === "Path" && (i as paper.Path).segments.length === 2);
      const drawn = vi.spyOn(scope.view, "update");
      send("pointermove", 400, 150, 7, "pen");
      send("pointermove", 400, 200, 7, "pen");
      expect(preview()).toBeUndefined();
      expect(drawn).not.toHaveBeenCalled();
      send("pointerdown", 400, 200, 7, "pen");
      send("pointermove", 400, 260, 7, "pen");
      expect(end()).toEqual([400, 260]);
      send("pointerup", 400, 260, 7, "pen");
      expect(Engine.activeTracePath!.segments).toHaveLength(2);
    });

    it("a stylus is followed once a frame, and its point goes where it's lifted", () => {
      const frames: FrameRequestCallback[] = [];
      vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => frames.push(f));
      tap(100, 100);
      send("pointerdown", 400, 100, 7, "pen");
      send("pointermove", 400, 150, 7, "pen");
      send("pointermove", 400, 160, 7, "pen");
      send("pointermove", 400, 170, 7, "pen");
      expect(end()).toEqual([400, 150]);
      frames.splice(0).forEach((f) => f(0));
      expect(end()).toEqual([400, 170]);
      send("pointermove", 400, 180, 7, "pen");
      send("pointerup", 400, 185, 7, "pen");
      expect(at(Engine.activeTracePath!.lastSegment.point)).toEqual([400, 185]);
    });

    it("cancelled, places nothing", () => {
      drag([100, 100], [100, 200], "pointercancel");
      expect(Engine.activeTracePath).toBeNull();
    });

    it("switching tools before letting go places nothing", () => {
      send("pointerdown", 400, 100);
      Engine.settings.activeTool = "select";
      send("pointerup", 400, 100);
      expect(Engine.activeTracePath).toBeNull();
    });

    it("on a line, a tap shows its points and starts no line", () => {
      const path = new scope.Path.Line({ from: [100, 200], to: [500, 200], strokeColor: "black", parent: layer });
      tap(300, 200);
      expect(Engine.selectedPathForHandles).toBe(path);
      expect(Engine.activeTracePath).toBeNull();
    });
  });
});
