import { describe, it, expect } from "vitest";
import { magnifierCrosshairWanted } from "./gestures";

describe("the magnifier's crosshair", () => {
  it("marks the middle with the guideline tool open, and not otherwise", () => {
    expect(magnifierCrosshairWanted({ showGuideline: true } as any)).toBe(true);
    expect(magnifierCrosshairWanted({ showGuideline: false } as any)).toBe(false);
  });
});
