/**
 * What waits while there's an unfinished clean-up (engine/clean-up-draft.ts): it's about the lines the
 * pattern has, so they're to stay as they are until it's applied or cancelled. Moving, turning and
 * flipping a whole piece takes it along, so that doesn't wait.
 */
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { isCleaningUp } from "./clean-up-panel";
import * as Engine from "./engine";

const say = () => showToast(t("Edit.cleanUpFirst"), 4000);

/** Says to finish the clean-up first. False when there's none, so nothing has to wait. */
export function waitForCleanUp(): boolean {
  if (!isCleaningUp()) return false;
  say();
  return true;
}

/** The same, for a line: only one the clean-up's about has to wait. */
export function lineWaitsForCleanUp(line: paper.Item | null | undefined): boolean {
  if (!Engine.isHeldLine(line)) return false;
  say();
  return true;
}

/** The same, for deleting a piece. */
export function pieceWaitsForCleanUp(piece: paper.Layer): boolean {
  if (!Engine.hasHeldLines(piece)) return false;
  say();
  return true;
}
