import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";

function setup() {
  const scope = new paper.PaperScope();
  scope.setup(new paper.Size(800, 600));
  Engine.setPaperScope(scope);
  new scope.Layer({ name: "Piece 1" }).activate();
  return scope;
}

function line(scope: paper.PaperScope, points: [number, number][], dashed = false) {
  const path = new scope.Path(points.map(([x, y]) => new scope.Point(x, y)));
  path.strokeColor = new scope.Color("black");
  path.strokeWidth = 1.4;
  if (dashed) path.dashArray = [2, 2];
  return path;
}

describe("seam allowance on a piece drawn as several lines", () => {
  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
  });

  it("joins the lines that go round the piece and adds allowance all round", () => {
    const scope = setup();
    // A box cut where the pages of a tiled PDF end: the ends a hair apart, some lines running backwards.
    const top = line(scope, [[100, 100], [300, 100]]);
    line(scope, [[300, 100.2], [300, 200]]);
    line(scope, [[300, 400], [300, 200.3]]);
    line(scope, [[300, 400.1], [100, 400]]);
    line(scope, [[100, 399.8], [100, 100.2]]);
    // A lengthen line across it, and a grainline.
    line(scope, [[100, 250], [300, 250]], true);
    line(scope, [[200, 150], [200, 350]]);

    const sa = Engine.applySeamAllowanceToPath(top)!;
    expect(sa.closed).toBe(true);
    const outline = Engine.resolveSeamSourcePath(sa);
    expect(outline.closed).toBe(true);
    // The page join down the right side stays a point, but the sides are still four.
    expect(outline.segments.length).toBe(5);
    expect(Engine.seamSides(outline).length).toBe(4);
    expect(top.parent).toBeNull();
    expect(outline.strokeWidth).toBeCloseTo(1.4);
    // Half an inch all round.
    expect(sa.bounds.left).toBeCloseTo(52, 0);
    expect(sa.bounds.right).toBeCloseTo(348, 0);
    expect(sa.bounds.top).toBeCloseTo(52, 0);
    expect(sa.bounds.bottom).toBeCloseTo(448, 0);
    const left = scope.project.getItems({ match: (i: paper.Item) => i.className === "Path" && !i.data?.isSeamAllowance });
    expect(left.length).toBe(3);
  });

  it("leaves a line that isn't part of an outline as it is", () => {
    const scope = setup();
    const open = line(scope, [[100, 100], [300, 100], [300, 300]]);
    line(scope, [[300, 300], [100, 300]], true);

    const sa = Engine.applySeamAllowanceToPath(open)!;
    expect(sa.closed).toBe(false);
    expect(Engine.resolveSeamSourcePath(sa)).toBe(open);
    expect(open.closed).toBe(false);
  });
});
