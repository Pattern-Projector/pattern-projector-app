import type { Drag, ToolContext } from "../drag";

/**
 * A drag that works an alteration out again as it moves (`follow`), so it's done once a frame
 * for where the pointer has got to, not for every move event between frames.
 */
export function frameDrag(ctx: ToolContext, follow: (pt: paper.Point) => void): Drag {
  let latest: { e: PointerEvent; pt: paper.Point } | null = null;
  let frame = 0;
  const apply = () => {
    frame = 0;
    if (!latest) return;
    const { e, pt } = latest;
    latest = null;
    follow(pt);
    ctx.deps.renderDrawings();
    ctx.magnifier.updateMagnifier(e);
    // Its amounts, and whether it can be applied. The drawer takes longer, so it waits for the end.
    ctx.deps.refreshToolbar?.();
  };
  return {
    move: (e, pt) => {
      latest = { e, pt };
      if (!frame) frame = requestAnimationFrame(apply);
    },
    end: () => {
      if (frame) cancelAnimationFrame(frame);
      apply();
      ctx.magnifier.hideMagnifier();
      ctx.redraw();
    },
    cancel: () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      latest = null;
      ctx.redraw();
    },
  };
}
