import { describe, it, expect, beforeEach, afterEach } from "vitest";
import paper from "paper";
import * as Engine from "./engine";
import { setupEditGestures } from "./gestures";
import { finishTextEditing } from "./text-editor";

function pointer(type: string, x: number, y: number, pointerType = "mouse") {
  return new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, pointerType, bubbles: true });
}

describe("edit view UX decisions", () => {
  let scope: paper.PaperScope;
  let wrapper: HTMLDivElement;
  let cleanup: (() => void) | null = null;

  beforeEach(() => {
    scope = new paper.PaperScope();
    scope.setup(new paper.Size(800, 600));
    Engine.setPaperScope(scope);
    Engine.setActiveTracePath(null);
    Engine.setPiecePicked(false);
    Engine.setPendingGrainlineLayerName(null);
    Engine.settings.currentTracePoints = [];
    Engine.settings.zoom = 1;
    Engine.resetHistory("Opened");
    wrapper = document.createElement("div");
    document.body.appendChild(wrapper);
    cleanup = setupEditGestures(wrapper, { updateTransform: () => {}, renderDrawings: () => {} });
  });

  afterEach(() => {
    finishTextEditing();
    cleanup?.();
    cleanup = null;
    wrapper.remove();
    Engine.setActiveTracePath(null);
    Engine.setPendingGrainlineLayerName(null);
  });

  it("closing a shape with Pen on touch creates a new piece with inside label and grainline prompt without opening keyboard", () => {
    Engine.settings.activeTool = "trace";
    const initialLayers = scope.project.layers.length;
    for (const [x, y] of [[100, 100], [300, 100], [300, 300], [100, 300], [100, 100]]) {
      wrapper.dispatchEvent(pointer("pointerdown", x, y, "touch"));
      wrapper.dispatchEvent(pointer("pointerup", x, y, "touch"));
    }
    expect(scope.project.layers.length).toBe(initialLayers + 1);
    const created = scope.project.activeLayer;
    expect(created.name).toBe("Piece 1");
    expect(wrapper.querySelector(".edit-text-on-pattern")).toBeNull();

    const label = created.getItem({ match: (i: paper.Item) => i.className === "PointText" && !!i.data?.isPieceLabel }) as paper.PointText | null;
    expect(label).not.toBeNull();
    expect(label!.content).toBe("Piece 1");
    expect(Engine.getPendingGrainlineLayerName()).toBe("Piece 1");

    // Drawing a 2-point line while prompted turns it into a grainline on that piece.
    for (const [x, y] of [[130, 130], [130, 270], [130, 270]]) {
      wrapper.dispatchEvent(pointer("pointerdown", x, y, "touch"));
      wrapper.dispatchEvent(pointer("pointerup", x, y, "touch"));
    }
    expect(Engine.getPendingGrainlineLayerName()).toBeNull();
    const grainline = created.getItem({ match: (i: paper.Item) => !!i.data?.isGrainline });
    expect(grainline).not.toBeNull();
  });

  it("closing a shape with Pen on mouse prompts to name the piece and syncs label + piece name", () => {
    Engine.settings.activeTool = "trace";
    for (const [x, y] of [[100, 100], [300, 100], [300, 300], [100, 100]]) {
      wrapper.dispatchEvent(pointer("pointerdown", x, y, "mouse"));
      wrapper.dispatchEvent(pointer("pointerup", x, y, "mouse"));
    }
    const input = wrapper.querySelector<HTMLInputElement>(".edit-text-on-pattern");
    expect(input).not.toBeNull();
    input!.value = "Bodice Front";
    input!.dispatchEvent(new Event("input"));
    input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

    expect(scope.project.activeLayer.name).toBe("Bodice Front");
    const label = scope.project.activeLayer.getItem({ match: (i: paper.Item) => !!i.data?.isPieceLabel }) as paper.PointText;
    expect(label.content).toBe("Bodice Front");

    // Renaming via Engine.renamePiece also updates the inside label.
    Engine.renamePiece(scope.project.activeLayer, "Front");
    expect(scope.project.activeLayer.name).toBe("Front");
    expect(label.content).toBe("Front");
  });

  it("duplicates a whole picked piece into a new piece", () => {
    const front = new scope.Layer({ name: "Front" });
    new scope.Path.Rectangle({ point: [100, 100], size: [100, 100], strokeColor: "black" });
    Engine.ensurePieceLabel(front, new scope.Point(150, 150));
    front.activate();
    Engine.settings.activeTool = "select";
    Engine.setPiecePicked(true);

    const dup = Engine.duplicateSelection();
    expect(dup.length).toBeGreaterThan(0);
    expect(scope.project.activeLayer.name).toBe("Front 2");
    const newLabel = scope.project.activeLayer.getItem({ match: (i: paper.Item) => !!i.data?.isPieceLabel }) as paper.PointText;
    expect(newLabel.content).toBe("Front 2");
  });

  it("leaves Markings out of layout by default and moves lines from Markings to a real piece", () => {
    const front = new scope.Layer({ name: "Front" });
    new scope.Path.Rectangle({ point: [50, 50], size: [100, 100], strokeColor: "black" });
    const markings = new scope.Layer({ name: "Markings" });
    markings.data = { isMarkings: true };
    const line = new scope.Path.Line({ from: [10, 10], to: [80, 10], strokeColor: "black" });

    expect(Engine.getCutChoice(markings)).toBe("skip");
    expect(Engine.getCutChoice(front)).toBe("one");

    markings.activate();
    scope.project.deselectAll();
    line.selected = true;
    const moved = Engine.moveSelectionToGroup("Front");
    expect(moved).toBe(front);
    expect(line.layer).toBe(front);
    expect(scope.project.layers.some((l) => l.name === "Markings")).toBe(false);
  });
});
