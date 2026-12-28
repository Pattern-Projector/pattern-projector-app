/** Cleaning up a pattern's outlines all at once, as someone does who presses Clean up and then Apply. */
import { planCleanUp, type CleanUpPlan } from "./clean-up";
import type { CleanedUp } from "./clean-up-apply";
import { applyCleanUp, draftCleanUp } from "./clean-up-draft";

export function cleanUpOutlines(plan: CleanUpPlan = planCleanUp()): CleanedUp {
  draftCleanUp(plan);
  return applyCleanUp();
}
