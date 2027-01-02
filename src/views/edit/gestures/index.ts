import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { handleJoinPiecesTap, isJoiningPieces } from "@/views/edit/join-pieces";
import { cancelPickingSizes, handlePickSizesTap, isPickingSizes, isShowingMissedSizes } from "@/views/edit/pick-sizes";
import { handleCleanUpTap, showsCleanUp } from "@/views/edit/clean-up-panel";
import { handleTolerance, lineTolerance } from "./hit-test";
import { dropNextClick } from "@/lib/hold";
import { handleFindPiecesCanvasPick, isFindPiecesWizardActive } from "@/views/edit/find-pieces";
import { pacePenMoves } from "@/lib/pen-moves";
import { finishTextEditing } from "../text-editor";
import { handleCuttingLinePickTap, isOverCuttingLine, isPickingLine, pointAtCuttingLine } from "../cutting";
import { createBendHover } from "./bend-hover";
import { viewToProject, type EditGestureDeps } from "./context";
import { createGestureCursor } from "./cursor";
import { createGestureKeyboard } from "./keyboard";
import { createGestureMagnifier } from "./magnifier";
import { scrollOrZoom, startPinch } from "./viewport";
import type { Drag, Press, ToolContext } from "./drag";
import { pressAlter } from "./tools/alter";
import { pressMeasure } from "./tools/measure";
import { pressNotch } from "./tools/notch";
import { panDrag } from "./tools/pan";
import { createPen } from "./tools/pen";
import { pressPoints } from "./tools/points";
import { pressRectangle } from "./tools/rectangle";
import { pressSeamAllowance } from "./tools/seam-allowance";
import { pressSelect } from "./tools/select";
import { placeStampAt, pressStamp } from "./tools/stamp";
import { pressText } from "./tools/text";
import { pressSelectionHandle, startTwist } from "./tools/transform";

type HoverCursor = "move" | "rotate" | "resize";

