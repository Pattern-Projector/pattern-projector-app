import * as Engine from "@/views/project/engine";
import { setupGestures } from "@/lib/gestures";
import * as Actions from "../actions";
import type { ProjectInteractionContext } from "../interaction";
import { createGestureEnv, type Area } from "./env";
import { createPan } from "./pan";
import { createPress } from "./press";
import { createGuideline } from "./guideline";
import { createShapes } from "./shapes";
import { createPenNudge } from "./pen-nudge";
import { createDraftedLine } from "./drafted-line";
import { createView } from "./view";
import { createPieces } from "./pieces";

/**
 * Pointer handling for the project view: what a press, drag and release do to the pattern, the
 * guidelines and the shapes drafted on it. Each kind of drag keeps its own state in its own
 * file; this only works out which one a press starts, and passes the pointer on to it.
 */
export function setupProjectGestures(ctx: ProjectInteractionContext) {
  const { elements, state: vs } = ctx;
  const { workspace } = elements;

  const env = createGestureEnv(ctx);
  const pan = createPan(env);
  const press = createPress(env, pan.startAt);
  const guideline = createGuideline(env, press);
  const shapes = createShapes(env, press);
  const penNudge = createPenNudge(env);
  const line = createDraftedLine(env, press, penNudge);
  const pieces = createPieces(env);

  let isTwoFingerPanning = false;
  let hadTwoPointers = false;
  const activePointerIds = new Set<number>();
  const view = createView(env, () => (isTwoFingerPanning = true));

  /**
   * What a press on this can start, in order: the first to answer takes it. `undefined`: not
   * for me. Otherwise whether the press carries on as a drag (false: it's dealt with).
   */
  const presses: Array<(e: PointerEvent, target: SVGElement) => boolean | undefined> = [
    pieces.downOnHandle,
    guideline.downOnHandle,
    guideline.downOnLine,
    shapes.downOnRectHandle,
    shapes.downOnRect,
    line.downOnHandle,
    line.downOnLine,
    shapes.downOnTextHandle,
    shapes.downOnText,
    pieces.downOnPiece,
    guideline.downNew,
    line.downPen,
    view.downZoomedOut,
  ];

  /** A second finger has landed: whatever one finger was doing is dropped. Only one of them is going on. */
  const cancelSinglePointerActions = () => {
    [line.cancelPen, guideline.cancel, press.cancel, line.cancelDrag, shapes.cancel, pieces.cancel].some((cancel) => cancel());
    pan.cancel();
  };

  const cleanupGestures = setupGestures({
    element: workspace,
    onPan: view.onPan,
    onWheel: view.onWheel,
    onZoom: view.onZoom,
    onPointerDown: (e: PointerEvent) => {
      // The calibration grid has its own drags, and the pattern's hidden.
      if (Engine.settings.isCalibrating) return false;
      if (Engine.settings.isMagnifying) {
        env.magnifier.follow(e.clientX, e.clientY, e.pointerType);
        return true;
      }

      // A primary pointer means nothing else is down. Clear any finger whose lift we never saw,
      // or every later one-finger drag would count as a second finger and do nothing.
      if (e.isPrimary && activePointerIds.size > 0) {
        activePointerIds.clear();
        hadTwoPointers = false;
        isTwoFingerPanning = false;
      }
      activePointerIds.add(e.pointerId);

      if (activePointerIds.size > 1 || !e.isPrimary) {
        hadTwoPointers = true;
        isTwoFingerPanning = true;
        cancelSinglePointerActions();
        return true;
      }

      const target = e.target as SVGElement;
      for (const start of presses) {
        const result = start(e, target);
        if (result !== undefined) return result;
      }
      return pan.down(e);
    },
    onDrag: (e: PointerEvent) => {
      if (hadTwoPointers || isTwoFingerPanning) return false;
      if (!e.isPrimary) return false;
      if (Engine.settings.isMagnifying) {
        env.magnifier.follow(e.clientX, e.clientY, e.pointerType);
        return false;
      }
      // Still a press on a shape (a tap so far, or moving a selected guideline).
      if (press.move(e)) return false;
      const rect: Area =
        vs.isPanning && vs.lastObservedRect && vs.lastObservedRect.w > 0 && vs.workspaceOffset
          ? {
              left: vs.workspaceOffset.left,
              top: vs.workspaceOffset.top,
              width: vs.lastObservedRect.w,
              height: vs.lastObservedRect.h,
            }
          : workspace.getBoundingClientRect();
      // Whatever's being dragged takes the move; if nothing is, the pattern pans.
      pieces.move(e, rect) || guideline.move(e, rect) || shapes.move(e, rect) || line.move(e) || pan.move(e, rect);
      return false;
    },
    onPointerUp: (e: PointerEvent, clickDistance: number) => {
      activePointerIds.delete(e.pointerId);
      if (hadTwoPointers || isTwoFingerPanning) {
        if (activePointerIds.size === 0) {
          hadTwoPointers = false;
          isTwoFingerPanning = false;
          if (vs.panRequestRef !== null) {
            cancelAnimationFrame(vs.panRequestRef);
            vs.panRequestRef = null;
          }
          ctx.callbacks.updateTransform();
          Engine.saveSettings();
        }
        return;
      }
      const s = Engine.settings;
      if (s.isMagnifying) {
        const isTouch = e.pointerType === "touch" || e.pointerType === "pen" || Engine.isTouchScreenDevice();
        if (isTouch || clickDistance < 10) {
          s.isMagnifying = false;
          workspace.classList.remove("magnifying");
          env.magnifier.hide();
          ctx.callbacks.refreshView();
        }
        return;
      }
      if (pieces.end() || press.end(clickDistance) || guideline.end(e) || line.end(e) || shapes.end()) return;
      pan.end();
    },
  });

  const onPointerMove = (e: PointerEvent) => {
    env.magnifier.follow(e.clientX, e.clientY, e.pointerType);
    const s = Engine.settings;
    const penOut = s.showDraftingToolbar && s.draftingMode === "line" && !!Actions.getPenLine(s);
    env.setPenHover(penOut && e.pointerType === "mouse" && !s.isDrawing ? { x: e.clientX, y: e.clientY } : null);
  };
  const onPointerLeave = () => {
    env.setPenHover(null);
    if (!Engine.settings.isDrawing && !Engine.settings.isMagnifying) env.magnifier.hide();
  };

  const onTouch = (e: TouchEvent) => {
    if (Engine.settings.isMagnifying && e.touches.length > 0) {
      const touch = e.touches[0];
      env.magnifier.follow(touch.clientX, touch.clientY, "touch");
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    const s = Engine.settings;
    if (s.isMagnifying && e.touches.length === 0) {
      s.isMagnifying = false;
      workspace.classList.remove("magnifying");
      env.magnifier.hide();
      ctx.callbacks.refreshView();
    }
  };

  workspace.addEventListener("pointermove", onPointerMove);
  workspace.addEventListener("pointerleave", onPointerLeave);
  workspace.addEventListener("touchstart", onTouch, { passive: false });
  workspace.addEventListener("touchmove", onTouch, { passive: false });
  workspace.addEventListener("touchend", onTouchEnd);
  workspace.addEventListener("touchcancel", onTouchEnd);

  return () => {
    view.destroy();
    env.magnifier.hide();
    cleanupGestures();
    workspace.removeEventListener("pointermove", onPointerMove);
    workspace.removeEventListener("pointerleave", onPointerLeave);
    penNudge.destroy();
    workspace.removeEventListener("touchstart", onTouch);
    workspace.removeEventListener("touchmove", onTouch);
    workspace.removeEventListener("touchend", onTouchEnd);
    workspace.removeEventListener("touchcancel", onTouchEnd);
  };
}
