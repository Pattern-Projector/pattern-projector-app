import { describe, it, expect } from "vitest";
import paper from "paper";
import { mayReach } from "./hit-test";

/** A small repeatable random number generator, so a failure can be seen again. */
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe("mayReach", () => {
  it("never rules out a path paper.js's own hit test finds", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(400, 400));
    const rnd = random(7);
    let hits = 0;
    let skipped = 0;
    for (let k = 0; k < 400; k++) {
      const path = new scope.Path();
      const n = 2 + Math.floor(rnd() * 6);
      for (let i = 0; i < n; i++) {
        const pt = new scope.Point(rnd() * 300, rnd() * 300);
        const curved = rnd() < 0.6;
        path.add(new scope.Segment(pt, curved ? new scope.Point(rnd() * 80 - 40, rnd() * 80 - 40) : undefined, curved ? new scope.Point(rnd() * 80 - 40, rnd() * 80 - 40) : undefined));
      }
      path.closed = rnd() < 0.4;
      path.strokeColor = new scope.Color("#000000");
      path.strokeWidth = [0.5, 1, 6, 18][k % 4];
      path.strokeJoin = (["miter", "round", "bevel"] as const)[k % 3];
      path.miterLimit = [10, 4, 1][k % 3];
      path.strokeCap = (["butt", "square", "round"] as const)[k % 3];
      path.strokeScaling = k % 2 === 0;
      scope.view.zoom = [1, 0.066, 3, 0.25][k % 4];
      for (let j = 0; j < 60; j++) {
        const pt = new scope.Point(rnd() * 360 - 30, rnd() * 360 - 30);
        const tolerance = [0.5, 4, 12, 0][j % 4];
        const found = path.hitTestAll(pt, { stroke: true, tolerance }).length > 0;
        const may = mayReach(path, pt, tolerance);
        if (found) {
          hits++;
          expect(may, `path ${k}, point ${j}`).toBe(true);
        } else if (!may) skipped++;
      }
      path.remove();
    }
    // It did find lines, and it did save looking along most of the others.
    expect(hits).toBeGreaterThan(100);
    expect(skipped).toBeGreaterThan(1000);
  });
});
