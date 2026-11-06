import { t } from "@/lib/i18n";
import { renderSegmentedControl, type SegmentedControl } from "./index";

export interface UnitOption<U extends string> {
  value: U;
  label?: string;
  title?: string;
}

const DEFAULT_TITLES: Record<string, () => string> = {
  in: () => t("Core.unitIn") || "Inches",
  cm: () => t("Core.unitCm") || "Centimeters",
  pt: () => "Points",
};

/** The usual in / cm choice. */
export const IN_CM: UnitOption<"in" | "cm">[] = [{ value: "in" }, { value: "cm" }];

/**
 * A unit choice (in / cm, or pt / in / cm): the app's segmented control with the units' short
 * names. `orientation`: "vertical" on the rail and nudge pad, "horizontal" in toolbars.
 */
export function renderUnitToggle<U extends string>(options: {
  value: U;
  units: UnitOption<U>[];
  onChange: (unit: U) => void;
  orientation?: "vertical" | "horizontal";
  className?: string;
}): SegmentedControl<U> {
  const vertical = options.orientation === "vertical";
  return renderSegmentedControl<U>({
    options: options.units.map((u) => {
      const name = u.title ?? DEFAULT_TITLES[u.value]?.() ?? u.value;
      return { value: u.value, label: name, title: name, text: u.label ?? u.value };
    }),
    value: options.value,
    onChange: options.onChange,
    ariaLabel: t("Calibration.unit") || "Unit",
    orientation: vertical ? "vertical" : "horizontal",
    size: vertical ? "sm" : "md",
    isolate: true,
    className: `unit-toggle ${options.className ?? ""}`.trim(),
  });
}
