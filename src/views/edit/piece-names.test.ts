import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import { state } from "@/state";
import * as Engine from "./engine";
import { renderEditDrawer, selectDrawerTab } from "./drawer";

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

describe("Edit View: naming a piece as it's added", () => {
  let scope: paper.PaperScope;
  const show = () => document.body.replaceChildren(renderEditDrawer({ refresh: show, refreshCanvas: () => {} }));
  const names = () => Engine.getPatternLayers().map((l) => l.name);
  const field = () => document.querySelector<HTMLInputElement>(".edit-piece-rename");
  const press = (key: string) => field()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  const addPiece = () => document.querySelector<HTMLElement>('[data-label="Add piece"]')!.click();

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(1000, 1000));
    Engine.setPaperScope(scope);
    scope.project.clear();
    Engine.resetHistory();
    // Steps are only kept for a pattern that's open.
    state.currentFileName = "naming.svg";
    const front = new scope.Layer({ name: "Front" });
    for (const y of [100, 200]) new scope.Path.Line({ from: [0, y], to: [50, y], strokeColor: "#000000", parent: front });
    selectDrawerTab("pieces");
    show();
  });

  afterEach(() => {
    document.body.replaceChildren();
    state.currentFileName = "";
    Engine.resetHistory();
    scope.project.clear();
  });

  it.each(["what's selected", "nothing selected"])("has the new piece's name in the field straight away, all of it selected (%s)", (from) => {
    if (from === "what's selected") scope.project.layers[0].lastChild.selected = true;
    addPiece();
    const added = names()[1];
    expect(document.activeElement).toBe(field());
    expect(field()!.closest<HTMLElement>(".edit-piece")!.dataset.listPiece).toBe(added);
    expect([field()!.value, field()!.selectionStart, field()!.selectionEnd]).toEqual([added, 0, added.length]);
    field()!.value = "Cuff";
    press("Enter");
    expect(names()).toEqual(["Front", "Cuff"]);
    expect(field()).toBeNull();
  });

  it.each(["Enter", "Escape", "blur"])("keeps the name it came with on %s, and one Undo takes the piece away", (how) => {
    addPiece();
    const added = names()[1];
    if (how === "blur") field()!.blur();
    else press(how);
    expect(field()).toBeNull();
    expect(names()).toEqual(["Front", added]);
    Engine.undo();
    expect(names()).toEqual(["Front"]);
  });

  it.each(["", "Cuff"])("lets the press that leaves the name do its own job (typed: '%s')", (typed) => {
    vi.useFakeTimers();
    try {
      addPiece();
      const added = names()[1];
      if (typed) field()!.value = typed;
      // What a browser does: the press takes the keyboard from the field, then comes the click.
      const button = document.querySelector<HTMLElement>('[data-label="Hide all"]')!;
      button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      field()!.blur();
      expect(button.isConnected).toBe(true);
      button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      button.click();
      vi.runAllTimers();
      expect(Engine.getPatternLayers().some((l) => Engine.isLayerVisible(l))).toBe(false);
      expect(names()).toEqual(["Front", typed || added]);
      expect(document.querySelector(`[data-list-piece="${typed || added}"]`)).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
