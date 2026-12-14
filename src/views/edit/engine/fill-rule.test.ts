import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "../engine";
import { repairFillRules } from "./fill-rule";

// Written the way paper.js saves a group whose shapes differ: "none" for what they don't share.
const SAVED = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
  <g id="Pattern_piece" fill="none" fill-rule="none" stroke="none" stroke-width="none">
    <path d="M10,10 L90,10 L90,90 Z" fill="#cccccc"/>
    <path d="M100,100 L190,190" stroke="#000000"/>
  </g>
</svg>`;

describe("fill rules", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(400, 400));
  });

  const shapes = (item: paper.Item | paper.Project) => item.getItems({ class: scope.Path }) as paper.Path[];

  it("reads back a group saved with no fill rule with one a canvas can fill with", () => {
    const item = scope.project.importSVG(SAVED);
    // paper.js reads "none" as no rule: the canvas won't fill a shape with that.
    expect(shapes(item).some((p) => p.fillRule === null)).toBe(true);
    Engine.normalizeImportedStrokes(item, scope);
    expect(shapes(item).map((p) => p.fillRule)).toEqual(["nonzero", "nonzero"]);
  });

  it("keeps an even-odd rule", () => {
    const path = new scope.Path({ segments: [[0, 0], [10, 0], [10, 10]], fillColor: "red", fillRule: "evenodd" });
    repairFillRules(scope.project);
    expect(path.fillRule).toBe("evenodd");
  });

  it("repairs a step saved before the fix when it's restored", () => {
    const path = new scope.Path({ segments: [[0, 0], [10, 0], [10, 10]], fillColor: "red" });
    path.fillRule = null as unknown as string;
    const json = scope.project.exportJSON();
    scope.project.clear();
    scope.project.importJSON(json);
    expect(shapes(scope.project)[0].fillRule).toBeNull();
    repairFillRules(scope.project);
    expect(shapes(scope.project)[0].fillRule).toBe("nonzero");
  });
});
