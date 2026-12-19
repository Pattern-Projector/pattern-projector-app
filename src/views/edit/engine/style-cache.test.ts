import { describe, it, expect } from "vitest";
import paper from "paper";
import { withStyleCache } from "./style-cache";

function nestedPattern(scope: paper.PaperScope) {
  const layer = new scope.Layer({ name: "Pattern piece" });
  for (let g = 0; g < 4; g++) {
    const inner: paper.Item[] = [];
    for (let i = 0; i < 12; i++) {
      const line = new scope.Path.Line({ from: [i * 3, g * 10], to: [i * 3 + 20, g * 10 + 5] });
      // Mostly alike, some not: groups whose styles do and don't come to one value.
      line.strokeColor = new scope.Color(i % 5 === 0 ? "#ff0000" : "#000000");
      line.strokeWidth = g === 2 ? 1 + (i % 2) : 1;
      if (g === 1) line.dashArray = [4, 2];
      inner.push(line);
    }
    layer.addChild(new scope.Group([new scope.Group(inner.slice(0, 6)), new scope.Group(inner.slice(6))]));
  }
  const filled = new scope.Path.Rectangle({ point: [0, 0], size: [10, 10], fillColor: "#3366ff80" });
  layer.addChild(new scope.Group([filled]));
  return layer;
}

describe("withStyleCache", () => {
  it("saves the same SVG as without it", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(200, 200));
    nestedPattern(scope);
    const plain = scope.project.exportSVG({ asString: true, bounds: "content" });
    const cached = withStyleCache(() => scope.project.exportSVG({ asString: true, bounds: "content" }));
    expect(plain).toContain('stroke="#ff0000"');
    expect(plain).toContain('stroke-dasharray="4,2"');
    expect(cached).toBe(plain);
  });

  it("forgets what styles came to once it's done", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(200, 200));
    const a = new scope.Path.Line({ from: [0, 0], to: [10, 0], strokeColor: "#000000" });
    const b = new scope.Path.Line({ from: [0, 5], to: [10, 5], strokeColor: "#000000" });
    const group = new scope.Group([a, b]);
    withStyleCache(() => expect(group.strokeColor?.toCSS(true)).toBe("#000000"));
    b.strokeColor = new scope.Color("#ff0000");
    expect(group.strokeColor).toBeUndefined();
  });
});
