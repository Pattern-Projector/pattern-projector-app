import { describe, it, expect } from "vitest";
import fs from "node:fs";
import paper from "paper";
import { patternText } from "./history";

/** What patternText stands for, the slow way: the JSON read, what's selected or hidden taken out of each item, and written again. */
function slowly(json: string): string {
  const strip = (node: unknown): unknown => {
    if (!Array.isArray(node)) return node;
    if (node.length === 2 && typeof node[0] === "string" && node[1] && typeof node[1] === "object" && !Array.isArray(node[1])) {
      const props = { ...(node[1] as Record<string, unknown>) };
      delete props.selected;
      delete props.fullySelected;
      delete props.visible;
      if (Array.isArray(props.children)) props.children = (props.children as unknown[]).filter((c) => !(Array.isArray(c) && (c[1] as any)?.data?.isHelper)).map(strip);
      return [node[0], props];
    }
    return node.map(strip);
  };
  return JSON.stringify(strip(JSON.parse(json)));
}

function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** Picks some items, and some of their points, at random. */
function selectSome(project: paper.Project, rnd: () => number) {
  project.deselectAll();
  for (const item of project.getItems({})) {
    const r = rnd();
    if (r < 0.05) item.selected = true;
    else if (r < 0.08 && item instanceof paper.Path) item.fullySelected = true;
    else if (r < 0.12 && item instanceof paper.Path && item.segments.length) item.segments[0].selected = true;
  }
}

describe("patternText", () => {
  it("is the pattern without what's selected, just as reading and writing it again gives", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(400, 400));
    const layer = new scope.Layer({ name: "Piece A" });
    layer.data = { traced: true, note: 'has "selected":true in it, {"selected":true}' };
    const a = new scope.Path.Rectangle({ point: [0, 0], size: [40, 30], strokeColor: "#000000" });
    const b = new scope.Path.Line({ from: [5, 5], to: [60, 9], strokeColor: "#ff0000" });
    const text = new scope.PointText({ point: [10, 10], content: '"selected":true' });
    const g = new scope.Group([b, new scope.Group([text])]);
    layer.addChildren([a, g]);
    const rnd = random(3);
    for (let round = 0; round < 40; round++) {
      selectSome(scope.project, rnd);
      if (round % 5 === 0) a.selected = true;
      if (round % 7 === 0) layer.selected = true;
      const json = scope.project.exportJSON({ asString: true }) as string;
      expect(patternText(json)).toBe(slowly(json));
    }
  });

  it("is the same for imported SVG patterns, with things selected", () => {
    for (const file of ["tests/fixtures/tiled-skirt.svg", "tests/fixtures/layered-pattern.svg"]) {
      const scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 800));
      scope.project.importSVG(fs.readFileSync(file, "utf8"));
      const rnd = random(11);
      for (let round = 0; round < 3; round++) {
        selectSome(scope.project, rnd);
        // These files are small enough for a random pick to miss everything.
        scope.project.getItems({ class: scope.Path })[0].selected = true;
        const json = scope.project.exportJSON({ asString: true }) as string;
        expect(json).toContain('"selected":true');
        expect(patternText(json)).toBe(slowly(json));
      }
    }
  });

  it("takes out helpers the slow way", () => {
    const scope = new paper.PaperScope();
    scope.setup(new paper.Size(200, 200));
    new scope.Path.Line({ from: [0, 0], to: [10, 0], strokeColor: "#000000" });
    const helper = new scope.Path.Line({ from: [0, 5], to: [10, 5], strokeColor: "#000000", selected: true });
    helper.data = { isHelper: true };
    const json = scope.project.exportJSON({ asString: true }) as string;
    expect(patternText(json)).toBe(slowly(json));
    expect(patternText(json)).not.toContain("isHelper");
  });
});
