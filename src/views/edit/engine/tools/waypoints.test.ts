import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "../../engine";
import { toLineFrame } from "@/lib/curve-fit";

/** A square with corners at 100 and 300, drawn the way the pen leaves it (closed). */
const square = (scope: paper.PaperScope) =>
  new scope.Path({ segments: [[100, 100], [300, 100], [300, 300], [100, 300]], closed: true, strokeColor: "black" });

const onCurve = (curve: paper.Curve, p: paper.Point) => curve.getNearestPoint(p).getDistance(p);

describe("waypoints", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Piece 1" });
  });

  it("bend a line through them, leaving its ends and the other lines as they were", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 160, y: 70 });
    Engine.addWaypoint(path, 0, { x: 250, y: 80 });
    expect(path.segments).toHaveLength(4);
    expect(path.firstSegment.point.equals(new scope.Point(100, 100))).toBe(true);
    expect(onCurve(path.curves[0], new scope.Point(160, 70))).toBeLessThan(0.5);
    expect(onCurve(path.curves[0], new scope.Point(250, 80))).toBeLessThan(0.5);
    expect(path.curves[1].hasHandles()).toBe(false);
    expect(Engine.waypointLines(path).get(0)).toHaveLength(2);
  });

  it("added between two others, go between them: the line doesn't loop back to reach it", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 150, y: 60 });
    Engine.addWaypoint(path, 0, { x: 250, y: 60 });
    // Grabbed on the line between the two, and pulled up.
    const grabbed = path.curves[0].getNearestPoint(new scope.Point(200, 50));
    const ref = Engine.addWaypoint(path, 0, { x: 200, y: 40 }, grabbed);
    expect(ref.index).toBe(1);
    expect(Engine.waypointLines(path).get(0)!.map((p) => p.x)).toEqual([150, 200, 250]);
    const curve = path.curves[0];
    for (let k = 1; k <= 40; k++) expect(curve.getPointAtTime(k / 40).x).toBeGreaterThan(curve.getPointAtTime((k - 1) / 40).x);
  });

  it("go with the line when the last is deleted, leaving it straight", () => {
    const path = square(scope);
    const ref = Engine.addWaypoint(path, 0, { x: 200, y: 60 });
    Engine.removeWaypoint(ref);
    expect(path.curves[0].hasHandles()).toBe(false);
    expect(path.data.waypoints).toBeUndefined();
  });

  it("move one, bending the line through it", () => {
    const path = square(scope);
    const ref = Engine.addWaypoint(path, 1, { x: 330, y: 200 });
    Engine.moveWaypoint(ref, { x: 350, y: 220 });
    expect(onCurve(path.curves[1], new scope.Point(350, 220))).toBeLessThan(0.5);
    expect(Engine.waypointPoint(ref)?.x).toBeCloseTo(350);
  });

  it("are kept in the pattern (and so through undo)", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 2, { x: 200, y: 340 });
    const json = path.exportJSON();
    path.remove();
    const copy = scope.project.activeLayer.importJSON(json) as paper.Path;
    expect(Engine.waypointLines(copy).get(2)?.[0].y).toBeCloseTo(340);
  });

  it("move and turn with the piece", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 200, y: 60 });
    path.rotate(90, new scope.Point(200, 200));
    path.translate(new scope.Point(50, 0));
    const p = Engine.waypointLines(path).get(0)![0];
    expect(p.x).toBeCloseTo(390);
    expect(p.y).toBeCloseTo(200);
    expect(onCurve(path.curves[0], p)).toBeLessThan(0.5);
  });

  it("stay on their line when a point's added before it", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 2, { x: 200, y: 340 });
    path.insert(1, new scope.Point(200, 100));
    expect([...Engine.waypointLines(path).keys()]).toEqual([3]);
  });

  it("are dropped when the line's handles are changed by hand", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 200, y: 60 });
    path.curves[0].handle1 = new scope.Point(30, 30);
    expect(Engine.waypointLines(path).size).toBe(0);
    expect(path.data.waypoints).toBeUndefined();
  });

  it("stay put while a corner's moved, and the line bends through them from there", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 200, y: 60 });
    const held = Engine.holdWaypoints(path);
    path.segments[1].point = new scope.Point(320, 90);
    held.refit();
    const p = Engine.waypointLines(path).get(0)![0];
    expect(p.x).toBeCloseTo(200);
    expect(p.y).toBeCloseTo(60);
    expect(onCurve(path.curves[0], p)).toBeLessThan(0.5);
  });

  it("are shown as diamonds with the line's round points, no handles, and found under the pointer", () => {
    const path = square(scope);
    path.curves[1].handle1 = new scope.Point(20, 20);
    Engine.addWaypoint(path, 0, { x: 200, y: 60 });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(path);
    const diamonds = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isWaypoint && i.opacity === 1 });
    const faint = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isWaypoint && i.opacity < 1 });
    const points = scope.project.getItems({ match: (i: paper.Item) => i.data?.handleType === "vertex" });
    expect(diamonds()).toHaveLength(1);
    // No handles; the points are round (no corners to their outline).
    expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isHandle && i.data.handleType !== "vertex" })).toHaveLength(0);
    expect(points).toHaveLength(4);
    expect((points[0] as paper.Path).segments).toHaveLength(4);
    expect((points[0] as paper.Path).segments.every((seg) => !seg.handleIn.isZero())).toBe(true);
    // The curved line with no waypoints shows two faint ones, a third and two thirds along it.
    expect(faint()).toHaveLength(2);
    expect(Engine.waypointAt(path.curves[1].getPointAtTime(1 / 3), 5)).toMatchObject({ path, curve: 1, index: 0, ghost: true });
    expect(Engine.waypointAt(new scope.Point(201, 61), 5)).toMatchObject({ path, curve: 0, index: 0 });

    // Made real, they keep the line where it was.
    const mid = path.curves[1].getPointAtTime(0.5);
    Engine.seedWaypoints(path, 1);
    expect(Engine.waypointLines(path).get(1)).toHaveLength(2);
    expect(path.curves[1].getNearestPoint(mid).getDistance(mid)).toBeLessThan(1);

    Engine.clearPathHandles();
    expect(diamonds()).toHaveLength(0);
    expect(Engine.waypointAt(new scope.Point(201, 61), 5)).toBeNull();
  });

  it("go to whichever half of a line they're on when a point's added to it", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 150, y: 80 });
    Engine.addWaypoint(path, 0, { x: 250, y: 80 }, { x: 250, y: 100 });
    const seg = Engine.splitLineAt(path, 0, 0.5);
    expect(path.segments.indexOf(seg!)).toBe(1);
    expect(Engine.waypointLines(path).get(0)?.map((p) => Math.round(p.x))).toEqual([150]);
    expect(Engine.waypointLines(path).get(1)?.map((p) => Math.round(p.x))).toEqual([250]);
  });

  it("a waypoint made a point sits where the waypoint was, and the others stay with their half", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 150, y: 80 });
    const ref = Engine.addWaypoint(path, 0, { x: 200, y: 70 }, { x: 200, y: 100 });
    Engine.addWaypoint(path, 0, { x: 250, y: 80 }, { x: 250, y: 100 });
    const seg = Engine.waypointToPoint({ ...ref, index: 1 });
    expect(path.segments).toHaveLength(5);
    expect(path.segments.indexOf(seg!)).toBe(1);
    expect(seg!.point.getDistance(new scope.Point(200, 70))).toBeLessThan(3);
    expect(Engine.waypointLines(path).get(0)?.map((p) => Math.round(p.x))).toEqual([150]);
    expect(Engine.waypointLines(path).get(1)?.map((p) => Math.round(p.x))).toEqual([250]);
  });

  it("a lone waypoint made a point leaves the line's shape as it was", () => {
    const path = square(scope);
    const ref = Engine.addWaypoint(path, 0, { x: 200, y: 60 });
    const before = path.curves[0].getPointAtTime(0.25).clone();
    const seg = Engine.waypointToPoint(ref);
    expect(path.segments).toHaveLength(5);
    expect(seg!.point.getDistance(new scope.Point(200, 60))).toBeLessThan(3);
    expect(Math.min(onCurve(path.curves[0], before), onCurve(path.curves[1], before))).toBeLessThan(1);
    expect(Engine.waypointLines(path).size).toBe(0);
  });


  describe("picked with the points", () => {
    /** A box round a spot in the pattern, for the selection. */
    const boxAround = (x0: number, y0: number, x1: number, y1: number) => {
      const box = new scope.Path.Rectangle(new scope.Point(x0, y0), new scope.Point(x1, y1));
      box.data = { isBox: true };
      return box;
    };

    beforeEach(() => {
      Engine.settings.activeTool = "node";
      Engine.setSelectedWaypoint(null);
    });

    it("are picked by a box with the points in it", () => {
      const path = square(scope);
      Engine.addWaypoint(path, 0, { x: 160, y: 70 });
      Engine.addWaypoint(path, 0, { x: 250, y: 80 }, { x: 250, y: 100 });
      Engine.updatePathHandles(path);
      Engine.selectNodesInPath(boxAround(90, 50, 200, 110));
      expect(Engine.getSelectedSegmentsForHandles()).toHaveLength(1);
      expect(Engine.getSelectedWaypoints().map((r) => r.index)).toEqual([0]);
      expect(Engine.selectedNodeCount()).toBe(2);
      Engine.selectNodesInPath(boxAround(90, 50, 320, 110));
      expect(Engine.getSelectedWaypoints()).toHaveLength(2);
    });

    it("move with the points by the steppers, and the others stay put", () => {
      const path = square(scope);
      Engine.addWaypoint(path, 0, { x: 160, y: 70 });
      Engine.addWaypoint(path, 0, { x: 250, y: 80 }, { x: 250, y: 100 });
      Engine.updatePathHandles(path);
      // The first corner and the first waypoint.
      Engine.selectNodesInPath(boxAround(90, 50, 200, 110));
      Engine.moveSelectedNodes(0, 20);
      expect(path.segments[0].point.y).toBeCloseTo(120);
      const [first, second] = Engine.waypointLines(path).get(0)!;
      expect(first.x).toBeCloseTo(160);
      expect(first.y).toBeCloseTo(90);
      expect(second.x).toBeCloseTo(250);
      expect(second.y).toBeCloseTo(80);
      expect(onCurve(path.curves[0], first)).toBeLessThan(0.5);
    });

    it("are moved alone when no point is picked, and averaged in with the points", () => {
      const path = square(scope);
      Engine.addWaypoint(path, 0, { x: 160, y: 70 });
      Engine.updatePathHandles(path);
      Engine.setSelectedWaypoint({ path, curve: 0, index: 0 });
      expect(Engine.selectedNodePositions().map((p) => [p.x, p.y])).toEqual([[160, 70]]);
      Engine.moveSelectedNodes(10, 0);
      expect(Engine.waypointLines(path).get(0)![0].x).toBeCloseTo(170);
      expect(path.segments[0].point.x).toBe(100);
    });
  });

  describe("in an SVG edited in another app (Inkscape, say)", () => {
    /** The pattern saved as an SVG, with one line's d changed as another app would change it. */
    const editElsewhere = (edit: (path: paper.Path) => void): string => {
      Object.assign(Engine.activeFabric(), { width: 10, length: 20, unit: "in" });
      const svg = Engine.exportSVG();
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      const el = [...doc.querySelectorAll("path")].find((p) => (p.getAttribute("data-paper-data") || "").includes("waypoints"));
      expect(el).toBeTruthy();
      // Edited in the file's own coordinates, so only the line's shape changes, as it would there.
      const scratch = new paper.PaperScope();
      scratch.setup(new paper.Size(10, 10));
      const path = new scratch.Path(el!.getAttribute("d")!);
      edit(path);
      el!.setAttribute("d", path.pathData);
      return new XMLSerializer().serializeToString(doc);
    };

    /** The pattern opened again, and its line. */
    const reopen = (svg: string) => {
      const opened = new paper.PaperScope();
      opened.setup(new paper.Size(800, 600));
      Engine.setPaperScope(opened);
      const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
      const item = opened.project.importSVG(prepared) as paper.Item;
      Engine.unpackImportedSvgLayers(item, "pattern.svg");
      const lines = opened.project.getItems({ match: (i: paper.Item) => i.className === "Path" && Array.isArray(i.data?.waypoints) }) as paper.Path[];
      expect(lines).toHaveLength(1);
      return lines[0];
    };

    /** Each line's handles relative to its ends: the same whatever the file's scale or offset. */
    const shape = (path: paper.Path) =>
      path.curves.map((c) => [...toLineFrame(c.point1, c.point2, c.point1.add(c.handle1)), ...toLineFrame(c.point1, c.point2, c.point2.add(c.handle2))]);
    const expectSameShape = (a: paper.Path, b: paper.Path) => {
      const sa = shape(a), sb = shape(b);
      expect(sa).toHaveLength(sb.length);
      sa.forEach((line, k) => line.forEach((v, j) => expect(v).toBeCloseTo(sb[k][j], 3)));
    };

    /** A square with waypoints on its top and bottom lines. */
    const pattern = () => {
      const path = square(scope);
      Engine.addWaypoint(path, 0, { x: 200, y: 60 });
      Engine.addWaypoint(path, 2, { x: 200, y: 340 });
      return path;
    };

    it("keep their waypoints when nothing's changed", () => {
      pattern();
      const line = reopen(editElsewhere(() => {}));
      expect([...Engine.waypointLines(line).keys()]).toEqual([0, 2]);
      for (const [k, points] of Engine.waypointLines(line)) expect(onCurve(line.curves[k], points[0])).toBeLessThan(0.5);
    });

    it("show the curve as it was edited, and a line whose handles were changed loses its waypoints", () => {
      pattern();
      let edited: paper.Path | null = null;
      const line = reopen(editElsewhere((path) => {
        path.curves[0].handle1 = path.curves[0].handle1.add(new paper.Point(15, -10));
        edited = path;
      }));
      // The curve isn't fitted again on opening: it's the one from the file.
      expectSameShape(line, edited!);
      expect([...Engine.waypointLines(line).keys()]).toEqual([2]);
      expect(onCurve(line.curves[2], Engine.waypointLines(line).get(2)![0])).toBeLessThan(0.5);
    });

    it("a line whose end was moved loses its waypoints too", () => {
      pattern();
      const line = reopen(editElsewhere((path) => {
        path.segments[1].point = path.segments[1].point.add(new paper.Point(20, 10));
      }));
      expect([...Engine.waypointLines(line).keys()]).toEqual([2]);
    });

    it("a point added on another line moves the waypoints' line along, and they stay with it", () => {
      pattern();
      let edited: paper.Path | null = null;
      const line = reopen(editElsewhere((path) => {
        path.curves[1].divideAtTime(0.5);
        edited = path;
      }));
      expectSameShape(line, edited!);
      // The bottom line was the third; it's the fourth now.
      expect([...Engine.waypointLines(line).keys()].sort()).toEqual([0, 3]);
      expect(onCurve(line.curves[3], Engine.waypointLines(line).get(3)![0])).toBeLessThan(0.5);
    });
  });
});
