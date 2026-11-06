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
});

const base = (): any => ({ ...structuredClone(defaults), isCalibrating: false, showDraftingToolbar: true, unit: "in" });
const inputs = (bar: HTMLElement) =>
  Array.from(bar.querySelectorAll<HTMLInputElement>(".stepper-input")).map((i) => [i.getAttribute("aria-label"), i.value]);

describe("drafting toolbar: rectangle", () => {
  it("keeps the width, height and in/cm in the toolbar while a rectangle is selected", () => {
    const s = base();
    s.rectangles = [{ x: 0, y: 0, w: 96 * 2, h: 96 * 1.5, unit: "in" }];
    s.selectedRectangleIndex = 0;
    const a = actions();
    const bar = renderDraftingToolbar(s, a);

    expect(inputs(bar)).toEqual([["Rectangle width", "2"], ["Rectangle height", "1.5"]]);
    expect(bar.querySelector(".unit-toggle .segmented-option.active")?.textContent).toBe("in");

    const w = bar.querySelector<HTMLInputElement>('[aria-label="Rectangle width"]')!;
    w.value = "4";
    w.dispatchEvent(new Event("input"));
    expect(a.onUpdateRectangleDimensions).toHaveBeenCalledWith("4", "");

    Array.from(bar.querySelectorAll<HTMLButtonElement>(".unit-toggle .segmented-option")).find((b) => b.textContent === "cm")!.click();
    expect(a.onUpdateRectangleUnit).toHaveBeenCalledWith("cm");
  });

  it("with none selected, sets the size and unit of the next rectangle and keeps them between redraws", () => {
    const s = base();
    s.draftingMode = "rectangle";
    const a = actions();
    let bar = renderDraftingToolbar(s, a);

    const h = bar.querySelector<HTMLInputElement>('[aria-label="Rectangle height"]')!;
    h.value = "4";
    h.dispatchEvent(new Event("input"));
    Array.from(bar.querySelectorAll<HTMLButtonElement>(".unit-toggle .segmented-option")).find((b) => b.textContent === "cm")!.click();
    // Same size in the other unit.
    expect(inputs(bar)).toEqual([["Rectangle width", "10.16"], ["Rectangle height", "10.16"]]);

    bar = renderDraftingToolbar(s, a);
    expect(inputs(bar)).toEqual([["Rectangle width", "10.16"], ["Rectangle height", "10.16"]]);
    Array.from(bar.querySelectorAll("button")).find((b) => b.textContent === "Add")!.click();
    expect(a.onAddRectangleAtCenter).toHaveBeenCalledWith("10.16", "10.16", "cm");
  });
});

describe("drafting toolbar: layout", () => {
  it("uses a pen icon for the pen tool", () => {
    const bar = renderDraftingToolbar(base(), actions());
    const pen = bar.querySelector('.drafting-tabs button[aria-label="Pen"]')!;
    expect(pen.querySelector(".segmented-icon")?.textContent).toBe("ink_pen");
  });

  it("for a selected line: in/cm, duplicate and delete, then the hint after all of them", () => {
    const s = base();
    s.draftingLines = [{ nodes: [{ x: 0, y: 0 }, { x: 96, y: 0 }], unit: "in" }];
    s.selectedDraftingLineIndex = 0;
    const a = actions();
    const bar = renderDraftingToolbar(s, a);
    expect(bar.lastElementChild?.classList.contains("drafting-hint")).toBe(true);
    Array.from(bar.querySelectorAll<HTMLButtonElement>(".unit-toggle .segmented-option")).find((b) => b.textContent === "cm")!.click();
    expect(a.onUpdateDraftingLineUnit).toHaveBeenCalledWith("cm");
    (bar.querySelector('button[title^="Duplicate"]') as HTMLButtonElement).click();
    expect(a.onDuplicateSelected).toHaveBeenCalled();
  });

  it("with the rectangle tool on, puts the hint last", () => {
    const s = base();
    s.draftingMode = "rectangle";
    const bar = renderDraftingToolbar(s, actions());
    expect(bar.lastElementChild?.textContent).toContain("tap to place");
  });
});

describe("drafting toolbar while mirrored", () => {
  it("says drafting is off and offers to turn the mirror off, instead of the tools", () => {
    const s = base();
    s.lines = [{ points: [{ x: 0, y: 0 }, { x: 0, y: 100 }], unit: "in", distance: "1", angle: "90", arrowEndIndex: 1 }];
    s.isMirroring = true;
    s.mirroredLineIndex = 0;
    const a = { ...actions(), onTurnOffMirror: vi.fn() };
    const bar = renderDraftingToolbar(s, a);
    expect(bar.querySelector(".drafting-tabs")).toBeNull();
    expect(bar.textContent).toContain("Drafting is off while the pattern is mirrored");
    (bar.querySelector(".mirror-note-btn") as HTMLButtonElement).click();
    expect(a.onTurnOffMirror).toHaveBeenCalled();
  });
});
