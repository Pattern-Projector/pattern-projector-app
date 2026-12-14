/**
 * The seam allowance the alterations share: cuts hinge inside it, and an added seam adds it.
 * Changing it works the open alteration out again.
 */
import { alterState } from "./state";
import { useSeamAllowance } from "./utils";
import { openDefinition } from "./registry";

/** Works the open alteration out again, as it's set now. */
export function refreshAlteration() {
  openDefinition()?.refresh();
}

export function getSeamAllowanceUnit(): "in" | "cm" {
  return alterState.seamAllowanceUnit || "in";
}

export function setSeamAllowanceUnit(unit: "in" | "cm") {
  alterState.seamAllowanceUnit = unit;
  alterState.seamAllowanceStr = `${getSeamAllowanceValue()} ${unit}`;
}

export function setSeamAllowance(val: string) {
  useSeamAllowance(val);
  refreshAlteration();
}

export function getSeamAllowanceValue(): number {
  const px = alterState.seamAllowancePx;
  if (getSeamAllowanceUnit() === "cm") return Number(((px / 96) * 2.54).toFixed(2));
  return Number((px / 96).toFixed(3));
}
