import { beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import { withFewerPoints } from "./thin-points";

describe("fewer points on a line to edit", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
  });

  const closed = (d: string) => {
    const path = new scope.Path(d);
    path.closed = true;
    return path;
  };
  /** Along the top of a piece: an arc from (0, 400) to (800, 400), in straight pieces. */
  const arc = (pieces: number) => Array.from({ length: pieces + 1 }, (_, i) => Math.PI * (1 - i / pieces)).map((a) => `${400 + 400 * Math.cos(a)} ${400 - 400 * Math.sin(a)}`);
  const furthest = (from: paper.Path, to: paper.Path) => Math.max(...Array.from({ length: 401 }, (_, i) => from.getPointAt((from.length * i) / 400)).map((p) => to.getNearestPoint(p).getDistance(p)));

  it("draws a curve of many short pieces with a few, and stays on it", () => {
    const path = closed(`M${arc(48).join("L")}V900H0Z`);
    const thin = withFewerPoints(scope, path)!;
    expect(path.segments).toHaveLength(51);
    expect(thin.segments.length).toBeLessThan(9);
    expect(thin.closed).toBe(true);
    expect(Math.max(furthest(path, thin), furthest(thin, path))).toBeLessThanOrEqual(1.05);
  });

  it("keeps the corners, and a long straight line straight", () => {
    const thin = withFewerPoints(scope, closed(`M${arc(48).join("L")}V900H0Z`))!;
    for (const [x, y] of [[0, 400], [800, 400], [800, 900], [0, 900]]) expect(thin.segments.some((s) => s.point.getDistance(new scope.Point(x, y)) < 1e-6)).toBe(true);
    expect(thin.curves.filter((c) => c.isStraight() && c.length > 400)).toHaveLength(3);
  });

  it("doesn't mind where the line starts", () => {
    const points = arc(48);
    const path = closed(`M${[...points.slice(20), "800 900", "0 900", ...points.slice(0, 20)].join("L")}`);
    expect(withFewerPoints(scope, path)!.segments).toHaveLength(withFewerPoints(scope, closed(`M${points.join("L")}V900H0Z`))!.segments.length);
  });

  it("leaves a line that needs all its points", () => {
    expect(withFewerPoints(scope, closed("M0 0H800V900H400V500H0Z"))).toBeNull();
  });
});
