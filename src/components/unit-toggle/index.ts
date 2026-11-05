import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import "./index.css";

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
 * The in / cm segmented control from the calibrate view, for every unit choice in the app.
 * `orientation`: "vertical" on the rail and nudge pad, "horizontal" in toolbars.
 */
export function renderUnitToggle<U extends string>(options: {
  value: U;
  units: UnitOption<U>[];
  onChange: (unit: U) => void;
  orientation?: "vertical" | "horizontal";
  className?: string;
}): HTMLElement {
  const { units, onChange, orientation = "horizontal" } = options;
  let current = options.value;
  const chips = units.map((u) =>
    el("button", {
      type: "button",
      class: `unit-chip ${u.value === current ? "active" : ""}`,
      title: u.title ?? DEFAULT_TITLES[u.value]?.() ?? u.value,
      "aria-pressed": String(u.value === current),
      onpointerdown: (e: PointerEvent) => e.stopPropagation(),
      onclick: (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (u.value === current) return;
        current = u.value;
        chips.forEach((c, i) => {
          const on = units[i].value === current;
          c.classList.toggle("active", on);
          c.setAttribute("aria-pressed", String(on));
        });
        onChange(u.value);
      },
    }, [u.label ?? u.value])
  );
  const pill = el(
    "div",
    {
      class: `unit-toggle-pill ${orientation === "horizontal" ? "horizontal" : ""} ${options.className ?? ""}`.trim(),
      role: "group",
      "aria-label": t("Calibration.unit") || "Unit",
    },
    chips
  );
  /** Shows a unit chosen elsewhere (without calling onChange). */
  (pill as any).setValue = (unit: U) => {
    current = unit;
    chips.forEach((c, i) => {
      const on = units[i].value === unit;
      c.classList.toggle("active", on);
      c.setAttribute("aria-pressed", String(on));
    });
  };
  return pill;
}
