import { describe, it, expect } from "vitest";
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import { joinBoundaryPaths } from "./utils";

describe("joining broken outlines", () => {
  it("leaves each size's lines apart, however close their ends are", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 800));
    Engine.setPaperScope(scope);
    const layer = new scope.Layer({ name: "Bodice" });
    // A waist dart on each of two sizes, 17 apart at the waist.
    const darts = [0, 12].map((grade, size) => new scope.Path({
      segments: [[100 + grade, 500 + grade], [175 + grade, 100 + grade], [250 + grade, 500 + grade]],
      data: { layer: `layer-${size}` },
      parent: layer,
    }));
    joinBoundaryPaths(layer);
    expect(darts.map((d) => [d.parent === layer, d.closed, d.segments.length])).toEqual([[true, false, 3], [true, false, 3]]);
  });
});
