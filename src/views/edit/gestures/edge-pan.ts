/** Pans the canvas while something's dragged to its edge, so the drag can carry on past what's in view. */
import * as Engine from "@/views/edit/engine";
import type { ToolContext } from "./drag";

type ScreenPoint = { x: number; y: number };

/** How near the edge of the canvas panning starts, in screen pixels. */
const EDGE_PX = 40;
/** How fast it pans at the edge and past it, in screen pixels a second. It's slower further in. */
const FASTEST = 900;
/** The longest a frame counts for: after a slow one, the pattern doesn't jump. */
const LONGEST_FRAME_MS = 50;

/** How fast to pan along one axis, from -1 to 1. Only once the pointer's gone towards that edge from where it was pressed. */
function speedAlong(at: number, from: number, start: number, end: number): number {
  if (at < from && at < start + EDGE_PX) return Math.min(1, (start + EDGE_PX - at) / EDGE_PX);
  if (at > from && at > end - EDGE_PX) return -Math.min(1, (at - (end - EDGE_PX)) / EDGE_PX);
  return 0;
}

/**
 * For a drag that started at `from`: `follow` each move, and `stop` when it ends. While the pointer's held at an
 * edge the canvas pans, and `onPan` hears where the pointer is on screen each time, as it's somewhere else on the
 * pattern then.
 */
export function panAtEdges(ctx: ToolContext, from: PointerEvent, onPan: (at: ScreenPoint) => void) {
  const { activeTool } = Engine.settings;
  const pressed = { x: from.clientX, y: from.clientY };
  let at = pressed;
  let frame = 0;
  let last = 0;

  const speed = (): ScreenPoint => {
    const view = ctx.wrapper.getBoundingClientRect();
    if (view.width === 0 || view.height === 0) return { x: 0, y: 0 };
    return { x: speedAlong(at.x, pressed.x, view.left, view.right), y: speedAlong(at.y, pressed.y, view.top, view.bottom) };
  };

  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  const step = (now: number) => {
    frame = 0;
    const { x, y } = speed();
    if ((x === 0 && y === 0) || Engine.settings.activeTool !== activeTool) return;
    const s = Engine.settings;
    const before = { x: s.panX, y: s.panY };
    const far = (FASTEST * Math.min(LONGEST_FRAME_MS, Math.max(0, now - last))) / 1000;
    last = now;
    s.panX += x * far;
    s.panY += y * far;
    ctx.deps.updateTransform();
    // The pan stops where the pattern would leave the view.
    if (s.panX !== before.x || s.panY !== before.y) onPan(at);
    frame = requestAnimationFrame(step);
  };

  return {
    follow: (e: PointerEvent) => {
      at = { x: e.clientX, y: e.clientY };
      const { x, y } = speed();
      if (frame || (x === 0 && y === 0)) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    },
    stop,
  };
}
