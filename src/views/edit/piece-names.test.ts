import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";

describe("Edit View: two pieces never share a name", () => {
  let scope: paper.PaperScope;

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  it("numbers a name another piece has, and leaves a free one as it is", () => {
    new scope.Layer({ name: "Front" });
    new scope.Layer({ name: "Front 2" });
    expect(Engine.uniquePieceName("Back")).toBe("Back");
    expect(Engine.uniquePieceName("Front")).toBe("Front 3");
  });

  it("renaming a piece to another's name numbers it, and keeping its own name doesn't", () => {
    new scope.Layer({ name: "Front" });
    const back = new scope.Layer({ name: "Back" });
    expect(Engine.renamePiece(back, "Front")).toBe("Front 2");
    expect(back.name).toBe("Front 2");
    expect(Engine.renamePiece(back, "Front 2")).toBe("Front 2");
  });

  it("pieces in an SVG with one name come in as two pieces", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500">
      <g data-piece="Front"><rect x="10" y="10" width="100" height="100" stroke="black" fill="none"/></g>
      <g data-piece="Front"><rect x="200" y="10" width="100" height="100" stroke="black" fill="none"/></g>
    </svg>`;
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg, []);
    const item = scope.project.importSVG(prepared);
    const layers = Engine.unpackImportedSvgLayers(item, "Pattern piece");
    expect(layers.map((l) => l.name)).toEqual(["Front", "Front 2"]);
  });

  it("a piece saved across two layers is one piece again, and a second piece with its name stays two", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" viewBox="0 0 500 500">
      <g inkscape:groupmode="layer" inkscape:label="Cut" data-layer="cut">
        <g data-piece="Front"><rect x="10" y="10" width="100" height="100" stroke="black" fill="none"/></g>
        <g data-piece="Front"><rect x="200" y="10" width="100" height="100" stroke="black" fill="none"/></g>
      </g>
      <g inkscape:groupmode="layer" inkscape:label="Stitch" data-layer="stitch">
        <g data-piece="Front"><rect x="20" y="20" width="80" height="80" stroke="black" fill="none"/></g>
        <g data-piece="Front"><rect x="210" y="20" width="80" height="80" stroke="black" fill="none"/></g>
      </g>
    </svg>`;
    const { svg: prepared } = Engine.prepareSvgForPaperImport(svg, []);
    const item = scope.project.importSVG(prepared);
    const layers = Engine.unpackImportedSvgLayers(item, "Pattern piece");
    expect(layers.map((l) => [l.name, l.children.length])).toEqual([["Front", 2], ["Front 2", 2]]);
  });
});
