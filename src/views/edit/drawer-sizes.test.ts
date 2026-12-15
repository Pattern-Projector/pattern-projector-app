import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { state } from "@/state";
import { readPatternBlock } from "@/lib/pattern-block";
import { renderSizes } from "./drawer-sizes";

/** The drawer's button, as plainly as the tab needs it. */
const button = (_icon: string, title: string, onclick: () => void, opts: { disabled?: boolean } = {}) => {
  const b = document.createElement("button");
  b.title = title;
  b.disabled = !!opts.disabled;
  b.onclick = onclick;
  return b;
};

describe("the drawer's Sizes tab", () => {
  let scope: paper.PaperScope;
  let refreshed = 0;
  const actions = { refresh: () => refreshed++, refreshCanvas: () => {} };
  const tab = () => renderSizes(actions, button);
  const listed = () => [...tab().body[1].querySelectorAll<HTMLElement>(".edit-size")].map((row) => row.dataset.size);
  const press = (title: string, row = 0) => {
    const rows = tab().body[1].querySelectorAll<HTMLElement>(".edit-size");
    rows[row].querySelector<HTMLButtonElement>(`button[title="${title}"]`)!.click();
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    new scope.Layer({ name: "Front" });
    refreshed = 0;
  });

  afterEach(() => {
    state.currentSvg = "";
  });

  it("lists the size layers smallest first, until they're changed", () => {
    Engine.settings.patternLayers = [
      { id: "layer-0", name: "Info", visible: true },
      { id: "layer-1", name: "12", visible: true },
      { id: "layer-2", name: "10", visible: true },
    ];
    expect(listed()).toEqual(["10", "12"]);
    expect(Engine.settings.patternSizes).toBeNull();
    // Sizes from layers aren't added by line.
    expect(tab().actions).toHaveLength(0);
  });

  it("moves a size, as a step that Undo takes back", () => {
    Engine.settings.patternLayers = [
      { id: "layer-1", name: "8", visible: true },
      { id: "layer-2", name: "10", visible: true },
    ];
    Engine.resetHistory("Opened");
    press("Move down");
    expect(Engine.settings.patternSizes).toEqual([{ name: "10", layer: "layer-2" }, { name: "8", layer: "layer-1" }]);
    expect(refreshed).toBe(1);
    expect(Engine.undo()).toBe(true);
    expect(Engine.settings.patternSizes).toBeNull();
    expect(listed()).toEqual(["8", "10"]);
  });

  it("takes a size out of the list, and Reset guesses them again", () => {
    Engine.settings.patternLayers = [
      { id: "layer-1", name: "S", visible: true },
      { id: "layer-2", name: "M", visible: true },
    ];
    press("Remove");
    expect(listed()).toEqual(["M"]);
    tab().actions.find((b) => b.title === "Reset")!.click();
    expect(Engine.settings.patternSizes).toBeNull();
    expect(listed()).toEqual(["S", "M"]);
  });

  it("adds a size from a line of it selected on the pattern", () => {
    const small = new scope.Path.Line({ from: [0, 0], to: [100, 0], strokeColor: "#000", strokeWidth: 1 });
    const large = new scope.Path.Line({ from: [0, 10], to: [100, 10], strokeColor: "#000", strokeWidth: 1, dashArray: [4, 2] });
    const add = () => tab().actions.find((b) => b.title === "Add size")!.click();

    // Nothing selected: nothing added.
    add();
    expect(Engine.settings.patternSizes).toBeNull();

    small.selected = true;
    add();
    large.selected = true;
    // Two styles at once: which size is which isn't clear.
    add();
    expect(Engine.settings.patternSizes).toHaveLength(1);
    small.selected = false;
    add();
    // The same size again isn't added twice.
    add();

    const sizes = Engine.settings.patternSizes!;
    expect(sizes.map((s) => s.name)).toEqual(["Size 1", "Size 2"]);
    expect(sizes.map((s) => s.style)).toEqual([Engine.styleKeyOf(small), Engine.styleKeyOf(large)]);
    expect(sizes[0].style).not.toBe(sizes[1].style);
  });

  it("saves the sizes with the pattern, and reads them when it's opened again", async () => {
    new scope.Path.Line({ from: [0, 0], to: [100, 0], strokeColor: "#000" });
    Engine.settings.patternSizes = [{ name: "Small", style: "a" }, { name: "Large", style: "b" }];
    const saved = Engine.exportSVG();
    expect(readPatternBlock(saved)?.sizes).toEqual(Engine.settings.patternSizes);

    state.currentSvg = saved;
    await Engine.loadSettings("sizes.svg");
    expect(Engine.settings.patternSizes).toEqual([{ name: "Small", style: "a" }, { name: "Large", style: "b" }]);

    // A pattern saved before there were sizes: guessed from its layers.
    state.currentSvg = "<svg xmlns='http://www.w3.org/2000/svg'></svg>";
    await Engine.loadSettings("older.svg");
    expect(Engine.settings.patternSizes).toBeNull();
  });
});
