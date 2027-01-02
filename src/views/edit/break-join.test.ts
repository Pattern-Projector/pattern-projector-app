import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import * as Engine from "./engine";
import { getCutOutlines } from "./engine/layout";
import { closedOutlines, joinedOutline } from "./alter/utils";
import { renderEditToolbar, type EditActions } from "./toolbar";
import { state } from "@/state";

describe("breaking a line, and joining two", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let layer: paper.Layer;
  let cleanup: () => void;

  const send = (type: string, x: number, y: number) =>
    wrapper.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", bubbles: true }));
  const drag = (from: [number, number], to: [number, number]) => {
    send("pointerdown", ...from);
    send("pointermove", (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
    send("pointermove", ...to);
    send("pointerup", ...to);
  };
  const line = (points: [number, number][], opts: object = {}, parent: paper.Item = layer) =>
    new scope.Path({ segments: points, strokeColor: "black", parent, ...opts });
  const square = (opts: object = {}) => line([[100, 100], [300, 100], [300, 300], [100, 300]], { closed: true, ...opts });
  const show = (path: paper.Path, ...picked: number[]) => {
    Engine.saveSettings();
    Engine.resetHistory();
    Engine.setSelectedSegmentsForHandles(picked.map((k) => path.segments[k]));
    Engine.updatePathHandles(path);
  };
  const theLines = () =>
    scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isHelper && !i.parent?.data?.isHelper }) as paper.Path[];
  const at = (path: paper.Path) => path.segments.map((s) => [Math.round(s.point.x), Math.round(s.point.y)]);
  const steps = () => Engine.getHistoryList().length;
  /** Places along lines, to tell if their shape has changed. */
  const spots = (...lines: paper.Path[]) => lines.flatMap((l) => [0.1, 0.37, 0.5, 0.81].map((t) => l.localToGlobal(l.getPointAt(l.length * t))));
  const farthest = (points: paper.Point[], lines: paper.Path[]) =>
    Math.max(...points.map((p) => Math.min(...lines.map((l) => l.localToGlobal(l.getNearestPoint(l.globalToLocal(p))).getDistance(p)))));
  const waypoints = (path: paper.Path): [number, number[][]][] =>
    [...Engine.waypointLines(path)].map(([k, points]) => [k, points.map((p) => [Math.round(p.x), Math.round(p.y)])]);

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    Engine.setActiveTracePath(null);
    Engine.setSelectedWaypoint(null);
    Engine.setSelectMore(false);
    Engine.clearPathHandles();
    Engine.settings.zoom = 1;
    Engine.settings.activeTool = "node";
    layer = new scope.Layer({ name: "Piece 1" });
    layer.activate();
    Engine.settings.activeLayerName = "Piece 1";
    state.currentFileName = "test.svg";
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {} });
  });

  afterEach(() => {
    cleanup();
    wrapper.remove();
    document.querySelectorAll(".toast").forEach((toast) => toast.remove());
    state.currentFileName = "";
    vi.restoreAllMocks();
    scope.project.clear();
  });

  describe("breaking", () => {
    it("opens a closed line at the point, with its end picked, as one step", () => {
      const path = square();
      show(path, 2);
      expect(Engine.breakAtSelectedNodes()).toEqual({ several: false, wasCuttingLine: false });
      Engine.saveSettings();
      Engine.commitHistory();
      expect(path.closed).toBe(false);
      expect(at(path)).toEqual([[300, 300], [100, 300], [100, 100], [300, 100], [300, 300]]);
      expect(Engine.getSelectedSegmentsForHandles()).toEqual([path.lastSegment]);
      expect(steps()).toBe(2);
      Engine.undo();
      expect(theLines().map((l) => [l.closed, l.segments.length])).toEqual([[true, 4]]);
    });

    it("the end picked is the one a drag moves, and letting go on the other end closes it again", () => {
      const path = square();
      show(path, 2);
      Engine.breakAtSelectedNodes();
      drag([300, 300], [400, 350]);
      expect(at(path)[0]).toEqual([300, 300]);
      expect(at(path)[4]).toEqual([400, 350]);
      drag([400, 350], [302, 301]);
      expect(path.closed).toBe(true);
      expect(path.segments).toHaveLength(4);
    });

    it("makes two lines of an open one, alike, in the same piece", () => {
      const path = line([[100, 100], [200, 100], [300, 200]], { strokeWidth: 3, data: { layer: "size-8" } });
      show(path, 1);
      expect(Engine.breakAtSelectedNodes()?.several).toBe(true);
      expect(theLines().map(at)).toEqual([[[100, 100], [200, 100]], [[200, 100], [300, 200]]]);
      for (const l of theLines()) expect([l.strokeWidth, l.data.layer, l.layer.name]).toEqual([3, "size-8", "Piece 1"]);
    });

    it("does nothing at the end of an open line", () => {
      show(line([[100, 100], [200, 100], [300, 200]]), 0, 2);
      expect(Engine.breakState()).toBe("disabled");
      expect(Engine.breakAtSelectedNodes()).toBeNull();
      expect(steps()).toBe(1);
    });

    it("at two corners takes out the stretch between them", () => {
      show(square(), 2, 3);
      Engine.breakAtSelectedNodes();
      expect(theLines().map(at).sort((a, b) => a.length - b.length)).toEqual([
        [[300, 300], [100, 300]],
        [[100, 300], [100, 100], [300, 100], [300, 300]],
      ]);
    });

    it("at every corner makes a line of each side", () => {
      show(square(), 3, 0, 2, 1);
      Engine.breakAtSelectedNodes();
      expect(theLines().map((l) => [l.closed, l.segments.length])).toEqual(Array(4).fill([false, 2]));
    });

    it("breaks a line of a compound shape, leaving the rest", () => {
      const shape = new scope.CompoundPath({ parent: layer, strokeColor: "black" });
      const outer = square();
      const inner = line([[150, 150], [200, 150], [200, 200]], { closed: true });
      shape.addChildren([outer, inner]);
      show(outer, 0, 1);
      Engine.breakAtSelectedNodes();
      expect(shape.children).toHaveLength(3);
      expect(inner.closed).toBe(true);
    });

    it("keeps the shape, and each part's waypoints", () => {
      const path = line([[100, 300], [300, 300], [500, 300], [700, 300]]);
      Engine.addWaypoint(path, 0, { x: 200, y: 240 });
      Engine.addWaypoint(path, path.curves.length - 1, { x: 580, y: 250 });
      Engine.addWaypoint(path, path.curves.length - 1, { x: 640, y: 380 });
      const before = spots(path);
      const middle = Engine.userSegments(path)[1];
      show(path, middle.index);
      Engine.breakAtSelectedNodes();
      const [a, b] = theLines();
      expect(farthest(before, [a, b])).toBeLessThan(0.01);
      expect(waypoints(a)).toEqual([[0, [[200, 240]]]]);
      expect(waypoints(b)).toEqual([[1, [[580, 250], [640, 380]]]]);
    });

    it("keeps a closed line's waypoints and side seam allowances on their sides", () => {
      const path = square({ data: { segmentOverrides: { 0: 1, 3: 2 } } });
      Engine.addWaypoint(path, 0, { x: 200, y: 60 });
      show(path, 2);
      Engine.breakAtSelectedNodes();
      expect(waypoints(path)).toEqual([[2, [[200, 60]]]]);
      expect(path.data.segmentOverrides).toEqual({ 2: 1, 1: 2 });
    });

    it("breaks at the waypoints picked, the others kept", () => {
      const path = line([[100, 300], [700, 300]]);
      Engine.addWaypoint(path, 0, { x: 250, y: 200 });
      Engine.addWaypoint(path, 0, { x: 400, y: 260 });
      Engine.addWaypoint(path, 0, { x: 550, y: 380 });
      const before = spots(path);
      show(path);
      Engine.setSelectedWaypoints([{ path, curve: 0, index: 0 }, { path, curve: 0, index: 2 }]);
      expect(Engine.breakState()).toBe("ready");
      Engine.breakAtSelectedNodes();
      const lines = theLines();
      expect(lines).toHaveLength(3);
      expect(farthest(before, lines)).toBeLessThan(0.05);
      expect(lines.flatMap(waypoints).flatMap(([, points]) => points)).toContainEqual([400, 260]);
    });

    it("isn't there for a grainline, or with no point picked", () => {
      const group = new scope.Group({ parent: layer, data: { isGrainline: true } });
      show(line([[100, 100], [100, 300]], {}, group), 0);
      expect(Engine.breakState()).toBe("hidden");
      show(square());
      expect(Engine.breakState()).toBe("hidden");
    });

    it("leaves the seam allowance round a line broken in two as a line of its own", () => {
      const path = square();
      const seam = Engine.applySeamAllowanceToPath(path)!;
      show(path, 0, 1);
      Engine.breakAtSelectedNodes();
      expect(seam.isInserted()).toBe(true);
      for (const l of theLines()) expect([l.data.seamLinkId, l.data.isSeamAllowance]).toEqual([undefined, undefined]);
    });
  });

  describe("a cutting line", () => {
    const area = (paths: paper.Path[]) => paths.map((p) => Math.round(Math.abs(p.area)));
    /** What it's cut on, without the points shown over it. */
    const cut = () => {
      Engine.clearPathHandles();
      return area(getCutOutlines(layer).map(({ path }) => path));
    };

    it("opened, is still the one the piece is cut on, and alterations find it", () => {
      const path = square({ data: { isCuttingLine: true } });
      show(path, 2);
      expect(Engine.breakAtSelectedNodes()?.wasCuttingLine).toBe(false);
      expect(path.data.isCuttingLine).toBe(true);
      expect(cut()).toEqual([40000]);
      expect(area([joinedOutline(theLines())!.outline])).toEqual([40000]);
    });

    it("in parts, is worked out again from them, and says so", () => {
      show(square({ data: { isCuttingLine: true } }), 2, 3);
      expect(Engine.breakAtSelectedNodes()?.wasCuttingLine).toBe(true);
      expect(theLines().some((l) => l.data.isCuttingLine)).toBe(false);
      expect(cut()).toEqual([40000]);
      expect(area([joinedOutline(theLines())!.outline])).toEqual([40000]);
    });

    it("with its hem broken out and a new one joined on, is the new shape", () => {
      show(square(), 2, 3);
      Engine.breakAtSelectedNodes();
      theLines().find((l) => l.segments.length === 2)!.remove();
      const hem = line([[120, 400], [280, 400]], { data: { drawn: true } });
      show(hem);
      drag([120, 400], [101, 301]);
      const [joined] = theLines();
      show(joined);
      drag([280, 400], [299, 299]);
      expect(theLines()).toHaveLength(1);
      expect(theLines()[0].closed).toBe(true);
      expect(cut()).toEqual([40000]);
      expect(area(closedOutlines(layer) as paper.Path[])).toEqual([40000]);
    });
  });

  describe("joining", () => {
    // Each end of one onto each end of the other.
    for (const [ontoStart, fromStart] of [[true, true], [true, false], [false, true], [false, false]]) {
      it(`joins at the ${ontoStart ? "start" : "end"} of a line, by the other's ${fromStart ? "start" : "end"}`, () => {
        const onto = line([[100, 100], [200, 100], [300, 100]], { strokeWidth: 3 });
        const other = line([[150, 400], [300, 450], [500, 400]]);
        Engine.addWaypoint(onto, 0, { x: 150, y: 60 });
        Engine.addWaypoint(other, other.curves.length - 1, { x: 400, y: 500 });
        const from = (fromStart ? other.firstSegment : other.lastSegment).point;
        const to = (ontoStart ? onto.firstSegment : onto.lastSegment).point.clone();
        show(other);
        send("pointerdown", from.x, from.y);
        send("pointermove", 300, 250);
        send("pointermove", to.x + 2, to.y + 1);
        send("pointerup", to.x + 2, to.y + 1);
        Engine.commitHistory();

        expect(theLines()).toEqual([onto]);
        expect(onto.strokeWidth).toBe(3);
        expect(Engine.userSegments(onto)).toHaveLength(5);
        const [joint] = Engine.getSelectedSegmentsForHandles();
        expect([joint.point.x, joint.point.y]).toEqual([to.x, to.y]);
        expect(waypoints(onto).flatMap(([, points]) => points)).toEqual(expect.arrayContaining([[150, 60], [400, 500]]));
        for (const p of [[150, 60], [400, 500], [100, 100], [300, 450]]) expect(onto.getNearestPoint(new scope.Point(p[0], p[1])).getDistance(new scope.Point(p[0], p[1]))).toBeLessThan(2.1);
        expect(steps()).toBe(2);
        Engine.undo();
        expect(theLines()).toHaveLength(2);
      });
    }

    it("puts back a line that was broken, with its shape", () => {
      const path = new scope.Path({ pathData: "M100 300C150 200 250 200 300 300C350 400 450 400 500 300", strokeColor: "black", parent: layer });
      const before = spots(path);
      show(path, 1);
      Engine.breakAtSelectedNodes();
      const [a, b] = theLines();
      Engine.joinToEnd(a.lastSegment, b.firstSegment);
      expect(theLines()).toHaveLength(1);
      expect(farthest(before, theLines())).toBeLessThan(0.001);
    });

    it("closes the shape when their other ends meet too", () => {
      const a = line([[100, 100], [300, 100], [300, 300]]);
      const b = line([[100, 100], [100, 400]]);
      show(b);
      drag([100, 400], [301, 301]);
      expect(theLines()).toEqual([a]);
      expect(a.closed).toBe(true);
      expect(a.segments).toHaveLength(3);
    });

    it("works across lines moved or turned by a group", () => {
      const group = new scope.Group({ parent: layer, applyMatrix: false });
      const other = line([[0, 0], [100, 0]], {}, group);
      group.rotate(90, new scope.Point(0, 0));
      group.translate(new scope.Point(400, 200));
      const onto = line([[100, 100], [300, 100]]);
      Engine.joinToEnd(other.firstSegment, onto.lastSegment);
      expect(theLines()).toEqual([onto]);
      expect(at(onto)).toEqual([[100, 100], [300, 100], [400, 300]]);
    });

    it("leaves lines apart that aren't to be joined: another size's, a hidden one, a grainline, another piece's", () => {
      Engine.settings.patternLayers = [
        { id: "size-8", name: "8", visible: true },
        { id: "size-10", name: "10", visible: true },
        { id: "notes", name: "Notes", visible: false },
      ] as typeof Engine.settings.patternLayers;
      const path = line([[100, 300], [300, 300]], { data: { layer: "size-8" } });
      line([[500, 100], [600, 100]], { data: { layer: "size-10" } });
      line([[500, 100], [600, 120]], { data: { layer: "notes", drawn: true } });
      line([[500, 100], [500, 50]], {}, new scope.Group({ parent: layer, data: { isGrainline: true } }));
      line([[500, 100], [600, 140]], {}, new scope.Layer({ name: "Piece 2" }));
      show(path);
      drag([300, 300], [500, 100]);
      expect(theLines()).toHaveLength(5);
      expect(path.segments).toHaveLength(2);
    });

    it("joins one drawn in the app onto a size's line", () => {
      const onto = line([[500, 100], [600, 100]], { data: { layer: "size-10" } });
      show(line([[100, 300], [300, 300]], { data: { layer: "drawings", drawn: true } }));
      drag([300, 300], [502, 100]);
      expect(theLines()).toEqual([onto]);
      expect(onto.data.layer).toBe("size-10");
    });
  });

  describe("the button", () => {
    const actions = new Proxy({}, { get: () => () => {} }) as EditActions;
    const button = () => renderEditToolbar(actions).querySelector<HTMLButtonElement>(".btn-node-break");

    it("is there with a point picked, in Points and Pen, and off at a line's end", () => {
      const path = line([[100, 100], [200, 100], [300, 200]]);
      show(path);
      expect(button()).toBeNull();
      show(path, 0);
      expect(button()!.disabled).toBe(true);
      show(path, 1);
      expect(button()!.disabled).toBe(false);
      Engine.settings.activeTool = "trace";
      expect(button()!.disabled).toBe(false);
      button()!.click();
      expect(theLines()).toHaveLength(2);
    });
  });
});
