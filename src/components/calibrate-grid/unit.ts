/**
 * The calibration grid's unit: one dropdown on the rail for width and height both, away from
 * the steppers so it isn't changed by a missed tap. Changing it converts the size, so the grid
 * stays the same size on the mat.
 */
import { t } from "@/lib/i18n";
import { renderUnitDropdown } from "@/components/dropdown/unit";
import type { CalibrateSettings } from "@/views/project/engine";

type CalibrateUnit = CalibrateSettings["unit"];

/** Switches the unit, keeping the grid's physical size. */
export function setCalibrationUnit(s: Pick<CalibrateSettings, "width" | "height" | "unit">, unit: CalibrateUnit) {
  if (s.unit === unit) return;
  const factor = unit === "cm" ? 2.54 : 1 / 2.54;
  // Four places, and a hair off a round number is that number, so switching back gives what was there.
  const convert = (v: number) => {
    const exact = v * factor;
    const tidy = Math.round(exact * 100) / 100;
    return Math.abs(exact - tidy) < 0.0002 ? tidy : Math.round(exact * 10000) / 10000;
  };
  s.width = convert(s.width);
  s.height = convert(s.height);
  s.unit = unit;
}

export function renderCalibrateUnitDropdown(unit: CalibrateUnit, onChange: (unit: CalibrateUnit) => void): HTMLElement {
  const dropdown = renderUnitDropdown(["in", "cm"], unit, (value) => onChange(value as CalibrateUnit), {
    label: t("Common.unit"),
    title: t("Common.unit"),
  });
  dropdown.classList.add("calibrate-unit");
  return dropdown;
}
