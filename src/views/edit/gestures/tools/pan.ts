/** A drag that pans the canvas. */
import * as Engine from "@/views/edit/engine";
import type { Drag, ToolContext } from "../drag";

type ScreenPoint = Pick<PointerEvent, "clientX" | "clientY">;

/** How far on screen the pointer has gone since it was last asked, starting from `from`. */
export function screenSteps(from: ScreenPoint) {
  let last = { x: from.clientX, y: from.clientY };
  return (e: ScreenPoint) => {
    const step = { x: e.clientX - last.x, y: e.clientY - last.y };
    last = { x: e.clientX, y: e.clientY };
    return step;
  };
}

/** Pans from `from`. If it's let go without being dragged, it was a tap: `onTap`. */
export function panDrag(ctx: ToolContext, from: ScreenPoint, onTap?: (pt: paper.Point) => void): Drag {
  const step = screenSteps(from);
  return {
    isPan: true,
    anyTool: true,
    move: (e) => {
      const { x, y } = step(e);
      Engine.settings.panX += x;
      Engine.settings.panY += y;
      ctx.deps.updateTransform();
      ctx.magnifier.refreshMagnifier();
    },
    end: (_e, pt, wasTap) => {
      if (wasTap) onTap?.(pt);
    },
    cancel: () => {},
  };
}
