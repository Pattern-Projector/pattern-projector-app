import { describe, it, expect, beforeEach, vi } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { renderEditRail } from "./toolbar";
import { canDeleteForTool, deleteForTool } from "./delete";
import { state } from "@/state";

describe("Edit view: one Delete on the rail", () => {
  let scope: paper.PaperScope;
  const actions = {
    setTool: vi.fn(), undo: vi.fn(), redo: vi.fn(),
    flipH: vi.fn(), flipV: vi.fn(), rotate: vi.fn(), toggleDrawer: vi.fn(), save: vi.fn(), refresh: vi.fn(), refreshCanvas: vi.fn(),
  };
  const railDelete = () => {
    renderEditRail(actions);
    return state.headerToolbar!.querySelector(".btn-edit-delete") as HTMLButtonElement;
  };

  beforeEach(() => {
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));
    // Laid out already (Fit on fabric used): Lay out shows the copies.
    Engine.settings.fabrics.forEach((f) => (f.laidOut = true));
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    scope.project.clear();
  });

  it("deletes what's selected in Move, and is greyed out with nothing to delete", () => {
    new scope.Layer({ name: "Front" });
    const a = new scope.Path.Rectangle({ point: [10, 10], size: [50, 50], strokeColor: "#000" });
    const b = new scope.Path.Rectangle({ point: [100, 10], size: [50, 50], strokeColor: "#000" });
    Engine.settings.activeTool = "select";
    expect(railDelete().disabled).toBe(true);

    a.selected = true;
    const button = railDelete();
    expect(button.disabled).toBe(false);
    button.click();
    expect(a.parent).toBeNull();
    expect(b.parent).not.toBeNull();
    expect(actions.refresh).toHaveBeenCalled();
    expect(railDelete().disabled).toBe(true);
  });

  it("deletes the notch picked with the notch tool, and only that", () => {
    new scope.Layer({ name: "Front" });
    const outline = new scope.Path.Rectangle({ point: [10, 10], size: [50, 50], strokeColor: "#000" });
    const notch = new scope.Group({ data: { isNotch: true, notchType: 1 } });
    notch.addChild(new scope.Path({ segments: [[30, 10], [33, 24], [36, 10]], closed: true, data: { isNotch: true } }));
    Engine.settings.activeTool = "notch";
    expect(railDelete().disabled).toBe(true);

    Engine.setActiveNotch(Engine.notchOf(notch.firstChild));
    expect(Engine.getActiveNotch()).toBe(notch);
    railDelete().click();
    expect(notch.parent).toBeNull();
    expect(outline.parent).not.toBeNull();
    expect(Engine.getActiveNotch()).toBeNull();
    expect(railDelete().disabled).toBe(true);
  });

  it("deletes the piece in Lay out (not one of its copies)", () => {
    const front = new scope.Layer({ name: "Front", data: { cutInfo: { count: 2, raw: "" } } });
    new scope.Path.Rectangle({ point: [10, 10], size: [50, 80], strokeColor: "#000" });
    new scope.Layer({ name: "Back" });
    new scope.Path.Rectangle({ point: [100, 10], size: [50, 80], strokeColor: "#000" });
    Engine.settings.activeTool = "layout";
    Engine.syncLayoutCopies();

    // In Lay out, the rail keeps Delete and highlights the Layout tool.
    renderEditRail(actions);
    expect(state.headerToolbar!.querySelector(".btn-edit-delete")).not.toBeNull();
    expect(state.headerToolbar!.querySelector(".btn-edit-layout")?.classList.contains("active")).toBe(true);

    // A copy picked: nothing to delete; the piece itself: deletes it and its copies.
    const pick = (layer: paper.Layer) => {
      layer.activate();
      Engine.settings.activeLayerName = layer.name;
    };
    pick(scope.project.layers.find((l) => Engine.isLayoutCopy(l))!);
    expect(canDeleteForTool()).toBe(false);

    pick(front);
    expect(canDeleteForTool()).toBe(true);
    expect(deleteForTool()).toBe(true);
    expect(Engine.getPatternLayers().map((l) => l.name)).toEqual(["Back"]);
    // Its mirrored copy went with it
    expect(scope.project.layers.some((l) => Engine.isLayoutCopy(l) && l.data.layoutCopyOf === "Front")).toBe(false);
  });
});
