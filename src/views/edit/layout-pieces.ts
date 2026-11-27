/**
 * Finding the piece, or the copy on a fabric, at a point on the canvas.
 */
import * as Engine from "./engine";

/**
 * The piece or copy pressed at a point: the one whose outline it's inside (the one on top, where
 * they overlap); otherwise the one with a line nearest, within `tolerance`. Pieces can touch, so
 * being inside one counts before being near another's edge. Only the copies with `copiesOnly`.
 */
export function layoutLayerAt(pt: paper.Point, tolerance: number, copiesOnly = false): paper.Group | null {
  const pieces = copiesOnly ? [] : Engine.paperScope?.project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l)) ?? [];
  const layers: paper.Group[] = [...pieces, ...Engine.layoutCopies()];
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const outlines = [layer, ...layer.getItems({ match: (it: paper.Item) => !!it.data?.isLayoutHalf })]
      .map((root) => Engine.getPieceOutline(root));
    if (outlines.some((o) => o?.contains(pt))) return layer;
    // No outline (nothing closed in it): its box.
    if (!outlines[0] && Engine.getLayerContentBounds(layer)?.contains(pt)) return layer;
  }
  let nearest: paper.Group | null = null;
  let nearestDist = tolerance;
  for (const layer of layers) {
    for (const { path } of Engine.getPieceShapes(layer)) {
      const d = path.getNearestPoint(pt)?.getDistance(pt) ?? Infinity;
      if (d <= nearestDist) {
        nearest = layer;
        nearestDist = d;
      }
    }
  }
  return nearest;
}
