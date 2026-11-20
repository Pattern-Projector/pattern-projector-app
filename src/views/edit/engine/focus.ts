/**
 * Which pieces are shown in Lay out: only those cut from the fabric being laid out. They're hidden
 * only on screen (see withFocusShown), so the history and the saved pattern keep every piece. Safe
 * to run again after anything redraws or restores the pattern.
 */
import { getCutRow, getLayoutPieces, isCutPiece } from "./layout-copies";
import { getFocusHidden, paperScope, setFocusHidden, settings } from "./state";

export function syncFocus() {
  if (!paperScope?.project) return;
  const wanted = new Set<paper.Layer>();
  if (settings.activeTool === "layout") {
    for (const piece of getLayoutPieces()) {
      // Markings stay: they're drawn on the pieces.
      if (!(piece.data?.isMarkings || piece.name === "Markings") && (!isCutPiece(piece) || !getCutRow(piece))) wanted.add(piece);
    }
  }
  // Shown again: what was hidden for this and isn't now (but not what's hidden in the pattern).
  for (const layer of getFocusHidden()) {
    if (!wanted.has(layer) && layer.isInserted()) layer.visible = !settings.hiddenPieceNames?.includes(layer.name);
  }
  for (const layer of wanted) layer.visible = false;
  setFocusHidden([...wanted]);
}
