/**
 * Alter: dragging the open alteration's handles, or its own presses (a slash's ends, shaping a
 * seam being added, the bust template's buttons and marks).
 */
import * as AlterEngine from "@/views/edit/alter-engine";
import type { Drag, Press, ToolContext } from "../drag";
import { panDrag } from "./pan";
import { frameDrag } from "./frame-drag";
import { handleTolerance } from "../hit-test";
import { alterationUi } from "@/views/edit/alterations";
import { templatePress } from "@/views/edit/alterations/template";

export function pressAlter(ctx: ToolContext, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Press {
  const press = pressOn(ctx, e, pt, isSecondTap);
  // A touch is let go of as it lands, for the menus (lib/press-menus.ts): kept here, so a mark can be dragged past the panels.
  if (press && !press.isPan) ctx.capture(e);
  return press;
}

function pressOn(ctx: ToolContext, e: PointerEvent, pt: paper.Point, isSecondTap: () => boolean): Press {
  if (AlterEngine.isRegistered(AlterEngine.alterState.mode)) {
    const template = AlterEngine.openDefinition()?.template;
    const onButton = template ? templatePress(ctx, e, pt, template, AlterEngine.alterState.helperGroup) : undefined;
    if (onButton !== undefined) return onButton && holding(onButton);
    const own = alterationUi(AlterEngine.alterState.mode).press;
    const handled = own?.(ctx, e, pt, isSecondTap);
    if (handled !== undefined) return handled;
    // The handle nearest the press, if it's close enough.
    const near = (AlterEngine.openDefinition()?.handles?.() ?? [])
      .map((h) => ({ key: h.key, d: h.point.getDistance(pt) }))
      .filter((h) => h.d <= handleTolerance(e))
      .sort((a, b) => a.d - b.d)[0];
    if (near) {
      ctx.magnifier.updateMagnifier(e);
      return holding(handleDrag(ctx, near.key));
    }
    return panDrag(ctx, e);
  }
  return null;
}

/** A drag of a mark or the template: what doesn't change is kept from one move to the next (alter/held-piece.ts), until it's let go. */
function holding(drag: Drag): Drag {
  return {
    ...drag,
    move: (...args) => {
      AlterEngine.holdPiece();
      drag.move(...args);
    },
    end: (...args) => {
      AlterEngine.letGoOfPiece();
      drag.end(...args);
    },
    cancel: () => {
      AlterEngine.letGoOfPiece();
      drag.cancel();
    },
  };
}

/** One of an alteration's handles. */
function handleDrag(ctx: ToolContext, key: string): Drag {
  const drag = frameDrag(ctx, (pt) => {
    key = AlterEngine.openDefinition()?.moveHandle?.(key, pt) || key;
  });
  const drop = () => {
    AlterEngine.openDefinition()?.dropHandle?.();
    ctx.redraw();
  };
  return {
    ...drag,
    end: (...args) => {
      drag.end(...args);
      drop();
    },
    cancel: () => {
      drag.cancel();
      drop();
    },
  };
}
