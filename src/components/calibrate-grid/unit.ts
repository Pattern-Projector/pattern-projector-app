/**
 * The calibration grid's unit: one dropdown on the rail for width and height both, away from
 * the steppers so it isn't changed by a missed tap. It says what the numbers typed are in, so
 * changing it leaves them as they are.
 */
import { t } from "@/lib/i18n";
import { renderUnitDropdown } from "@/components/dropdown/unit";
import type { CalibrateSettings } from "@/views/project/engine";

type CalibrateUnit = CalibrateSettings["unit"];

export function renderCalibrateUnitDropdown(unit: CalibrateUnit, onChange: (unit: CalibrateUnit) => void): HTMLElement {
  const dropdown = renderUnitDropdown(["in", "cm"], unit, (value) => onChange(value as CalibrateUnit), {
    label: t("Common.unit"),
    title: t("Common.unit"),
  });
  dropdown.classList.add("calibrate-unit");
  return dropdown;
}
