import { describe, it, expect } from "vitest";
import { setCalibrationUnit } from "./unit";

describe("setCalibrationUnit", () => {
  it("converts the size, and switching back gives the same numbers", () => {
    const s = { width: 24, height: 18, unit: "in" as "in" | "cm" };
    setCalibrationUnit(s, "cm");
    expect(s).toEqual({ width: 60.96, height: 45.72, unit: "cm" });
    setCalibrationUnit(s, "in");
    expect(s).toEqual({ width: 24, height: 18, unit: "in" });
  });

  it("gives a whole size in cm back after inches", () => {
    const s = { width: 50, height: 30, unit: "cm" as "in" | "cm" };
    setCalibrationUnit(s, "in");
    setCalibrationUnit(s, "cm");
    expect(s).toEqual({ width: 50, height: 30, unit: "cm" });
  });
});
