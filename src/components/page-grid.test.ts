import { describe, it, expect } from "vitest";
import { pageChipSize, PAGE_CHIP_PX } from "./page-grid";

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
