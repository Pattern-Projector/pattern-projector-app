/**
 * Which layers each piece shows. A piece shows the pattern's layers until it's changed; then what
 * was changed is its own (PieceLayers in pattern-layers.ts, which is how it's saved).
 */
import { isSetAsideLayer, type PatternLayer, type PieceLayers } from "@/lib/pattern-layers";

/** Whether a layer is shown on a piece. */
export function isShownOnPiece(layer: PatternLayer, piece: string, pieceLayers: PieceLayers): boolean {
  if (isSetAsideLayer(layer.id)) return layer.visible;
  return pieceLayers[piece]?.[layer.id] ?? layer.visible;
}

/** Without a piece's own layers: it shows the pattern's again. */
export function withoutPieceLayers(pieceLayers: PieceLayers, piece: string): PieceLayers {
  const { [piece]: _, ...others } = pieceLayers;
  return others;
}

/**
 * Shows or hides layers (`ids`) on one piece. The sizes (`sizeIds`) are kept together: changing one
 * makes them all the piece's own, so a size picked later for the pattern leaves the piece as it is.
 * What comes out the same as the pattern isn't kept, so the piece goes back to following it.
 */
export function setPieceLayers(
  pieceLayers: PieceLayers,
  change: { piece: string; ids: readonly string[]; visible: boolean },
  layers: readonly PatternLayer[],
  sizeIds: readonly string[],
): PieceLayers {
  const { piece, visible } = change;
  const own: Record<string, boolean> = { ...pieceLayers[piece] };
  const sizes = layers.filter((l) => sizeIds.includes(l.id));
  const changed = layers.filter((l) => change.ids.includes(l.id) && !isSetAsideLayer(l.id));

  if (changed.some((l) => sizes.includes(l))) {
    for (const size of sizes) own[size.id] = changed.includes(size) ? visible : isShownOnPiece(size, piece, pieceLayers);
    if (sizes.every((size) => own[size.id] === size.visible)) for (const size of sizes) delete own[size.id];
  }
  for (const layer of changed) {
    if (sizes.includes(layer)) continue;
    if (visible === layer.visible) delete own[layer.id];
    else own[layer.id] = visible;
  }

  const others = withoutPieceLayers(pieceLayers, piece);
  return Object.keys(own).length > 0 ? { ...others, [piece]: own } : others;
}
