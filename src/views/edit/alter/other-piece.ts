/**
 * A second piece altered with the first, in the same view: a princess seam's centre front, or the
 * piece across the seam from a fish-eye dart. A copy of it is altered alongside the first's
 * (alterState.cfAlteredLayerName, made from cfOriginalLayerName). An alteration made on two pieces
 * isn't a step (its `stepFor` says so); both pieces are changed and taken back together.
 */
import * as Engine from "@/views/edit/engine";
import { alterState } from "./state";
import { alteredName, withoutAltered } from "./utils";

/** The other piece chosen: a copy of it shown, to alter with the first. */
export function chooseOtherPiece(layer: paper.Layer) {
  const scope = Engine.paperScope;
  if (!scope?.project) return;
  clearOtherPiece();
  const copy = new scope.Layer();
  copy.name = alteredName(withoutAltered(layer.name));
  Engine.copyPieceLayers(layer, copy);
  for (const item of layer.children) {
    if (item.data?.isHelper || item.data?.isBustPointMark || item.name === "fabricBoundary" || Engine.isSetAside(item)) continue;
    const cloned = item.clone({ insert: false, deep: true });
    cloned.selected = false;
    copy.addChild(cloned);
  }
  copy.insertAbove(layer);
  layer.visible = false;
  // Shown again if the alteration's cancelled.
  if (!alterState.hiddenPieceNames.includes(layer.name)) alterState.hiddenPieceNames.push(layer.name);
  alterState.cfOriginalLayerName = layer.name;
  alterState.cfAlteredLayerName = copy.name;
  // The first piece's layer stays the one being worked on.
  if (alterState.alteredLayerName) Engine.settings.activeLayerName = alterState.alteredLayerName;
}

/** No other piece any more: its copy goes. The piece stays put away, like the rest, until the alteration's finished. */
export function clearOtherPiece() {
  const layers = Engine.paperScope?.project.layers ?? [];
  layers.find((l) => l.name === alterState.cfAlteredLayerName)?.remove();
  alterState.cfOriginalLayerName = null;
  alterState.cfAlteredLayerName = null;
}

/**
 * Once both are made: the other piece is changed or taken back with `piece`, and was made from its
 * own piece, which is put away.
 */
export function finishOtherPiece(piece: paper.Layer) {
  const layers = Engine.paperScope?.project.layers ?? [];
  const other = layers.find((l) => l.name === alterState.cfAlteredLayerName);
  if (other) {
    other.data = { ...other.data, alterationRecord: { ...other.data.alterationRecord, originalLayerName: alterState.cfOriginalLayerName, partOf: piece.name } };
  }
  const original = layers.find((l) => l.name === alterState.cfOriginalLayerName);
  if (original) original.visible = false;
  if (other) Engine.bringOriginalLines(original, other);
}
