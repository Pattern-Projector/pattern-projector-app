import { describe, it, expect } from "vitest";
import { parseColor } from "./gl-lines";

describe("line colours", () => {
  it("reads the colours the grid uses, and the ones CSS gives back", () => {
    expect(parseColor("#000000")).toEqual([0, 0, 0, 1]);
    expect(parseColor("#0f0")).toEqual([0, 1, 0, 1]);
    expect(parseColor("rgb(255, 255, 255)")).toEqual([1, 1, 1, 1]);
    expect(parseColor("rgba(51, 102, 0, 0.5)")).toEqual([0.2, 0.4, 0, 0.5]);
  });

  it("draws in black what it can't read", () => {
    expect(parseColor("currentColor")).toEqual([0, 0, 0, 1]);
  });
});
