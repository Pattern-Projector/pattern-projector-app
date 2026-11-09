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

  it("does not render a reset button in the guideline toolbar", () => {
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
