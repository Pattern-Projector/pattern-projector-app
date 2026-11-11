import { describe, it, expect, vi } from "vitest";
import { pageChipSize, PAGE_CHIP_PX, createPageGrid } from "./page-grid";

describe("page number size", () => {
  it("is full size on pages of normal size, then shrinks with them, then hides", () => {
    expect(pageChipSize(800)).toEqual({ px: PAGE_CHIP_PX, hidden: false });
    expect(pageChipSize(110)).toEqual({ px: PAGE_CHIP_PX, hidden: false });
    expect(pageChipSize(80).px).toBeCloseTo(32);
    expect(pageChipSize(80).hidden).toBe(false);
    expect(pageChipSize(50)).toEqual({ px: 20, hidden: false });
    expect(pageChipSize(40).hidden).toBe(true);
    expect(pageChipSize(0)).toEqual({ px: 0, hidden: true });
  });
});

describe("createPageGrid lineOffsets", () => {
  const callbacks = {
    onShowPageMenu: vi.fn(),
    onHighlightStyle: vi.fn(),
    onReapplyHighlight: vi.fn(),
    onUpdateTransform: vi.fn(),
  };

  it("shifts only the target row in column order", () => {
    const grid = createPageGrid(callbacks);
    const svgs = ["<svg></svg>", "<svg></svg>", "<svg></svg>", "<svg></svg>"];
    const settings: any = {
      pageWidth: 100,
      pageHeight: 100,
      currentHorizontalMargin: 0,
      currentVerticalMargin: 0,
      pageRotation: 0,
      currentLineDirection: "column",
      currentLineCount: 2,
      currentVerticalAlignment: "top",
      lineOffsets: { 0: 15 },
    };

    grid.update({ svgs, settings, activePrepTab: "stitch" });

    const items = grid.element.querySelectorAll(".page-item") as NodeListOf<HTMLElement>;
    expect(items.length).toBe(4);
    // Row 0 (pages 0, 1) should be shifted
    expect(items[0].style.transform).toBe("translateX(15pt)");
    expect(items[1].style.transform).toBe("translateX(15pt)");
    // Row 1 (pages 2, 3) should not be shifted
    expect(items[2].style.transform).toBe("");
    expect(items[3].style.transform).toBe("");
  });

  it("shifts only the target column in row order", () => {
    const grid = createPageGrid(callbacks);
    const svgs = ["<svg></svg>", "<svg></svg>", "<svg></svg>", "<svg></svg>"];
    const settings: any = {
      pageWidth: 100,
      pageHeight: 100,
      currentHorizontalMargin: 0,
      currentVerticalMargin: 0,
      pageRotation: 0,
      currentLineDirection: "row",
      currentLineCount: 2, // 2 rows per column: col 0 has pages 0, 1; col 1 has pages 2, 3
      currentVerticalAlignment: "top",
      lineOffsets: { 1: 25 },
    };

    grid.update({ svgs, settings, activePrepTab: "stitch" });

    const items = grid.element.querySelectorAll(".page-item") as NodeListOf<HTMLElement>;
    expect(items.length).toBe(4);
    // Col 0 (pages 0, 1) should not be shifted
    expect(items[0].style.transform).toBe("");
    expect(items[1].style.transform).toBe("");
    // Col 1 (pages 2, 3) should be shifted
    expect(items[2].style.transform).toBe("translateY(25pt)");
    expect(items[3].style.transform).toBe("translateY(25pt)");
  });
});
