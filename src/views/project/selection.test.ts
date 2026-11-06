import { describe, it, expect, beforeEach } from "vitest";
import { settings, SELECTION_KEYS } from "./engine";

describe("one selection at a time", () => {
  beforeEach(() => {
    for (const k of SELECTION_KEYS) settings[k] = -1;
  });

  it("selecting any of guideline, drafted line, rectangle or text deselects the other three", () => {
    for (const key of SELECTION_KEYS) {
      for (const k of SELECTION_KEYS) settings[k] = 2; // each in turn, the last wins
      settings[key] = 1;
      for (const other of SELECTION_KEYS) expect(settings[other]).toBe(other === key ? 1 : -1);
    }
  });

  it("deselecting one leaves the others alone", () => {
    settings.selectedDraftingTextIndex = 3;
    settings.selectedLineIndex = -1;
    expect(settings.selectedDraftingTextIndex).toBe(3);
  });

  it("still saves and copies as plain numbers", () => {
    settings.selectedRectangleIndex = 4;
    expect(JSON.parse(JSON.stringify(settings)).selectedRectangleIndex).toBe(4);
    expect({ ...settings }.selectedRectangleIndex).toBe(4);
  });
});
