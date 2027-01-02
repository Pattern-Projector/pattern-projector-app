/** What the edit view's gestures share: what the view gives them, and where the pointer is. */
import type { ShortcutId } from "@/lib/shortcuts";
import type { MagnifierCallout } from "@/lib/magnifier";
import * as Engine from "@/views/edit/engine";
import paper from "paper";
import type { PenNudge } from "../pen-nudge";

export interface EditGestureDeps {
  canvas?: HTMLCanvasElement;
  magnifier?: HTMLElement;
  magCanvas?: HTMLCanvasElement;
  callout?: MagnifierCallout;
  /** Pen: the loupe with arrows for moving the point just dropped (touch). */
  penNudge?: PenNudge | null;
  updateTransform: () => void;
  renderDrawings: () => void;
  refreshUI?: () => void;
  /** Brings just the toolbar up to date: quick enough to do as something's dragged. */
  refreshToolbar?: () => void;
  onSave?: () => void;
  /** A shortcut from the registry (src/lib/shortcuts.ts) for the view to handle: true if it did. */
  onShortcut?: (id: ShortcutId) => boolean;
  /** Starts Clean up, for a line it has to be done for first. */
  cleanUp?: () => void;
  onFabricPicked?: () => void;
  /** A whole piece was picked on the canvas. */
  onPiecePicked?: (piece: paper.Layer) => void;
  updateCursor?: () => void;
}

/** A place on screen, in the pattern. */
export function viewToProject(wrapper: HTMLElement, x: number, y: number): paper.Point {
  if (!Engine.paperScope) return new paper.Point(0, 0);
  const rect = wrapper.getBoundingClientRect();
  return Engine.paperScope.view.viewToProject(new paper.Point(x - rect.left, y - rect.top));
}
