/** Cleaning up a pattern's outlines all at once, as someone does who presses Clean up and then Apply. */
import { planCleanUp, type CleanUpPlan } from "./clean-up";
import type { CleanedUp } from "./clean-up-apply";
import { applyCleanUp, draftCleanUp, toggleCleanUpPiece, toggleCleanUpSize } from "./clean-up-draft";

/** What to leave unticked: pieces, by their id, and sizes, by their place in the plan's. */
interface Unticked {
  pieces?: readonly string[];
  sizes?: readonly number[];
}

export function cleanUpOutlines(plan: CleanUpPlan = planCleanUp(), { pieces = [], sizes = [] }: Unticked = {}): CleanedUp {
  draftCleanUp(plan);
  pieces.forEach(toggleCleanUpPiece);
  sizes.forEach(toggleCleanUpSize);
  return applyCleanUp();
}
