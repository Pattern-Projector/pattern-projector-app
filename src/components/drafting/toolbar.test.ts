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

// The last item on the bar (it's pinned to the rail, so it has no drag handles).
const lastItem = (bar: HTMLElement) => bar.lastElementChild;

const base = (): any => ({ ...structuredClone(defaults), isCalibrating: false, showDraftingToolbar: true, unit: "in" });

describe("pen tool toolbar: selected line", () => {
  it("for a selected line: delete button is present, duplicate button is NOT present, and no hint", () => {
    const s = base();
    s.draftingLines = [{ nodes: [{ x: 0, y: 0 }, { x: 96, y: 0 }], unit: "in" }];
    s.selectedDraftingLineIndex = 0;
    const a = actions();
    const bar = renderDraftingToolbar(s, a);

    // No duplicate or straighten button
    expect(bar.querySelector('button[title^="Duplicate"]')).toBeNull();
    expect(bar.querySelector('button[title="Straighten"], [data-icon="horizontal_rule"]')).toBeNull();

    // Delete button exists and triggers onDeleteSelected
    const delBtn = bar.querySelector('button[title*="Delete"]') as HTMLButtonElement;
    expect(delBtn).not.toBeNull();
    delBtn.click();
    expect(a.onDeleteSelected).toHaveBeenCalled();

    // The delete button is the last thing on the bar.
    expect(lastItem(bar)).toBe(delBtn);
  });
});

describe("pen tool toolbar: drawing mode", () => {
  it("when starting with 0 points: the bar shows at once, with Undo and Done waiting and Save last", () => {
    const s = base();
    s.draftingMode = "line";
    s.penLineIndex = -1;
    const a = { ...actions(), onSave: vi.fn() };
    const bar = renderDraftingToolbar(s, a);
    expect(bar.style.display).not.toBe("none");
    expect((bar.querySelector('button[title*="Undo"]') as HTMLButtonElement).disabled).toBe(true);
    const doneBtn = Array.from(bar.querySelectorAll("button")).find((b) => b.textContent === "Done") as HTMLButtonElement;
    expect(doneBtn.disabled).toBe(true);
    const saveBtn = lastItem(bar) as HTMLButtonElement;
    expect(saveBtn.querySelector('[data-icon="save"]')).not.toBeNull();
    saveBtn.click();
    expect(a.onSave).toHaveBeenCalled();
  });

  it("when placing points: shows Undo and Done, and does NOT show Close button", () => {
    const s = base();
    s.draftingMode = "line";
    s.draftingLines = [{ nodes: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }], unit: "in" }];
    s.penLineIndex = 0;
    const a = actions();
    const bar = renderDraftingToolbar(s, a);

    // Undo button
    const undoBtn = bar.querySelector('button[title*="Undo"]') as HTMLButtonElement;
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

    // Done is the last thing on the bar: no hint after it.
    expect(lastItem(bar)).toBe(doneBtn);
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
