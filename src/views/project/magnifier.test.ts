import { describe, it, expect } from "vitest";
import { magnifierCrosshairWanted, projectMagnifierKind } from "./gestures";

describe("the magnifier's crosshair", () => {
  it("marks the middle with the guideline tool open, and not otherwise", () => {
    expect(magnifierCrosshairWanted({ showGuideline: true } as any)).toBe(true);
    expect(magnifierCrosshairWanted({ showGuideline: false } as any)).toBe(false);
  });
});

describe("which magnifier the project view shows", () => {
  it("looks through a lens over the pointer with the magnify tool", () => {
    expect(projectMagnifierKind(true, false)).toBe("lens");
  });
  it("uses the loupe beside the pointer for guidelines, and for touch", () => {
    expect(projectMagnifierKind(false, false)).toBe("loupe");
    expect(projectMagnifierKind(true, true)).toBe("loupe");
  });
});
