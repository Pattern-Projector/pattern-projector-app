/** The menu of pieces in the Layers tab: which piece the layers are shown or hidden on. */
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { listedPieces, shownPieceName } from "@/views/edit/drawer-alterations";
import { renderPieceMenu } from "@/components/piece-menu";
import { createLayerChoices } from "@/lib/layer-choices";
import { isSetAsideLayer } from "@/lib/pattern-layers";

/** The pieces that can be picked, looked for as the tab is drawn. */
let pieces: paper.Layer[] = [];
/** The pattern whose Layers tab is open. */
let openFor: string | null = null;

/** The pieces being altered, each with the copy that stands in for it. */
function altering(): { piece: string; original: string }[] {
  const { mode, alteredLayerName, originalLayerName, stepPieceName, cfAlteredLayerName, cfOriginalLayerName } = AlterEngine.alterState;
  if (mode === "none") return [];
  return [[alteredLayerName, originalLayerName], [alteredLayerName, stepPieceName], [cfAlteredLayerName, cfOriginalLayerName]].flatMap(
    ([piece, original]) => (piece && original ? [{ piece, original }] : []),
  );
}

export const layerChoices = createLayerChoices({
  layers: () => Engine.settings.patternLayers || [],
  pieces: () => pieces.map((p) => p.name),
  pieceLayers: () => ({ ...Engine.settings.pieceLayers, ...Engine.pieceLayersToSave(pieces) }),
  setPieceLayers: (next) => Engine.takePieceLayers(next, altering()),
});

/** Whether any of a piece is on one of the pattern's layers. */
function isOnLayer(item: paper.Item): boolean {
  const layer = item.data?.layer;
  if (typeof layer === "string") return !isSetAsideLayer(layer);
  return !!item.children?.some(isOnLayer);
}

/** The Layers tab isn't open: opening it chooses a piece again. */
export function closeLayerPieces() {
  openFor = null;
}

/**
 * The menu, or null without pieces on the layers. `bySize`: the sizes are told apart by line
 * style and have no layers yet, so any piece can be picked. When the tab's just been opened, the
 * piece being worked on is picked if it shows its own layers, and otherwise all of them, so
 * nobody changes one piece by mistake.
 */
export function layerPieceMenu(o: { pattern: string; bySize: boolean; pick: () => void; changed: () => void }): HTMLElement | null {
  pieces = listedPieces().filter((p) => o.bySize || isOnLayer(p));
  if (pieces.length === 0) return null;
  if (openFor !== o.pattern) {
    openFor = o.pattern;
    const active = Engine.settings.activeLayerName;
    layerChoices.pick(active && layerChoices.own(active) !== null ? active : null);
  }
  return renderPieceMenu({
    getPieces: () => pieces.map((p) => ({ name: p.name, label: shownPieceName(p), own: layerChoices.own(p.name) })),
    current: layerChoices.piece,
    pick: (piece) => {
      layerChoices.pick(piece);
      o.pick();
    },
    match: () => {
      layerChoices.match();
      o.changed();
    },
  });
}
