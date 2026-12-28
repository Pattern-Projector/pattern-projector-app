/**
 * Keep as another piece: applies the alteration being made, then starts it again on a new copy of
 * the piece as it was before any alterations. A piece with several places to cut can then be kept
 * in more than one version, each a piece of its own.
 */
import * as Engine from "@/views/edit/engine";
import { t } from "@/lib/i18n";
import { alterState } from "./state";
import { layerNamed } from "./dart-geometry";
import { commitAlteration, startAlteration } from "./lifecycle";
import { originalOf } from "./steps";

/** What a copy keeps of how its piece is cut. */
const CUTTING_DATA = ["cutInfo", "cutting", "layout"];

/** A name for another version of a piece: "Back 2", then "Back 3" (and not "Back 2 2"). */
function versionName(original: paper.Layer): string {
  const numbered = original.data?.madeByHand ? original.name.match(/^(.+) \d+$/) : null;
  return Engine.uniquePieceName(numbered && layerNamed(numbered[1]) ? numbered[1] : original.name);
}

/** Does that, and returns the names of the piece that's kept and the new one. Null if there was nothing to apply. */
export function keepAsAnotherPiece(): { kept: string; next: string } | null {
  const { mode } = alterState;
  if (mode === "none") return null;
  commitAlteration();
  const kept = Engine.getActiveLayer();
  const original = layerNamed(originalOf(kept));
  if (alterState.mode !== "none" || !kept || !original) return null;
  Engine.paperScope!.project.deselectAll();
  const next = Engine.copyPiece(original, versionName(original));
  // How it's cut can have been changed since the piece was first altered.
  for (const key of CUTTING_DATA) if (kept.data?.[key] !== undefined) next.data[key] = structuredClone(kept.data[key]);
  // Looked over already, on the piece that's kept.
  if (Engine.getCutting(kept).confirmed) Engine.confirmPiece(next);
  Engine.pushHistory(t("Edit.historyAddPiece"));
  startAlteration(mode);
  return { kept: kept.name, next: next.name };
}
