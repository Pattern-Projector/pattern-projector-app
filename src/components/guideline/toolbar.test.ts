import { describe, it, expect, vi } from "vitest";
import { renderGuidelineToolbar, GuidelineToolbarActions } from "./toolbar";
import { ProjectSettings } from "@/views/project/engine";

describe("guideline toolbar", () => {
  const defaultSettings: ProjectSettings = {
    showGuideline: true,
    isCalibrating: false,
    selectedLineIndex: -1,
    lines: [],
    isMirroring: false,
    mirrorSide: null,
    mirrorDistance: 0,
    unit: "in",
  } as unknown as ProjectSettings;

  const createActions = (overrides?: Partial<GuidelineToolbarActions>): GuidelineToolbarActions => ({
    onDeleteLine: vi.fn(),
    onAlignToCenter: vi.fn(),
    onFlipAlong: vi.fn(),
    onTranslatePatternByLine: vi.fn(),
    onAddBookmark: vi.fn(),
    ...overrides,
  });

  it("renders a reset button with restart_alt icon and Reset label when onReset is provided", () => {
    const onReset = vi.fn();
    const toolbar = renderGuidelineToolbar(defaultSettings, createActions({ onReset }));
    const resetBtn = toolbar.querySelector(".btn-reset") as HTMLButtonElement;

    expect(resetBtn).not.toBeNull();
    expect(resetBtn.getAttribute("title")).toBe("Reset (C)");
    expect(resetBtn.getAttribute("data-label")).toBe("Reset");
    const icon = resetBtn.querySelector(".material-symbols-rounded");
    expect(icon?.textContent).toBe("restart_alt");

    resetBtn.click();
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it("renders a reset button when onRecenter is provided (backwards compatibility)", () => {
    const onRecenter = vi.fn();
    const toolbar = renderGuidelineToolbar(defaultSettings, createActions({ onRecenter }));
    const resetBtn = toolbar.querySelector(".btn-reset") as HTMLButtonElement;

    expect(resetBtn).not.toBeNull();
    expect(resetBtn.getAttribute("title")).toBe("Reset (C)");
    expect(resetBtn.getAttribute("data-label")).toBe("Reset");
    const icon = resetBtn.querySelector(".material-symbols-rounded");
    expect(icon?.textContent).toBe("restart_alt");

    resetBtn.click();
    expect(onRecenter).toHaveBeenCalledTimes(1);
  });

  it("does not render a reset button when neither onReset nor onRecenter is provided", () => {
    const toolbar = renderGuidelineToolbar(defaultSettings, createActions());
    expect(toolbar.querySelector(".btn-reset")).toBeNull();
  });

  it("has Snap (to lines in the pattern), on or off, when the view offers it", () => {
    const onToggleSnapToLines = vi.fn();
    const off = renderGuidelineToolbar(defaultSettings, createActions());
    expect(off.querySelector(".btn-snap-lines")).toBeNull();

    const on = renderGuidelineToolbar(defaultSettings, createActions({ snapToLines: true, onToggleSnapToLines }));
    const btn = on.querySelector(".btn-snap-lines") as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.classList.contains("active")).toBe(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    btn.click();
    expect(onToggleSnapToLines).toHaveBeenCalledTimes(1);

    const notOn = renderGuidelineToolbar(defaultSettings, createActions({ snapToLines: false, onToggleSnapToLines }));
    expect(notOn.querySelector(".btn-snap-lines")!.classList.contains("active")).toBe(false);
  });
});
