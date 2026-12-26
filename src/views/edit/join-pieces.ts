/**
 * Joining pieces after a split, from a piece's ⋮ menu: the piece is picked, a tap on another piece
 * (on the canvas or in the drawer) picks it too or lets it go, and Join makes them one piece.
 * A drag still pans. Taken from the Split wizard's Join, with the same toolbar.
 */
import { waitForCleanUp } from "@/views/edit/clean-up-wait";
import * as Engine from "./engine";
import { layoutLayerAt } from "./layout-pieces";
import { renderJoinToolbar } from "./join-toolbar";

interface JoinActions {
  refresh: () => void;
  refreshCanvas: () => void;
}

/** The pieces picked, the first one first; null when not joining. */
let picked: paper.Layer[] | null = null;

export function isJoiningPieces(): boolean {
  return picked !== null;
}

export function isPickedToJoin(layer: paper.Layer): boolean {
  return !!picked?.includes(layer);
}

/** Starts joining, with this piece picked. */
export function startJoiningPieces(layer: paper.Layer): void {
  if (waitForCleanUp()) return;
  Engine.paperScope?.project.deselectAll();
  Engine.setPiecePicked(false);
  picked = [layer];
}

/** Stops without joining (Cancel, Escape, another tool), if joining. */
export function cancelJoiningPieces(): boolean {
  if (!picked) return false;
  picked = null;
  return true;
}

/** Picks a piece, or lets it go. Altered pieces can't be joined, so aren't picked. */
export function toggleJoinPiece(layer: paper.Layer): void {
  if (!picked || !Engine.canJoinPiece(layer)) return;
  picked = picked.includes(layer) ? picked.filter((l) => l !== layer) : [...picked, layer];
}

/** A tap while joining: on a piece, it's picked or let go. Returns true while joining. */
export function handleJoinPiecesTap(pt: paper.Point, zoom: number): boolean {
  if (!picked) return false;
  const layer = layoutLayerAt(pt, 8 / Math.max(0.05, zoom));
  if (layer && layer.className === "Layer") toggleJoinPiece(layer as paper.Layer);
  return true;
}

/** The picked pieces outlined and filled in one colour, on top of each, so they read as one piece. */
export function renderJoinChoices(): void {
  const scope = Engine.paperScope;
  if (!scope) return;
  scope.project.getItems({ match: (i: paper.Item) => !!i.data?.isJoinChoice }).forEach((i) => i.remove());
  for (const layer of picked ?? []) {
    for (const { path } of Engine.getPieceOutlines(layer)) {
      const shape = path.clone({ insert: false, deep: false }) as paper.Path;
      shape.data = { isHelper: true, isJoinChoice: true };
      const fill = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      fill.alpha = 0.18;
      shape.fillColor = fill;
      shape.strokeColor = new scope.Color(Engine.EDIT_ANNOTATION_COLOR);
      shape.strokeWidth = 4;
      shape.strokeScaling = false;
      layer.addChild(shape);
    }
  }
}

export function renderJoinPiecesToolbar(actions: JoinActions): HTMLElement {
  const done = () => {
    actions.refresh();
    actions.refreshCanvas();
  };
  return renderJoinToolbar(
    picked?.length ?? 0,
    () => {
      cancelJoiningPieces();
      done();
    },
    () => {
      const layers = picked ?? [];
      picked = null;
      if (Engine.joinPieceLayers(layers)) Engine.saveSettings();
      done();
    },
  );
}
