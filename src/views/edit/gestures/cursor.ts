/** The cursor over the canvas while something's moved, turned or resized, or Space is held. */
import { getMoveCursor, getResizeCursor, getRotateCursor } from "@/lib/handle-cursor";
import type { EditGestureDeps } from "./context";

export function createGestureCursor(wrapper: HTMLElement, deps: EditGestureDeps) {
  const applyHandleCursor = (kind: "move" | "rotate" | "resize") => {
    wrapper.dataset.cursor = kind;
    const cursor = kind === "move" ? getMoveCursor() : kind === "resize" ? getResizeCursor() : getRotateCursor();
    if (wrapper.style.cursor !== cursor) {
      wrapper.style.cursor = cursor;
    }
    if (deps.canvas && deps.canvas.style.cursor !== cursor) {
      deps.canvas.style.cursor = cursor;
    }
  };

  const applyRotateCursor = () => applyHandleCursor("rotate");

  const restoreCursor = () => {
    delete wrapper.dataset.cursor;
    if (deps.updateCursor) {
      deps.updateCursor();
    } else {
      wrapper.style.cursor = "";
      if (deps.canvas) deps.canvas.style.cursor = "";
    }
  };

  /** Space is held: a drag pans. */
  const applyGrabCursor = () => {
    wrapper.style.cursor = "grab";
    if (deps.canvas) deps.canvas.style.cursor = "grab";
  };

  return { applyHandleCursor, applyRotateCursor, restoreCursor, applyGrabCursor };
}
