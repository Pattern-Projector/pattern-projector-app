import { describe, it, expect, vi } from "vitest";
import { renderDraftingToolbar, type DraftingToolbarActions } from "./toolbar";
import { settings as defaults } from "@/views/project/engine";

const actions = (): DraftingToolbarActions => ({
  onSetMode: vi.fn(),
  onAddRectangleAtCenter: vi.fn(),
  onAddDraftingTextAtCenter: vi.fn(),
  onEditDraftingText: vi.fn(),
  onDeleteSelected: vi.fn(),
  onUpdateRectangleDimensions: vi.fn(),
  onUpdateRectangleUnit: vi.fn(),
  onUpdateDraftingLineUnit: vi.fn(),
  onDuplicateSelected: vi.fn(),
  onPenDone: vi.fn(),
  onPenUndo: vi.fn(),
  onTurnOffMirror: vi.fn(),
});

// The last item on the bar, before the drag handle at its end.
const lastItem = (bar: HTMLElement) => bar.querySelector(":scope > .floating-drag-handle-end")?.previousElementSibling;

const base = (): any => ({ ...structuredClone(defaults), isCalibrating: false, showDraftingToolbar: true, unit: "in" });

describe("pen tool toolbar: selected line", () => {
  it("for a selected line: delete button is present, duplicate button is NOT present, followed by hint", () => {
    const s = base();
    s.draftingLines = [{ nodes: [{ x: 0, y: 0 }, { x: 96, y: 0 }], unit: "in" }];
    s.selectedDraftingLineIndex = 0;
    const a = actions();
    const bar = renderDraftingToolbar(s, a);

    // No duplicate button
    expect(bar.querySelector('button[title^="Duplicate"]')).toBeNull();

    // Delete button exists and triggers onDeleteSelected
    const delBtn = bar.querySelector('button[title*="Delete"]') as HTMLButtonElement;
    expect(delBtn).not.toBeNull();
    delBtn.click();
    expect(a.onDeleteSelected).toHaveBeenCalled();

    // Hint is present after controls
    expect(lastItem(bar)?.classList.contains("drafting-hint")).toBe(true);
    expect(lastItem(bar)?.textContent).toContain("Pull a side to curve it");
  });
});

describe("pen tool toolbar: drawing mode", () => {
  it("when starting with 0 points: shows initial hint", () => {
    const s = base();
    s.draftingMode = "line";
    s.penLineIndex = -1;
    const bar = renderDraftingToolbar(s, actions());
    expect(lastItem(bar)?.textContent).toContain("Select to drop points. Curve the sides after.");
  });

  it("when placing points: shows Undo and Done, and does NOT show Close button", () => {
    const s = base();
    s.draftingMode = "line";
    s.draftingLines = [{ nodes: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }], unit: "in" }];
    s.penLineIndex = 0;
    const a = actions();
    const bar = renderDraftingToolbar(s, a);

    // Undo button
    const undoBtn = bar.querySelector('button[title*="Undo point"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    undoBtn.click();
    expect(a.onPenUndo).toHaveBeenCalled();

    // Done button
    const doneBtn = Array.from(bar.querySelectorAll("button")).find((b) => b.textContent === "Done");
    expect(doneBtn).toBeDefined();
    doneBtn!.click();
    expect(a.onPenDone).toHaveBeenCalledWith(false);

    // NO Close button
    const closeBtn = bar.querySelector('button[data-label="Close"], button[title*="Close shape"]');
    expect(closeBtn).toBeNull();

    // Hint mentions selecting the first one to close
    expect(lastItem(bar)?.textContent).toContain("select the first one to close");
  });
});

describe("pen tool toolbar while mirrored", () => {
  it("says drafting is off and offers to turn the mirror off, instead of the tools", () => {
    const s = base();
    s.lines = [{ points: [{ x: 0, y: 0 }, { x: 0, y: 100 }], unit: "in", distance: "1", angle: "90", arrowEndIndex: 1 }];
    s.isMirroring = true;
    s.mirroredLineIndex = 0;
    const a = actions();
    const bar = renderDraftingToolbar(s, a);
    expect(bar.querySelector(".drafting-tabs")).toBeNull();
    expect(bar.textContent).toContain("Drafting is off while the pattern is mirrored");
    (bar.querySelector(".mirror-note-btn") as HTMLButtonElement).click();
    expect(a.onTurnOffMirror).toHaveBeenCalled();
  });
});
