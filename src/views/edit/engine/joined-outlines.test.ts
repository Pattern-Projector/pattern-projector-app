import { beforeEach, describe, expect, it } from "vitest";
import paper from "paper";
import { separateJoinedOutlines } from "./joined-outlines";

describe("outlines joined into one line", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
  });

  const line = (points: number[][], props: object = {}) => new scope.Path({ segments: points, strokeColor: "#000000", strokeWidth: 2, data: { styleGroupId: "a" }, ...props });
  /** A square from the corner at (0, 0), back to it. */
  const loop = (side: number) => [[0, 0], [side, 0], [side, side], [0, side], [0, 0]];
  const parts = () => {
    separateJoinedOutlines(scope.project.activeLayer);
    return scope.project.activeLayer.children as paper.Path[];
  };

  it("are taken apart where the line comes back to its start", () => {
    line([...loop(400), ...loop(360).slice(1)]);
    const top = line([[500, 0], [900, 0]]);
    expect(parts().map((p) => [p.bounds.width, p.segments.length])).toEqual([[400, 5], [360, 5], [400, 2]]);
    expect(parts().slice(0, 2).every((p) => p.strokeWidth === 2 && p.data.styleGroupId === "a")).toBe(true);
    expect(parts()[2]).toBe(top);
  });

  it("are taken apart when the last is closed without coming back", () => {
    line([...loop(400), ...loop(360).slice(1, -1)], { closed: true });
    expect(parts().map((p) => p.length)).toEqual([1600, 1440]);
  });

  it("are left alone when it's one outline, a figure of eight, or too small", () => {
    line(loop(400));
    line([...loop(400), [-400, 0], [-400, -400], [0, -400], [0, 0]]);
    line([...loop(20), ...loop(18).slice(1)]);
    line([...loop(400), [360, 0], [360, 360]]);
    expect(parts()).toHaveLength(4);
  });
});
