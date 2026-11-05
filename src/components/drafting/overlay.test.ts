import { describe, it, expect } from "vitest";
import { renderDraftingOverlay } from "./overlay";
import { settings as defaults } from "@/views/project/engine";

const ctx = { isPanning: false, workspaceRect: { width: 1000, height: 1000 } as DOMRect, totalW: 960, totalH: 960, isSVG: true, themeFilter: "none" } as any;

const withShapes = (over: Record<string, unknown> = {}) => ({
  ...structuredClone(defaults),
  isCalibrating: false,
  isZoomedOut: false,
  width: 10, height: 10, unit: "in" as const,
  points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }],
  rectangles: [{ x: 10, y: 10, w: 100, h: 50, unit: "in" }],
  draftingLines: [{ x1: 0, y1: 200, x2: 100, y2: 200, unit: "in", lineWeight: 2 }],
  draftingTexts: [{ id: "t", x: 300, y: 300, text: "Front", fontSize: 40, unit: "in" }],
  ...over,
}) as any;

describe("drafted shapes, like guidelines", () => {
  it("can be tapped with the drafting tool closed (to select them)", () => {
    const { innerHTML } = renderDraftingOverlay(withShapes({ showDraftingToolbar: false }), ctx);
    expect(innerHTML).toMatch(/class="rect-hit-target"[\s\S]*?pointer-events: stroke/);
    expect(innerHTML).toMatch(/class="drafting-line-hit-target"[\s\S]*?pointer-events: stroke/);
    expect(innerHTML).toMatch(/class="drafting-text-hit-target"[^>]*pointer-events: all/);
  });

  it("show as selected, with handles, only while the drafting tool is open", () => {
    const sel = { selectedRectangleIndex: 0 };
    const closed = renderDraftingOverlay(withShapes({ ...sel, showDraftingToolbar: false }), ctx).innerHTML;
    expect(closed).not.toContain("rect-handle");
    const open = renderDraftingOverlay(withShapes({ ...sel, showDraftingToolbar: true }), ctx).innerHTML;
    expect(open).toContain("rect-handle");
  });

  it("can't be tapped while the pattern is being panned", () => {
    const { innerHTML } = renderDraftingOverlay(withShapes(), { ...ctx, isPanning: true });
    expect(innerHTML).not.toMatch(/pointer-events: (stroke|all)/);
  });
});
