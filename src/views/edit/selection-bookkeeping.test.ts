import { describe, it, expect, beforeEach } from "vitest";
import paper from "paper";
import { installSelectionBookkeeping } from "./selection-bookkeeping";

installSelectionBookkeeping();

const listed = (project: paper.Project) => Object.values((project as unknown as { _selectionItems: Record<string, paper.Item> })._selectionItems);
const counted = (project: paper.Project) => (project as unknown as { _selectionCount: number })._selectionCount;

describe("selection bookkeeping", () => {
  let scope: paper.PaperScope;
  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new scope.Size(100, 100));
  });

  it("forgets a selected line once it's deleted", () => {
    const line = new scope.Path.Line(new scope.Point(0, 0), new scope.Point(10, 10));
    line.selected = true;
    expect(listed(scope.project)).toEqual([line]);
    line.remove();
    expect(listed(scope.project)).toEqual([]);
    expect(counted(scope.project)).toBe(0);
  });

  it("forgets what's selected inside a layer when the project is cleared (an undo)", () => {
    const group = new scope.Group([new scope.Path.Line(new scope.Point(0, 0), new scope.Point(10, 10))]);
    const inner = group.firstChild as paper.Path;
    inner.selected = true;
    scope.project.activeLayer.selected = true;
    // (Selecting the layer selects the group in it too.)
    expect(listed(scope.project).length).toBeGreaterThanOrEqual(2);
    scope.project.clear();
    expect(listed(scope.project)).toEqual([]);
    expect(counted(scope.project)).toBe(0);
  });

  it("keeps a selected line selected when it's moved to another layer", () => {
    const first = scope.project.activeLayer;
    const line = new scope.Path.Line(new scope.Point(0, 0), new scope.Point(10, 10));
    line.selected = true;
    const second = new scope.Layer();
    second.addChild(line);
    expect(line.parent).toBe(second);
    expect(scope.project.selectedItems).toEqual([line]);
    expect(counted(scope.project)).toBe(1);
    first.remove();
    expect(scope.project.selectedItems).toEqual([line]);
  });

  it("keeps a selected line selected when its layer is moved in front of another", () => {
    const back = scope.project.activeLayer;
    const line = new scope.Path.Line(new scope.Point(0, 0), new scope.Point(10, 10));
    line.selected = true;
    const front = new scope.Layer();
    back.insertAbove(front);
    expect(scope.project.layers.at(-1)).toBe(back);
    expect(scope.project.selectedItems).toEqual([line]);
    expect(counted(scope.project)).toBe(1);
  });

  it("lets a deleted line go: nothing of the project keeps hold of it", () => {
    const line = new scope.Path.Line(new scope.Point(0, 0), new scope.Point(10, 10));
    line.selected = true;
    line.remove();
    // Put back in, still selected, it's listed again.
    scope.project.activeLayer.addChild(line);
    expect(scope.project.selectedItems).toEqual([line]);
    line.selected = false;
    expect(listed(scope.project)).toEqual([]);
  });
});
