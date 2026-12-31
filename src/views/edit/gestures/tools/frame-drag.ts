import type { Drag, ToolContext } from "../drag";

/** A move that takes longer than this (ms) to follow in full is too slow to do for every frame. */
const TOO_SLOW = 60;
/** The first move also gets things ready for the rest, so it can take this long (ms). */
const FIRST_TOO_SLOW = 250;
/** How long the pointer rests (ms) before a slow piece is worked out where it is. */
const RESTED = 150;

/** What a drag does besides following the pointer. */
interface FrameDragOptions {
  /** What's done as it's let go of, before everything's drawn. */
  drop?: () => void;
  /** Moves just the drawn mark to the pointer, for when following in full is too slow. False if it can't. */
  moveMark?: (pt: paper.Point) => boolean;
}

/**
 * A drag that works an alteration out again as it moves (`follow`), so it's done once a frame
 * for where the pointer has got to, not for every move event between frames. On a big pattern or
 * a slow phone even that falls behind: then just the mark keeps up with the pointer, and the rest
 * is worked out when it rests or is let go of.
 */
export function frameDrag(ctx: ToolContext, follow: (pt: paper.Point) => void, { drop, moveMark }: FrameDragOptions = {}): Drag {
  let latest: { e: PointerEvent; pt: paper.Point } | null = null;
  let frame = 0;
  let rest = 0;
  /** How long the last full move took, from its start to the next frame. */
  let took = 0;
  let isFirst = true;

  const inFull = () => {
    if (!latest) return;
    const { e, pt } = latest;
    latest = null;
    const start = performance.now();
    const limit = isFirst ? FIRST_TOO_SLOW : TOO_SLOW;
    isFirst = false;
    follow(pt);
    ctx.deps.renderDrawings();
    ctx.magnifier.updateMagnifier(e);
    // Its amounts, and whether it can be applied. The drawer takes longer, so it waits for the end.
    ctx.deps.refreshToolbar?.();
    took = 0;
    requestAnimationFrame(() => {
      const ms = performance.now() - start;
      took = ms > limit ? ms : 0;
    });
  };
  const onFrame = () => {
    frame = 0;
    if (!latest) return;
    if (!took || !moveMark?.(latest.pt)) return inFull();
    ctx.deps.renderDrawings();
    ctx.magnifier.updateMagnifier(latest.e);
    rest = window.setTimeout(inFull, RESTED);
  };
  const stopWaiting = () => {
    if (frame) cancelAnimationFrame(frame);
    clearTimeout(rest);
    frame = 0;
  };
  return {
    move: (e, pt) => {
      latest = { e, pt };
      clearTimeout(rest);
      if (!frame) frame = requestAnimationFrame(onFrame);
    },
    end: () => {
      stopWaiting();
      inFull();
      ctx.magnifier.hideMagnifier();
      drop?.();
      ctx.redraw();
    },
    cancel: () => {
      stopWaiting();
      latest = null;
      drop?.();
      ctx.redraw();
    },
  };
}
