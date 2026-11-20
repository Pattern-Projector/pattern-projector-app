/**
 * Which pieces are shown, when not all of them are: only the one being looked at in Check pieces,
 * and in Lay out only the pieces cut from the fabric being laid out. They're hidden only on screen
 * (see withFocusShown), so the history and the saved pattern keep every piece. Safe to run again
 * after anything redraws or restores the pattern.
 */
import { getCheckedPiece, isCheckingPieces } from "./check-pieces";
import { getCutRow, getLayoutPieces } from "./layout-copies";
import { getFocusHidden, paperScope, setFocusHidden, settings } from "./state";

export function syncFocus() {
  if (!paperScope?.project) return;
  const wanted = new Set<paper.Layer>();
  const checked = isCheckingPieces() ? getCheckedPiece() : null;
  if (checked) {
    for (const layer of paperScope.project.layers) {
      if (layer.name !== "Background" && layer !== checked) wanted.add(layer);
    }
  } else if (settings.activeTool === "layout") {
    for (const piece of getLayoutPieces()) {
      if (!piece.data?.isMarkings && piece.name !== "Markings" && !getCutRow(piece)) wanted.add(piece);
    }
  }
  // Shown again: what was hidden for this and isn't now (but not what's hidden in the pattern).
  for (const layer of getFocusHidden()) {
    if (!wanted.has(layer) && layer.isInserted()) layer.visible = !settings.hiddenPieceNames?.includes(layer.name);
  }
  for (const layer of wanted) layer.visible = false;
  if (checked) checked.visible = true;
  setFocusHidden([...wanted]);
}
