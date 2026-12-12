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

  it("are shown as circles with the line's square points, no handles, and found under the pointer", () => {
    const path = square(scope);
    path.curves[1].handle1 = new scope.Point(20, 20);
    Engine.addWaypoint(path, 0, { x: 200, y: 60 });
    Engine.settings.activeTool = "trace";
    Engine.updatePathHandles(path);
    const circles = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isWaypoint && i.opacity === 1 });
    const faint = () => scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isWaypoint && i.opacity < 1 });
    const points = scope.project.getItems({ match: (i: paper.Item) => i.data?.handleType === "vertex" });
    /** A circle's outline has no straight stretch: every point of it has both handles. */
    const isRound = (item: paper.Item) => (item as paper.Path).segments.every((seg) => !seg.handleIn.isZero() && !seg.handleOut.isZero());
    expect(circles()).toHaveLength(1);
    expect(isRound(circles()[0])).toBe(true);
    // No handles; the points are squares (straight sides, rounded corners).
    expect(scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isHandle && i.data.handleType !== "vertex" })).toHaveLength(0);
    expect(points).toHaveLength(4);
    expect(isRound(points[0])).toBe(false);
    expect(points[0].bounds.width).toBeCloseTo(points[0].bounds.height);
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
    expect(circles()).toHaveLength(0);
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

  it("dragged past the one next to it, changes places with it, and the line doesn't double back", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 150, y: 80 });
    Engine.addWaypoint(path, 0, { x: 250, y: 80 }, { x: 250, y: 100 });
    Engine.setSelectedWaypoint({ path, curve: 0, index: 1 });
    let ref: Engine.WaypointRef = { path, curve: 0, index: 0 };
    for (const x of [170, 200, 230, 270]) ref = Engine.moveWaypoint(ref, { x, y: 70 });
    expect(ref.index).toBe(1);
    expect(Engine.waypointLines(path).get(0)!.map((p) => Math.round(p.x))).toEqual([250, 270]);
    // The one that was picked is still picked, though it's first now.
    expect(Engine.getSelectedWaypoint()).toMatchObject({ index: 0 });
    // Left to right along the top, never back.
    const xs = Engine.lineCurves(path, path.curves[0]).flatMap((c) => [0, 0.25, 0.5, 0.75].map((t) => c.getPointAtTime(t).x));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it("the one nearest the pointer is found, when two are in reach", () => {
    const path = square(scope);
    Engine.addWaypoint(path, 0, { x: 170, y: 80 });
    Engine.addWaypoint(path, 0, { x: 230, y: 80 }, { x: 230, y: 100 });
    Engine.settings.activeTool = "node";
    Engine.updatePathHandles(path);
    expect(Engine.waypointAt(new scope.Point(205, 80), 40)).toMatchObject({ path, curve: 0, index: 1 });
    expect(Engine.waypointAt(new scope.Point(195, 80), 40)).toMatchObject({ path, curve: 0, index: 0 });
    Engine.clearPathHandles();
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

  describe("a line that takes more than one cubic", () => {
    /** Waypoints that wave up and down along the top: more than one cubic can follow. */
    const wave = [{ x: 130, y: 70 }, { x: 160, y: 125 }, { x: 190, y: 70 }, { x: 220, y: 125 }, { x: 250, y: 70 }, { x: 280, y: 110 }];
    const wavy = () => {
      const path = square(scope);
      wave.forEach((p) => Engine.addWaypoint(path, 0, p, { x: p.x, y: 100 }));
      return path;
    };
    /** How far a point is from the line starting at curve `start` (all its cubics). */
    const offLine = (path: paper.Path, start: number, p: paper.Point | { x: number; y: number }) => {
      const pt = new scope.Point(p.x, p.y);
      const curves = Engine.lineCurves(path, path.curves[start]);
      return Math.min(...curves.map((c) => onCurve(c, pt)));
    };

    it("is made of cubics between points the user didn't place, which aren't the user's points", () => {
      const path = wavy();
      expect(path.segments.length).toBeGreaterThan(4);
      expect(Engine.userSegments(path).map((s) => [s.point.x, s.point.y])).toEqual([[100, 100], [300, 100], [300, 300], [100, 300]]);
      expect([...Engine.waypointLines(path).keys()]).toEqual([0]);
      expect(Engine.lineCurves(path, path.curves[0]).length).toBe(path.segments.length - 3);
      for (const p of wave) expect(offLine(path, 0, p)).toBeLessThanOrEqual(2.01);
    });

    it("is kept apart from one-cubic lines, which are kept as they always were", () => {
      const path = wavy();
      Engine.addWaypoint(path, path.curves.length - 2, { x: 200, y: 330 });
      expect(path.data.waypointRuns).toHaveLength(1);
      expect(path.data.waypointRuns[0].n).toBeGreaterThan(1);
      expect(path.data.waypoints).toHaveLength(1);
      expect(Object.keys(path.data.waypoints[0]).sort()).toEqual(["h", "i", "p"]);
      expect(path.data.waypoints[0].h).toHaveLength(4);
    });

    it("an older version, which only reads waypoints, leaves the line as it is and puts its waypoints on no other", () => {
      const path = wavy();
      const before = path.pathData;
      path.data = { ...path.data };
      delete path.data.waypointRuns;
      expect(Engine.waypointLines(path).size).toBe(0);
      expect(path.pathData).toBe(before);
    });

    it("a line after it keeps its waypoints as it becomes more or fewer cubics", () => {
      const path = square(scope);
      Engine.addWaypoint(path, 2, { x: 200, y: 340 });
      wave.forEach((p) => Engine.addWaypoint(path, 0, p, { x: p.x, y: 100 }));
      const bottom = [...Engine.waypointLines(path).keys()][1];
      expect(bottom).toBe(Engine.lineCurves(path, path.curves[0]).length + 1);
      expect(offLine(path, bottom, { x: 200, y: 340 })).toBeLessThan(0.5);
      // Straighter again: fewer cubics, and the bottom line's still found.
      for (let k = wave.length - 1; k >= 1; k--) Engine.removeWaypoint({ path, curve: 0, index: k });
      const lines = [...Engine.waypointLines(path).keys()];
      expect(lines).toHaveLength(2);
      expect(offLine(path, lines[1], { x: 200, y: 340 })).toBeLessThan(0.5);
    });

    it("waypoints picked on a later line stay picked as an earlier line changes", () => {
      const path = square(scope);
      Engine.addWaypoint(path, 2, { x: 200, y: 340 });
      Engine.setSelectedWaypoint({ path, curve: 2, index: 0 });
      wave.forEach((p) => Engine.addWaypoint(path, 0, p, { x: p.x, y: 100 }));
      const picked = Engine.getSelectedWaypoint();
      expect(picked).not.toBeNull();
      expect(Engine.waypointPoint(picked!)!.y).toBeCloseTo(340);
    });

    it("dragging a corner makes it again through its waypoints at each step", () => {
      const path = wavy();
      const corner = Engine.userSegments(path)[1];
      const held = Engine.holdWaypoints(path);
      for (const x of [310, 330, 350, 320]) {
        corner.point = new scope.Point(x, 90);
        held.refit();
        expect(Engine.userSegments(path)).toHaveLength(4);
        for (const p of wave) expect(offLine(path, 0, p)).toBeLessThanOrEqual(2.01);
      }
      expect(Engine.userSegments(path)[1].point.x).toBe(320);
    });

    it("a point added on it keeps its shape, and its waypoints go to whichever half they're on", () => {
      const path = wavy();
      const before = [0.2, 0.5, 0.8].map((t) => path.curves[0].getPointAtTime(t));
      const mid = path.getNearestLocation(new scope.Point(205, 98));
      const seg = Engine.splitLineAt(path, mid.curve.index, mid.time);
      expect(seg).not.toBeNull();
      expect(Engine.userSegments(path)).toHaveLength(5);
      expect(Engine.userSegments(path)).toContain(seg);
      const lines = Engine.waypointLines(path);
      expect([...lines.values()].map((p) => p.length).reduce((a, b) => a + b, 0)).toBe(wave.length);
      for (const p of before) expect(path.getNearestPoint(p).getDistance(p)).toBeLessThan(0.01);
    });

    it("a waypoint made a point is the user's, and the line's shape is kept", () => {
      const path = wavy();
      const seg = Engine.waypointToPoint({ path, curve: 0, index: 2 });
      expect(seg).not.toBeNull();
      expect(seg!.point.getDistance(new scope.Point(190, 70))).toBeLessThan(2.01);
      expect(Engine.userSegments(path)).toHaveLength(5);
      const counts = [...Engine.waypointLines(path).values()].map((p) => p.length);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(wave.length - 1);
    });

    it("deleting the point between two lines with waypoints makes one line through them all", () => {
      const path = square(scope);
      Engine.addWaypoint(path, 0, { x: 200, y: 70 });
      Engine.addWaypoint(path, 1, { x: 330, y: 200 });
      Engine.deletePoints(path, [Engine.userSegments(path)[1]]);
      expect(Engine.userSegments(path)).toHaveLength(3);
      const lines = Engine.waypointLines(path);
      expect([...lines.keys()]).toEqual([0]);
      expect(lines.get(0)).toHaveLength(2);
      expect(offLine(path, 0, { x: 200, y: 70 })).toBeLessThanOrEqual(2.01);
      expect(offLine(path, 0, { x: 330, y: 200 })).toBeLessThanOrEqual(2.01);
    });

    it("an allowance set on its side covers all its cubics, and the sides after it keep theirs", () => {
      const path = square(scope);
      path.data = { segmentOverrides: { 0: 1, 2: 0.25 } };
      wave.forEach((p) => Engine.addWaypoint(path, 0, p, { x: p.x, y: 100 }));
      const n = Engine.lineCurves(path, path.curves[0]).length;
      const overrides = path.data.segmentOverrides;
      for (let k = 0; k < n; k++) expect(overrides[k]).toBe(1);
      expect(overrides[n + 1]).toBe(0.25);
      expect(Object.keys(overrides)).toHaveLength(n + 1);
    });

    it("are saved with the pattern and come back the same", () => {
      Object.assign(Engine.activeFabric(), { width: 10, length: 20, unit: "in" });
      const path = wavy();
      const count = path.segments.length;
      const svg = Engine.exportSVG();
      const opened = new paper.PaperScope();
      opened.setup(new paper.Size(800, 600));
      Engine.setPaperScope(opened);
      const { svg: prepared } = Engine.prepareSvgForPaperImport(svg);
      Engine.unpackImportedSvgLayers(opened.project.importSVG(prepared) as paper.Item, "pattern.svg");
      const line = opened.project.getItems({ match: (i: paper.Item) => Array.isArray(i.data?.waypointRuns) })[0] as paper.Path;
      expect(line.segments).toHaveLength(count);
      expect(Engine.userSegments(line)).toHaveLength(4);
      expect(Engine.waypointLines(line).get(0)).toHaveLength(wave.length);
    });
  });
});
