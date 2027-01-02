/** Toolbar controls the alterations share: how much, the seam allowance, and which size a dart goes on. */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderStepper } from "@/components/stepper";
import { renderUnitDropdown } from "@/components/dropdown/unit";
import { renderSegmentedControl } from "@/components/segmented-control";
import { showOpenStepAmount } from "@/views/edit/drawer-alterations";
import type { EditActions } from "@/views/edit/toolbar";

/** Inches to cm or back, for the amount (and a princess seam's shortening, shown in the same unit). */
export function toggleAmountUnit(onChange: () => void, redraw: () => void) {
  const alter = AlterEngine.alterState;
  const toCm = alter.spreadUnit !== "cm";
  alter.spreadUnit = toCm ? "cm" : "in";
  alter.spreadAmount = toCm ? Number((alter.spreadAmount * 2.54).toFixed(1)) : Number((alter.spreadAmount / 2.54).toFixed(2));
  onChange();
  redraw();
}

/** One unit for the boxes before it. */
function unitAfterBoxes(unit: "in" | "cm", toggle: () => void): HTMLElement {
  const dropdown = renderUnitDropdown(["in", "cm"], unit, toggle, { label: t("Common.unit"), title: t("Common.unit") });
  dropdown.classList.add("edit-pair-unit");
  return dropdown;
}

/**
 * The amount's unit on its own, after the boxes when more than one is measured in it. With
 * `seamAllowance`, that's one of them.
 */
export function amountUnit(onChange: () => void, redraw: () => void, seamAllowance = false): HTMLElement {
  const unit = AlterEngine.alterState.spreadUnit === "cm" ? "cm" : "in";
  return unitAfterBoxes(unit, () => {
    if (seamAllowance) convertSeamAllowance(unit === "cm" ? "in" : "cm");
    toggleAmountUnit(onChange, redraw);
  });
}

/**
 * Apply is ready once there's something to do, and the step's row says how much. Set here, not by
 * drawing the toolbar again, so the field being typed in stays as it is.
 */
export function showIfReady() {
  const apply = document.querySelector<HTMLButtonElement>(".edit-alter-apply");
  if (apply) apply.disabled = !AlterEngine.isAlterationReady();
  showOpenStepAmount();
}

/**
 * How much to spread (or overlap), in its unit, to the nearest `parts` of an inch. With
 * `sharedUnit`, it has no unit of its own: `amountUnit` follows the boxes.
 */
export function alterAmount(onChange: () => void, redraw: () => void, parts?: number, sharedUnit = false): HTMLElement {
  const alter = AlterEngine.alterState;
  const unit = alter.spreadUnit === "cm" ? "cm" : "in";
  // A princess seam's small bust: this much comes off each panel seam's curve.
  const shave = alter.mode === "bust_adjustment" && AlterEngine.isPrincess(alter.bustPatternType) && alter.spreadDirection === "remove";
  const stepper = renderStepper(alter.spreadAmount, 0, 50, (val) => {
    alter.spreadAmount = val;
    onChange();
    showIfReady();
  }, unit === "cm" ? 0.5 : 0.125, false, (v) => AlterEngine.formatFractionOrDecimal(v, unit, parts), {
    ...(shave ? { prefix: t("Bust.takeIn") } : {}),
    ...(sharedUnit ? {} : { unit, onToggleUnit: () => toggleAmountUnit(onChange, redraw) }),
  });
  stepper.querySelector("input")?.setAttribute("aria-label", shave ? t("Bust.takeInTitle") : t("Edit.amount"));
  if (shave) stepper.title = t("Bust.takeInTitle");
  return stepper;
}

/** The seam allowance in inches or cm, rounded as it'd be written in that unit. */
function convertSeamAllowance(unit: "in" | "cm") {
  if (AlterEngine.getSeamAllowanceUnit() === unit) return;
  const v = AlterEngine.getSeamAllowanceValue();
  AlterEngine.useSeamAllowance(unit === "cm" ? `${Number((v * 2.54).toFixed(1))} cm` : `${Number((v / 2.54).toFixed(3))} in`, unit);
}

/** The seam allowance's unit on its own, after the boxes, for an added seam: its distance is in it too. */
export function seamAllowanceUnit(actions: EditActions): HTMLElement {
  const unit = AlterEngine.getSeamAllowanceUnit();
  return unitAfterBoxes(unit, () => {
    convertSeamAllowance(unit === "cm" ? "in" : "cm");
    AlterEngine.refreshAlteration();
    actions.refresh();
    actions.refreshCanvas();
  });
}

/**
 * The seam allowance, shown in `unit`, with no unit of its own: the toolbar's one unit follows the
 * boxes. `title` says what it's for.
 */
export function seamAllowanceStepper(title: string, actions: EditActions, unit: "in" | "cm"): HTMLElement {
  // Set in the other unit before (in a saved step, say), it's shown in this one, the same size.
  const value = AlterEngine.getSeamAllowanceValue(unit);
  const sa = renderStepper(value, 0, 20, (val) => {
    AlterEngine.setSeamAllowance(`${val} ${unit}`, unit);
    actions.refreshCanvas();
  }, unit === "cm" ? 0.25 : 0.125, false, (v) => AlterEngine.formatFractionOrDecimal(v, unit), { prefix: "SA" });
  sa.querySelector("input")?.setAttribute("aria-label", title);
  sa.title = title;
  return sa;
}

/** The seam allowance an alteration's cuts hinge in, in the amount's unit. */
export function hingeAllowance(actions: EditActions): HTMLElement {
  return seamAllowanceStepper(t("Edit.bustSeamAllowance"), actions, AlterEngine.alterState.spreadUnit === "cm" ? "cm" : "in");
}

/** Add or take out: spread or overlap, or a full or small bust or bicep. */
export function alterDirection(add: { text: string; label: string }, remove: { text: string; label: string }, onChange: () => void) {
  const alter = AlterEngine.alterState;
  return renderSegmentedControl<"add" | "remove">({
    options: [
      { value: "add", ...add },
      { value: "remove", ...remove },
    ],
    value: alter.spreadDirection === "remove" ? "remove" : "add",
    onChange: (d) => {
      alter.spreadDirection = d;
      onChange();
    },
    ariaLabel: t("Edit.direction"),
    className: "edit-alter-direction",
  });
}

/** On a piece with several sizes: that the dart's on the largest, and how to have it in another. */
export function sizesNote(): HTMLElement[] {
  return AlterEngine.onLargestSize() ? [el("span", { class: "edit-blend-problem edit-dart-sizes-note" }, [t("Dart.largestSize")])] : [];
}
