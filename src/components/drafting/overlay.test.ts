import { describe, it, expect } from "vitest";
import { renderDraftingOverlay, draftingSegmentState } from "./overlay";
import { settings as defaults } from "@/views/project/engine";

const ctx = { isPanning: false, workspaceRect: { width: 1000, height: 1000 } as DOMRect, totalW: 960, totalH: 960, isSVG: true, themeFilter: "none" } as any;

const withShapes = (over: Record<string, unknown> = {}) => ({
  ...structuredClone(defaults),
  isCalibrating: false,
  isZoomedOut: false,
  width: 10, height: 10, unit: "in" as const,
  points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1000 }],
  rectangles: [{ x: 10, y: 10, w: 100, h: 50, unit: "in" }],
  draftingLines: [{ nodes: [{ x: 0, y: 200 }, { x: 100, y: 200 }], unit: "in", lineWeight: 2 }],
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

describe("drafted shapes while mirrored", () => {
  const mirrored = (over: Record<string, unknown> = {}) => withShapes({
    lines: [{ points: [{ x: 480, y: 0 }, { x: 480, y: 960 }], unit: "in", distance: "10", angle: "90", arrowEndIndex: 1 }],
    isMirroring: true,
    mirroredLineIndex: 0,
    mirrorSide: "left",
    ...over,
  });

  it("are drawn twice, each copy clipped to its side of the mirror line, and can't be tapped", () => {
    const { innerHTML } = renderDraftingOverlay(mirrored({ showDraftingToolbar: true, selectedRectangleIndex: 0 }), ctx);
    expect(innerHTML).toContain('clipPath id="drafting-mirror-keep"');
    expect(innerHTML).toContain('clipPath id="drafting-mirror-reflect"');
    expect(innerHTML.match(/class="rect-hit-target"/g)).toHaveLength(2);
    expect(innerHTML).not.toMatch(/pointer-events: (stroke|all)/);
    expect(innerHTML).not.toContain("rect-handle");
  });

  it("go back to one, editable copy when the mirror is off", () => {
    const { innerHTML } = renderDraftingOverlay(mirrored({ isMirroring: false }), ctx);
    expect(innerHTML).not.toContain("drafting-mirror-keep");
    expect(innerHTML.match(/class="rect-hit-target"/g)).toHaveLength(1);
  });
});

describe("the pen", () => {
  const penLine = { nodes: [{ x: 0, y: 0 }, { x: 100, y: 0, in: { x: 70, y: -30 }, out: { x: 130, y: 30 }, smooth: true }, { x: 100, y: 100 }], unit: "in" };

  it("shows the nodes being drawn, ringing the first once tapping it would close the shape", () => {
    const { innerHTML } = renderDraftingOverlay(withShapes({ draftingLines: [penLine], penLineIndex: 0, selectedDraftingLineIndex: 0, showDraftingToolbar: true, draftingMode: "line" }), ctx);
    expect(innerHTML.match(/drafting-pen-point/g)).toHaveLength(2);
    expect(innerHTML).toContain("drafting-pen-close");
    // Taps put down nodes, even over other shapes or handles.
    expect(innerHTML).not.toMatch(/pointer-events: (stroke|all|auto)/);
  });

  it("gives a selected line a handle per node, and control points only for the segment being curved", () => {
    const closed = { ...penLine, closed: true };
    const state = withShapes({ draftingLines: [closed], selectedDraftingLineIndex: 0, showDraftingToolbar: true });
    draftingSegmentState.line = -1;
    let { innerHTML } = renderDraftingOverlay(state, ctx);
    expect(innerHTML.match(/data-drafting-line-part="point:/g)).toHaveLength(3);
    expect(innerHTML).not.toMatch(/data-drafting-line-part="(in|out):/);
    expect(innerHTML).toMatch(/ C [^"]* Z"/);

    // Segment 1 (node 1 to node 2): node 1's out handle; node 2 has none on that side.
    draftingSegmentState.line = 0;
    draftingSegmentState.segment = 1;
    ({ innerHTML } = renderDraftingOverlay(state, ctx));
    expect(innerHTML).toContain('data-drafting-line-part="out:1"');
    expect(innerHTML).not.toContain('data-drafting-line-part="in:1"');
    draftingSegmentState.line = -1;
  });
});
