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

describe("createPageGrid overlap", () => {
  const callbacks = {
    onShowPageMenu: vi.fn(),
    onHighlightStyle: vi.fn(),
    onReapplyHighlight: vi.fn(),
    onUpdateTransform: vi.fn(),
  };
  const svgs = ["<svg></svg>", "<svg></svg>", "<svg></svg>", "<svg></svg>"];
  const settings = (over: object): any => ({
    pageWidth: 96, pageHeight: 192, pageRotation: 0, currentLineCount: 2,
    currentVerticalAlignment: "top", lineOffsets: {}, currentHorizontalMargin: 0, currentVerticalMargin: 0, ...over,
  });

  it("gives each row or column its own track when one has its own overlap", () => {
    const grid = createPageGrid(callbacks);
    const settings: any = {
      pageWidth: 400, pageHeight: 800, pageRotation: 0, currentLineDirection: "column", currentLineCount: 2, currentVerticalAlignment: "top",
      lineOffsets: {}, lineOverlaps: { 1: 50 }, currentHorizontalMargin: 10, currentVerticalMargin: 20,
    };
    const svgs = Array(6).fill("<svg></svg>");
    grid.update({ svgs, settings, activePrepTab: "stitch" });
    expect(grid.element.style.gridTemplateRows).toBe("550pt 580pt 580pt");
    grid.update({ svgs, settings: { ...settings, currentLineDirection: "row" }, activePrepTab: "stitch" });
    expect(grid.element.style.gridTemplateColumns).toBe("250pt 290pt 290pt");
    grid.update({ svgs, settings: { ...settings, lineOverlaps: {} }, activePrepTab: "stitch" });
    expect(grid.element.style.gridTemplateRows).toBe("");
  });

  it("overlaps across and down after switching to row order", () => {
    const grid = createPageGrid(callbacks);
    grid.update({ svgs, settings: settings({ currentLineDirection: "column" }), activePrepTab: "stitch" });
    grid.update({ svgs, settings: settings({ currentLineDirection: "row", currentHorizontalMargin: 10, currentVerticalMargin: 20 }), activePrepTab: "stitch" });
    // 72pt by 144pt pages, less the overlap; nothing left from column order.
    expect(grid.element.style.gridTemplateRows).toBe("repeat(2, 124pt)");
    expect(grid.element.style.gridAutoColumns).toBe("62pt");
    expect(grid.element.style.gridTemplateColumns).toBe("none");
    expect(grid.element.style.gridAutoRows).toBe("");
  });

  it("drops row order's tracks when switching back to column order", () => {
    const grid = createPageGrid(callbacks);
    grid.update({ svgs, settings: settings({ currentLineDirection: "row" }), activePrepTab: "stitch" });
    grid.update({ svgs, settings: settings({ currentLineDirection: "column", currentHorizontalMargin: 10 }), activePrepTab: "stitch" });
    expect(grid.element.style.gridTemplateColumns).toBe("repeat(2, 62pt)");
    expect(grid.element.style.gridTemplateRows).toBe("");
    expect(grid.element.style.gridAutoColumns).toBe("");
  });
});
