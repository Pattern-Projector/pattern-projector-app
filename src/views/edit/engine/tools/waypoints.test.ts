import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "../../engine";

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

});
