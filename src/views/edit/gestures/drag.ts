/**
 * A drag under way. A press that starts one returns it, and only it hears about that press from
 * then on: where the pointer goes, and how it ends. What it needs to remember stays inside it.
 */
import type { EditGestureDeps } from "./context";
import type { createGestureCursor } from "./cursor";
import type { createGestureMagnifier } from "./magnifier";

export interface Drag {
  move: (e: PointerEvent, pt: paper.Point) => void;
  /** Let go. `wasTap`: the pointer didn't go far enough to be a drag. */
  end: (e: PointerEvent, pt: paper.Point, wasTap: boolean) => void;
  /** The system cancelled it, a mouse left the canvas, or the tool changed. */
  cancel: () => void;
  /** A second finger landed, where that's not the same as cancelling. */
  interrupt?: () => void;
  /** Follows every move from the first, not only once it's gone far enough to be a drag. */
  immediate?: boolean;
  /** Carries on if the tool's switched (by key) part way through. */
  anyTool?: boolean;
  /** It's panning the canvas. */
  isPan?: boolean;
  /** Enter or Escape cancels it. */
  cancelsOnKey?: boolean;
  /** It's moving one of the bust template's marks: undo takes the template away. */
  isBustMark?: boolean;
}

/** What a press did: started a drag, or (null) was all dealt with. */
export type Press = Drag | null;

/** What the tools get to work with. */
export interface ToolContext {
  /** The canvas's element. */
  wrapper: HTMLElement;
  deps: EditGestureDeps;
  /** Draws the canvas again, and brings the toolbar and drawer up to date. */
  redraw: () => void;
  magnifier: ReturnType<typeof createGestureMagnifier>;
  cursor: ReturnType<typeof createGestureCursor>;
  /** On a touch screen, shows the arrows round a loupe that move what's picked a pixel at a time. */
  showNudge: (e: PointerEvent) => void;
  /** Keeps hearing from the pointer if it leaves the canvas. */
  capture: (e: PointerEvent) => void;
}