export function setupEditGestures(
  wrapper: HTMLElement,
  deps: EditGestureDeps
) {
  const pointers = new Map<number, PointerEvent>();
  const pointerStartPos = new Map<number, { clientX: number; clientY: number }>();
  let isDragThresholdExceeded = false;
  let touchStartTime = 0;
  let touchStartCount = 0;
  let hadMultiplePointers = false;

  let lastTapTime = -Infinity;
  let lastTapPos = { clientX: 0, clientY: 0 };
  /** The cursor is showing what the button under it does. */
  let isOverButton = false;
  const { updateMagnifier, refreshMagnifier, hideMagnifier } = createGestureMagnifier(deps);
  const cursor = createGestureCursor(wrapper, deps);
  const { applyHandleCursor, restoreCursor } = cursor;
  const toPattern = (x: number, y: number) => viewToProject(wrapper, x, y);

  /** Shows the cursor for the button under a hovering pointer, or puts the usual one back once it's off. */
  const showHoverCursor = (button: HoverCursor | null) => {
    if (button) applyHandleCursor(button);
    else if (isOverButton) restoreCursor();
    isOverButton = !!button;
  };

  /** Choosing a grainline or fold: the line under the pointer stands out, with a pointing hand. Null when it's off the canvas. */
  const pointAtLine = (pt: paper.Point | null) => {
    if (pointAtCuttingLine(pt, Engine.settings.zoom)) deps.renderDrawings();
    const over = isOverCuttingLine();
    if (over === (wrapper.dataset.cursor === "pick")) return;
    if (!over) {
      restoreCursor();
      return;
    }
    wrapper.dataset.cursor = "pick";
    wrapper.style.cursor = "pointer";
    if (deps.canvas) deps.canvas.style.cursor = "pointer";
  };

  /** Two fingers zooming and panning, or turning the piece picked: one or the other. */
  let pinch: ReturnType<typeof startPinch> | null = null;
  let twist: ReturnType<typeof startTwist> | null = null;

  const ctx: ToolContext = {
    wrapper,
    deps,
    redraw: () => {
      deps.renderDrawings();
      deps.refreshUI?.();
    },
    magnifier: { updateMagnifier, refreshMagnifier, hideMagnifier },
    cursor,
    showNudge: (e) => {
      if (e.pointerType !== "mouse") deps.penNudge?.show();
    },
    capture: (e) => {
      try {
        wrapper.setPointerCapture(e.pointerId);
      } catch {}
    },
  };

  const bendHover = createBendHover(ctx);
  const pen = createPen(ctx, bendHover);

  /** The drag under way, and the tool it started in. */
  let drag: Drag | null = null;
  let dragTool = Engine.settings.activeTool;

  const switchedTools = (d: Drag) => !d.anyTool && Engine.settings.activeTool !== dragTool;

  /** Stops hearing about the drag under way, and returns it to be ended or cancelled. */
  const takeDrag = (): Drag | null => {
    const taken = drag;
    drag = null;
    // Switching tools (by key) part way through cancels it.
    if (taken && switchedTools(taken)) {
      taken.cancel();
      return null;
    }
    return taken;
  };

  /** A second finger: the fingers are zooming now. */
  const interruptDrag = () => {
    const taken = takeDrag();
    if (taken) (taken.interrupt ?? taken.cancel)();
  };

  const endTwist = () => {
    twist?.end();
    twist = null;
  };

  /**
   * Whether this press is the second of a double-click (or double-tap). Timed by when the press
   * was, not when it's handled: on a big pattern the first can take a while, and the second waits
   * behind it. A third press starts afresh.
   */
  const isSecondTap = (e: PointerEvent): boolean => {
    const now = e.timeStamp;
    const second = now - lastTapTime < 350 && Math.hypot(e.clientX - lastTapPos.clientX, e.clientY - lastTapPos.clientY) < 15;
    lastTapTime = second ? -Infinity : now;
    lastTapPos = { clientX: e.clientX, clientY: e.clientY };
    return second;
  };

  /** Takes up the drag a press started, if it did. */
  const startDrag = (press: Press) => {
    drag = press;
    dragTool = Engine.settings.activeTool;
  };

  const followDrag = (e: PointerEvent) => {
    if (drag && switchedTools(drag)) takeDrag();
    drag?.move(e, toPattern(e.clientX, e.clientY));
  };

  /** What a press does with the tool in use. */
  const pressTool = (e: PointerEvent, pt: paper.Point): Press => {
    const tool = Engine.settings.activeTool;
    const secondTap = () => isSecondTap(e);
    switch (tool) {
      case "select": return pressSelect(ctx, e, pt, secondTap);
      case "trace": return pen.press(e, pt, secondTap);
      case "node": return pressPoints(ctx, bendHover, e, pt, secondTap);
      case "notch": return pressNotch(ctx, e, pt);
      case "guideline":
      case "measure": return pressMeasure(ctx, e, pt);
      case "rectangle": return pressRectangle(ctx, e, pt);
      case "text": return pressText(ctx, e, pt);
      case "stamp": return pressStamp(ctx, e, pt);
      case "alter": return pressAlter(ctx, e, pt, secondTap);
      case "seam_allowance":
        pressSeamAllowance(ctx, pt);
        return null;
      default: return null;
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    penMoves.flush();
    pointers.set(e.pointerId, e);
    pointerStartPos.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
    isDragThresholdExceeded = false;

    if (pointers.size > 1) {
      hadMultiplePointers = true;
      touchStartCount = Math.max(touchStartCount, pointers.size);
    } else {
      touchStartTime = Date.now();
      touchStartCount = 1;
      hadMultiplePointers = false;
    }

    if (pointers.size === 2) {
      hideMagnifier();
      interruptDrag();
      const pts = Array.from(pointers.values());
      const s = Engine.settings;
      const activeLayer = Engine.paperScope?.project?.activeLayer ?? null;
      if (s.activeTool === "select" && Engine.isPiecePicked() && activeLayer) {
        const bounds = Engine.getLayerContentBounds(activeLayer)?.expand(24 / s.zoom);
        const p1 = toPattern(pts[0].clientX, pts[0].clientY);
        const p2 = toPattern(pts[1].clientX, pts[1].clientY);
        if (bounds && bounds.contains(p1) && bounds.contains(p2)) {
          pinch = null;
          twist = startTwist(ctx, activeLayer, p1, p2);
          return;
        }
      }
      pinch = startPinch(wrapper, pts[0], pts[1]);
      return;
    }

    if (pointers.size > 2) {
      pinch = null;
      endTwist();
      return;
    }

    if (pointers.size === 1) {
      deps.penNudge?.hide();
      finishTextEditing();
      if (keyboard.isSpacePressed() || e.button === 1 || e.button === 2 || (e.shiftKey && Engine.settings.activeTool !== "select" && Engine.settings.activeTool !== "trace" && Engine.settings.activeTool !== "node")) {
        startDrag(panDrag(ctx, e));
        return;
      }
      
      const s = Engine.settings;
      if (!Engine.paperScope) return;
      const pt = toPattern(e.clientX, e.clientY);

      // Choosing a piece's grainline or fold side: a tap on a matching line chooses it, anywhere else exits pick mode. A drag pans.
      if (isPickingLine()) {
        startDrag(panDrag(ctx, e, () => handleCuttingLinePickTap(pt, s.zoom, ctx.redraw)));
        return;
      }

      // Picking pieces to join: a tap picks a piece or lets it go. A drag pans.
      if (isJoiningPieces()) {
        startDrag(panDrag(ctx, e, () => {
          handleJoinPiecesTap(pt, s.zoom);
          ctx.redraw();
        }));
        return;
      }

      // Picking a line of each size: a tap picks a line's style or lets it go. A drag pans.
      if (isPickingSizes()) {
        startDrag(panDrag(ctx, e, (at) => {
          handlePickSizesTap(at, handleTolerance(e), deps.cleanUp);
          ctx.redraw();
        }));
        return;
      }

      // Sizes that weren't found are highlighted: a tap puts that away. A drag pans, to look round.
      if (isShowingMissedSizes()) {
        startDrag(panDrag(ctx, e, () => {
          cancelPickingSizes();
          ctx.redraw();
        }));
        return;
      }

      // Cleaning up outlines: a tap shows the points of the new line there. A drag pans. (Then they're edited
      // with the Points tool, as any line's are.)
      if (showsCleanUp() && !Engine.editedOutline()) {
        startDrag(panDrag(ctx, e, (at) => {
          handleCleanUpTap(at, lineTolerance(e));
          ctx.redraw();
        }));
        return;
      }

      // --- FIND PIECES WIZARD / PICKER: a tap picks. A drag pans. ---
      if (isFindPiecesWizardActive()) {
        startDrag(panDrag(ctx, e, (at) => {
          if (handleFindPiecesCanvasPick(at, Engine.settings.zoom)) ctx.redraw();
        }));
        return;
      }

      // The buttons of the box round what's picked: move, turn and resize.
      const handleDrag = pressSelectionHandle(ctx, e, pt);
      if (handleDrag) {
        startDrag(handleDrag);
        return;
      }

      startDrag(pressTool(e, pt));
    }
  };

  /** The button under the pointer, of the box round what's picked or of the bust template. */
  const buttonAt = (pt: paper.Point): HoverCursor | null => {
    const s = Engine.settings;
    if ((s.activeTool === "select" || s.activeTool === "stamp" || s.activeTool === "text") && Engine.layoutSelectionGroup) {
      const data = Engine.layoutSelectionGroup.hitTest(pt, {
        fill: true,
        stroke: true,
        tolerance: 14 / s.zoom,
        match: (h: paper.HitResult) => !!(h.item?.data?.isMoveHandle || h.item?.data?.isRotateHandle || h.item?.data?.isScaleHandle),
      })?.item?.data;
      return data?.isMoveHandle ? "move" : data?.isRotateHandle ? "rotate" : data?.isScaleHandle ? "resize" : null;
    }
    if (s.activeTool === "alter" && AlterEngine.openDefinition()?.template) {
      const data = AlterEngine.alterState.helperGroup?.hitTest(pt, {
        fill: true,
        tolerance: 4 / s.zoom,
        match: (h: paper.HitResult) => !!(h.item?.data?.isTemplateMove || h.item?.data?.isTemplateTurn),
      })?.item?.data;
      return data ? (data.isTemplateMove ? "move" : "rotate") : null;
    }
    return null;
  };

  const followPointer = (e: PointerEvent) => {
    if (!pointers.has(e.pointerId)) {
      // A stylus near the screen (an Apple Pencil hovering) sends these many times a second, and
      // following it drew the pattern again for each: tracing lagged. Like a finger, it shows the
      // loupe and the dashed line only while it's down.
      if (e.pointerType === "pen") return;
      if (!Engine.paperScope) return;
      const pt = toPattern(e.clientX, e.clientY);
      const s = Engine.settings;

      pointAtLine(isPickingLine() && !keyboard.isSpacePressed() ? pt : null);
      // Its presses only choose a line, so nothing else under the pointer shows it can be used.
      if (isPickingLine()) return;

      bendHover.update(pt, e, keyboard.isSpacePressed());

      if (s.activeTool === "trace") {
        updateMagnifier(e);
        if (pen.updatePreview(pt, e.shiftKey || Engine.isSnapAngle())) {
          deps.renderDrawings();
          return;
        }
      } else {
        pen.clearPreview();
        if (s.activeTool === "guideline" || s.activeTool === "measure") {
          updateMagnifier(e);
        } else {
          hideMagnifier();
        }
      }

      showHoverCursor(keyboard.isSpacePressed() ? null : buttonAt(pt));

      return;
    }
    pointers.set(e.pointerId, e);

    if (pointers.size >= 2) {
      // Fingers always shift a little: a tap with two or three stays a tap (undo, redo) until one moves.
      const start = pointerStartPos.get(e.pointerId);
      if (!start || Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) >= 12) {
        isDragThresholdExceeded = true;
        lastTapTime = -Infinity;
      }
    }

    if (pointers.size === 2) {
      const [first, second] = Array.from(pointers.values());
      if (twist) {
        if (isDragThresholdExceeded) twist.move(toPattern(first.clientX, first.clientY), toPattern(second.clientX, second.clientY));
        return;
      }
      pinch?.(first, second);

      deps.updateTransform();
      refreshMagnifier();
      return;
    }

    if (pointers.size === 1) {
      const s = Engine.settings;
      if (drag?.immediate) {
        followDrag(e);
        return;
      }
      const startPos = pointerStartPos.get(e.pointerId)!;
      const distFromStart = Math.hypot(e.clientX - startPos.clientX, e.clientY - startPos.clientY);
      const threshold = e.pointerType === "touch" ? 8 : 4;

      if (!isDragThresholdExceeded) {
        if (distFromStart >= threshold) {
          isDragThresholdExceeded = true;
          lastTapTime = -Infinity;
        } else {
          if (s.activeTool === "trace" && !hadMultiplePointers && !drag?.isPan) {
            updateMagnifier(e);
          }
          return;
        }
      }

      if (drag) {
        followDrag(e);
        return;
      }

      if (!Engine.paperScope) return;

      // With no drag (after a second finger, say), the pen's line still follows.
      if (s.activeTool === "trace") {
        pen.follow(e, toPattern(e.clientX, e.clientY));
      } else {
        pen.clearPreview();
        hideMagnifier();
      }
    }
  };

  /** Each move draws the view again: too much to do for every one a stylus sends. */
  const penMoves = pacePenMoves(followPointer);
  const onPointerMove = penMoves.move;

  const onPointerUp = (e: PointerEvent) => {
    penMoves.flush();
    const pt = toPattern(e.clientX, e.clientY);

    const ending = takeDrag();
    ending?.end(e, pt, !isDragThresholdExceeded);
    // What the tap opened (a menu, a piece's row in the list) can be under the finger: the tap's click mustn't press it.
    if (e.pointerType !== "mouse") dropNextClick(wrapper);

    showHoverCursor(null);

    pointers.delete(e.pointerId);
    pointerStartPos.delete(e.pointerId);

    if (pointers.size < 2) {
      endTwist();
      // After zooming with two fingers, the one still down carries on panning.
      if (pinch && pointers.size === 1) startDrag(panDrag(ctx, Array.from(pointers.values())[0]));
      pinch = null;
    }

    if (pointers.size === 0) {
      // A quick tap with two fingers undoes, with three redoes.
      if (hadMultiplePointers && !isDragThresholdExceeded && (Date.now() - touchStartTime < 400)) {
        if (touchStartCount === 2) keyboard.undo();
        else if (touchStartCount === 3) keyboard.redo();
      }
      hadMultiplePointers = false;
      touchStartCount = 0;
    }
  };

  /** A pointer let go anywhere: the gesture ends with the last finger (so a two- or three-finger tap is seen whole). */
  const onWindowPointerUp = (e: PointerEvent) => {
    if (pointers.size > 0 && e.target instanceof Node && wrapper.contains(e.target)) return;
    penMoves.flush();
    stopDragging();
  };

  // A finger lifted off a touch screen leaves too, after it's let go: that mustn't end a gesture
  // the other fingers are still making (a two-finger tap to undo). A mouse leaving ends it.
  const onPointerLeave = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || pointers.has(e.pointerId)) {
      penMoves.flush();
      stopDragging();
      pointAtLine(null);
    }
  };

  const onPointerCancel = () => {
    penMoves.flush();
    stopDragging();
  };

  const stopDragging = () => {
    penMoves.drop();
    hideMagnifier();
    takeDrag()?.cancel();
    endTwist();
    pinch = null;

    showHoverCursor(null);

    isDragThresholdExceeded = false;
    pointers.clear();
    pointerStartPos.clear();
    hadMultiplePointers = false;
    touchStartCount = 0;
  };

  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "copy";
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    const icon = e.dataTransfer?.getData("text/plain");
    if (!icon || !Engine.paperScope) return;
    const pt = toPattern(e.clientX, e.clientY);
    placeStampAt(ctx, pt, icon);
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    scrollOrZoom(wrapper, e);
    deps.updateTransform();
    refreshMagnifier();
  };

  const keyboard = createGestureKeyboard(deps, cursor, {
    hideMagnifier,
    clearTracePreview: pen.clearPreview,
    cancelShape: () => {
      if (!drag?.cancelsOnKey) return false;
      takeDrag()?.cancel();
      return true;
    },
    dropBustHandle: () => {
      if (drag?.isBustMark) takeDrag()?.cancel();
    },
  });
  const { onKeyDown, onKeyUp } = keyboard;

  wrapper.addEventListener("pointerdown", onPointerDown);
  wrapper.addEventListener("pointermove", onPointerMove);
  wrapper.addEventListener("pointerup", onPointerUp);
  wrapper.addEventListener("pointercancel", onPointerCancel);
  wrapper.addEventListener("pointerleave", onPointerLeave);
  window.addEventListener("pointerup", onWindowPointerUp);
  wrapper.addEventListener("dragover", onDragOver);
  wrapper.addEventListener("drop", onDrop);
  wrapper.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);

  return () => {
    stopDragging();
    wrapper.removeEventListener("pointerdown", onPointerDown);
    wrapper.removeEventListener("pointermove", onPointerMove);
    wrapper.removeEventListener("pointerup", onPointerUp);
    wrapper.removeEventListener("pointercancel", onPointerCancel);
    wrapper.removeEventListener("pointerleave", onPointerLeave);
    window.removeEventListener("pointerup", onWindowPointerUp);
    wrapper.removeEventListener("dragover", onDragOver);
    wrapper.removeEventListener("drop", onDrop);
    wrapper.removeEventListener("wheel", onWheel);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
  };
}
