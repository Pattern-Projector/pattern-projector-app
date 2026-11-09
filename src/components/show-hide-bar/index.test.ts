import { describe, it, expect, vi } from "vitest";
import { createShowHideBar, ShowHideMode, ShowHideBarCallbacks } from "./index";

describe("ShowHideBar", () => {
  const createCallbacks = (overrides?: Partial<ShowHideBarCallbacks>): ShowHideBarCallbacks => {
    let mode: ShowHideMode = "path";
    return {
      getMode: () => mode,
      onModeChange: vi.fn((m) => {
        mode = m;
      }),
      getSelectedCount: () => 0,
      getHiddenCount: () => 0,
      onShowOnly: vi.fn(),
      onHide: vi.fn(),
      onClear: vi.fn(),
      onShowAll: vi.fn(),
      canUndo: () => false,
      onUndo: vi.fn(),
      getLineWeight: () => 1,
      onLineWeightChange: vi.fn(),
      ...overrides,
    };
  };

  it("renders line weight stepper with line_weight icon", () => {
    const callbacks = createCallbacks();
    const bar = createShowHideBar(callbacks);

    const prefix = bar.container.querySelector(".line-weight-group .stepper-prefix .material-symbols-rounded");
    expect(prefix).not.toBeNull();
    expect(prefix?.textContent).toBe("line_weight");
  });

  it("renders mode switcher with Path and Style options and triggers onModeChange", () => {
    const callbacks = createCallbacks();
    const bar = createShowHideBar(callbacks);

    const pathOpt = bar.container.querySelector(".segmented-option[data-value='path']") as HTMLButtonElement;
    const styleOpt = bar.container.querySelector(".segmented-option[data-value='style']") as HTMLButtonElement;

    expect(pathOpt).not.toBeNull();
    expect(styleOpt).not.toBeNull();

    expect(pathOpt.querySelector(".material-symbols-rounded")?.textContent).toBe("horizontal_rule");
    expect(styleOpt.querySelector(".material-symbols-rounded")?.textContent).toBe("format_align_justify");

    styleOpt.click();
    expect(callbacks.onModeChange).toHaveBeenCalledWith("style");
  });

  it("renders idle hint when nothing is selected", () => {
    const callbacks = createCallbacks({ getSelectedCount: () => 0 });
    const bar = createShowHideBar(callbacks);

    expect(bar.container.querySelector(".show-hide-idle-hint")?.textContent).toBe("Select lines on pattern");
    expect(bar.container.querySelector(".selection-filter-chip")).toBeNull();
    expect(bar.container.querySelector(".btn-show-only")).toBeNull();
    expect(bar.container.querySelector(".btn-hide")).toBeNull();
  });

  it("renders filter chip and action buttons when items are selected", () => {
    const callbacks = createCallbacks({ getSelectedCount: () => 3 });
    const bar = createShowHideBar(callbacks);

    const chip = bar.container.querySelector(".selection-filter-chip") as HTMLButtonElement;
    expect(chip).not.toBeNull();
    expect(chip.textContent).toContain("3 selected");

    const hideBtn = bar.container.querySelector(".btn-hide") as HTMLButtonElement;
    const showOnlyBtn = bar.container.querySelector(".btn-show-only") as HTMLButtonElement;

    expect(hideBtn).not.toBeNull();
    expect(showOnlyBtn).not.toBeNull();

    chip.click();
    expect(callbacks.onClear).toHaveBeenCalledTimes(1);

    hideBtn.click();
    expect(callbacks.onHide).toHaveBeenCalledTimes(1);

    showOnlyBtn.click();
    expect(callbacks.onShowOnly).toHaveBeenCalledTimes(1);
  });

  it("enables Show All with count badge when items are hidden", () => {
    const callbacks = createCallbacks({ getHiddenCount: () => 5 });
    const bar = createShowHideBar(callbacks);

    const showAllBtn = bar.container.querySelector(".btn-show-all") as HTMLButtonElement;
    expect(showAllBtn).not.toBeNull();
    expect(showAllBtn.disabled).toBe(false);
    expect(showAllBtn.querySelector(".show-hide-badge")?.textContent).toBe("5");

    showAllBtn.click();
    expect(callbacks.onShowAll).toHaveBeenCalledTimes(1);
  });

  it("disables Show All when no items are hidden", () => {
    const callbacks = createCallbacks({ getHiddenCount: () => 0 });
    const bar = createShowHideBar(callbacks);

    const showAllBtn = bar.container.querySelector(".btn-show-all") as HTMLButtonElement;
    expect(showAllBtn.disabled).toBe(true);
  });

  it("renders Layers button when hasLayers is true and triggers onSelectLayers", () => {
    const onSelectLayers = vi.fn();
    const callbacks = createCallbacks({
      hasLayers: () => true,
      onSelectLayers,
    });
    const bar = createShowHideBar(callbacks);

    const layersBtn = bar.container.querySelector(".btn-layers") as HTMLButtonElement;
    expect(layersBtn).not.toBeNull();
    layersBtn.click();
    expect(onSelectLayers).toHaveBeenCalledTimes(1);
  });

  it("omits Layers button when hasLayers returns false", () => {
    const callbacks = createCallbacks({
      hasLayers: () => false,
      onSelectLayers: vi.fn(),
    });
    const bar = createShowHideBar(callbacks);

    expect(bar.container.querySelector(".btn-layers")).toBeNull();
  });

  it("handles undo correctly based on canUndo callback", () => {
    const onUndo = vi.fn();
    const callbacks = createCallbacks({
      canUndo: () => false,
      onUndo,
    });
    const bar = createShowHideBar(callbacks);

    const undoBtn = bar.container.querySelector(".btn-undo") as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(true);

    const activeCallbacks = createCallbacks({
      canUndo: () => true,
      onUndo,
    });
    const activeBar = createShowHideBar(activeCallbacks);
    const activeUndoBtn = activeBar.container.querySelector(".btn-undo") as HTMLButtonElement;
    expect(activeUndoBtn.disabled).toBe(false);
    activeUndoBtn.click();
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});
