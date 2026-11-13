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
    onTranslatePatternByLine: vi.fn(),
    ...overrides,
  });

  it("does not render a reset button in the guideline toolbar", () => {
    const toolbar = renderGuidelineToolbar(defaultSettings, createActions());
    expect(toolbar.querySelector(".btn-reset")).toBeNull();
  });

  it("renders move, align, and delete buttons", () => {
    const toolbar = renderGuidelineToolbar(defaultSettings, createActions());
    expect(toolbar.querySelector('button[data-label="Shift"]')).not.toBeNull();
    expect(toolbar.querySelector('button[data-label="Align"]')).not.toBeNull();
    expect(toolbar.querySelector('button[data-label="Delete"]')).not.toBeNull();
  });

  it("does not render flip along, snap, bookmark, or line count", () => {
    const toolbar = renderGuidelineToolbar(defaultSettings, createActions());
    expect(toolbar.querySelector(".btn-snap-lines")).toBeNull();
    expect(toolbar.querySelector(".flip-icon")).toBeNull();
    expect(toolbar.querySelector(".toolbar-text")).toBeNull();
    expect(toolbar.querySelector(".guideline-toolbar-end")).toBeNull();
    expect(toolbar.querySelector('button[data-label="Bookmark"]')).toBeNull();
    expect(toolbar.querySelector('button[data-label="Flip"]')).toBeNull();
  });
});
