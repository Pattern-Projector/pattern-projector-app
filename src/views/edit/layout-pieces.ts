/**
 * Choosing pieces on the fabric layout: each piece coloured on the canvas with what it's cut as
 * (outlined dashed while that's a guess), and a tap on a piece opens its cutting in the drawer.
 * A drag still moves the piece.
 */
import * as Engine from "./engine";
import { PIECE_PALETTE } from "./find-pieces";
import { describeCutting, getOpenCuttingPiece, handleCuttingTap, openCuttingAt, setOpenCuttingPiece } from "./cutting";

export function isChoosingPieces(): boolean {
  return Engine.settings.activeTool === "layout";
}

/** The piece a layer shows: itself, or the piece a copy was made from. */
function pieceOf(layer: paper.Layer): paper.Layer | null {
  if (!Engine.isLayoutCopy(layer)) return layer;
  return Engine.getLayoutPieces().find((l) => l.name === layer.data.layoutCopyOf) ?? null;
}

/** Draws each piece's colour, name and cut choice, and the fold of pieces cut on the fold. */
export function renderLayoutChoices(host: paper.Group | paper.Layer) {
  host.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutChoice }).forEach((i) => i.remove());
  const scope = Engine.paperScope;
  if (!scope || !isChoosingPieces()) return;
  const zoom = Math.max(0.05, Engine.settings.zoom || 1);
  const mark = <T extends paper.Item>(item: T): T => {
    item.data = { isHelper: true, isLayoutChoice: true };
    host.addChild(item);
    return item;
  };
  const pieces = Engine.getLayoutPieces().filter((l) => l.visible !== false);
  const copies = scope.project.layers.filter((l) => Engine.isLayoutCopy(l));

  const open = getOpenCuttingPiece();
  pieces.forEach((piece, idx) => {
    const { rows, confirmed } = Engine.getCutting(piece);
    const left = rows.length === 0;
    const color = left ? "#6b7280" : PIECE_PALETTE[idx % PIECE_PALETTE.length];
    const shapes = [piece, ...copies.filter((c) => c.data.layoutCopyOf === piece.name)];
    const halves = piece.getItems({ match: (i: paper.Item) => !!i.data?.isLayoutHalf });
    for (const outline of [...shapes, ...halves].map((root) => Engine.getPieceOutline(root))) {
      if (!outline) continue;
      const shape = mark(outline.clone({ insert: false, deep: false }) as paper.Path);
      shape.fillColor = new scope.Color(color);
      shape.fillColor.alpha = left ? 0.04 : 0.16;
      shape.strokeColor = new scope.Color(color);
      shape.strokeWidth = piece === open ? 4 : 2;
      shape.strokeScaling = false;
      // Left out, or a guess nobody has looked at: dashed.
      shape.dashArray = left || !confirmed ? [6, 5] : [];
    }

    // (The open piece's fold is drawn with its other lines: see renderCuttingChoices.)
    if (piece !== open && rows.some((r) => r.onFold)) {
      const fold = Engine.getFoldEdge(piece);
      if (fold) {
        const line = mark(new scope.Path.Line(fold.a, fold.b));
        line.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
        line.strokeWidth = 5;
        line.strokeScaling = false;
        line.dashArray = [10, 6];
      }
    }

    const bounds = Engine.getLayerContentBounds(piece);
    if (!bounds) return;
    // The same size on screen however far it's zoomed.
    const size = 13 / zoom;
    mark(new scope.PointText({
      point: bounds.center,
      content: `${piece.name}\n${describeCutting(piece).text}`,
      fillColor: new scope.Color(color),
      fontSize: size,
      fontFamily: "sans-serif",
      fontWeight: "bold",
      justification: "center",
    }));
  });
}

/**
 * The piece or copy pressed at a point while laying out: the one whose outline it's inside (the
 * one on top, where they overlap); otherwise the one with a line nearest, within `tolerance`.
 * Pieces can touch, so being inside one counts before being near another's edge.
 */
export function layoutLayerAt(pt: paper.Point, tolerance: number): paper.Layer | null {
  const layers = Engine.paperScope?.project.layers.filter((l) => l.name !== "Background" && Engine.isLayerVisible(l)) ?? [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const outlines = [layer, ...layer.getItems({ match: (it: paper.Item) => !!it.data?.isLayoutHalf })]
      .map((root) => Engine.getPieceOutline(root));
    if (outlines.some((o) => o?.contains(pt))) return layer;
    // No outline (nothing closed in it): its box.
    if (!outlines[0] && Engine.getLayerContentBounds(layer)?.contains(pt)) return layer;
  }
  let nearest: paper.Layer | null = null;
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

/** The piece (or its copy, or its other half) at a point, as its piece. */
function pieceAt(pt: paper.Point): paper.Layer | null {
  const layer = layoutLayerAt(pt, 0);
  return layer ? pieceOf(layer) : null;
}

/**
 * A tap while laying out: on a line of the piece that's open, that line becomes its fold or
 * grainline; on a piece (or a copy of it), its cutting opens in the drawer; elsewhere, it closes.
 */
export function handleLayoutChoiceTap(pt: paper.Point, zoom: number, onChange: () => void): boolean {
  if (!isChoosingPieces()) return false;
  if (handleCuttingTap(pt, zoom, onChange)) return true;
  const piece = pieceAt(pt);
  if (!piece) {
    if (!getOpenCuttingPiece()) return false;
    setOpenCuttingPiece(null);
    onChange();
    return false;
  }
  openCuttingAt(piece.name);
  return true;
}
