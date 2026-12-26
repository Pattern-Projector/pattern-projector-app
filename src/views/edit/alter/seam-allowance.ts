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

export function setSeamAllowance(val: string, unit = getSeamAllowanceUnit()) {
  useSeamAllowance(val, unit);
  refreshAlteration();
}

/** The seam allowance as a number, in its own unit unless another's asked for. */
export function getSeamAllowanceValue(unit = getSeamAllowanceUnit()): number {
  const px = alterState.seamAllowancePx;
  if (unit === "cm") return Number(((px / 96) * 2.54).toFixed(2));
  return Number((px / 96).toFixed(3));
}
