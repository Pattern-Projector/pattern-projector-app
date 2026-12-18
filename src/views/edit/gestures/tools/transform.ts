/**
 * Moving, turning and resizing what's picked: by dragging it, by the buttons on its box, and by
 * twisting a picked piece with two fingers.
 */
import * as Engine from "@/views/edit/engine";
import type { Drag, ToolContext } from "../drag";
import { topPickedItems } from "../nudge";
import { letGoOfPicked } from "./let-go";
import { panDrag, screenSteps } from "./pan";
import { textSizeOf } from "./text";
import { handleTolerance } from "../hit-test";

/** A history step that's recorded once, when something's first changed. */
function historyStep() {
  let pushed = false;
  return {
    push: () => {
      if (!pushed) Engine.pushHistory();
      pushed = true;
    },
    wasPushed: () => pushed,
  };
}

/** Saves what was changed, and brings everything up to date. */
function finishTransform(ctx: ToolContext, changed: boolean) {
  if (changed) Engine.saveSettings();
  ctx.redraw();
}

/** Drags the lines, texts and stamps picked. `onEnd` is told whether it was only a tap. */
export function itemsDrag(ctx: ToolContext, from: PointerEvent, onEnd?: (wasTap: boolean) => void): Drag {
  const step = screenSteps(from);
  const history = historyStep();
  const save = () => {
    if (history.wasPushed()) Engine.saveSettings();
  };
  return {
    anyTool: true,
    move: (e) => {
      const { x, y } = step(e);
      const items = topPickedItems();
      if (items.length === 0) return;
      history.push();
      const delta = new Engine.paperScope!.Point(x / Engine.settings.zoom, y / Engine.settings.zoom);
      items.forEach((item) => {
        item.position = item.position.add(delta);
        Engine.syncGrainlineDataInItem(item);
      });
      Engine.updateLayoutSelectionBoxes();
      Engine.updatePathHandles();
      ctx.deps.renderDrawings();
    },
    end: (_e, _pt, wasTap) => {
      save();
      onEnd?.(wasTap);
    },
    cancel: save,
  };
}

/**
 * A press on a line, text, stamp or rectangle. One that's picked (`isPicked`) is dragged. One
 * that isn't gets picked by a tap, and a drag pans. `onEnd` is for what happens after, and is
 * told whether it was only a tap.
 */
export function pressItem(
  ctx: ToolContext,
  e: PointerEvent,
  isPicked: boolean,
  pick: () => void,
  onEnd?: (wasTap: boolean) => void,
): Drag {
  if (!isPicked) {
    return panDrag(ctx, e, () => {
      pick();
      onEnd?.(true);
    });
  }
  pick();
  return itemsDrag(ctx, e, onEnd);
}

/**
 * Drags the piece picked, or the copy on a fabric. With `deselectIfStill`, letting go without
 * having moved it lets go of it.
 */
export function piecesDrag(
  ctx: ToolContext,
  from: PointerEvent,
  { copy, deselectIfStill = false }: { copy?: paper.Group | null; deselectIfStill?: boolean } = {},
): Drag {
  const step = screenSteps(from);
  const history = historyStep();

  return {
    anyTool: true,
    move: (e) => {
      const { x, y } = step(e);
      const layers = copy?.isInserted() ? [copy] : Engine.getSelectedLayers();
      if (layers.length === 0) return;
      history.push();
      const delta = new Engine.paperScope!.Point(x / Engine.settings.zoom, y / Engine.settings.zoom);
      layers.forEach((layer) => Engine.translateLayerItems(layer, delta));
      Engine.updatePathHandles();
      Engine.updateLayoutSelectionBoxes();
      ctx.deps.renderDrawings();
    },
    end: () => {
      if (history.wasPushed()) {
        Engine.saveSettings();
        // A copy moved on a fabric: what the fabric's tab says follows it.
        if (copy) ctx.deps.refreshUI?.();
      } else if (deselectIfStill) {
        letGoOfPicked(ctx);
      }
    },
    cancel: () => {
      if (history.wasPushed()) Engine.saveSettings();
    },
  };
}

/** The box's Turn button: turns what it's round, about `data.center`. */
function rotateDrag(ctx: ToolContext, pressed: paper.Point, data: Record<string, any>): Drag {
  const centre: paper.Point = data.center;
  const target: paper.Item | null = data.targetItem || null;
  /** What's turned: the one thing the box is round, or the several picked. None for a whole piece. */
  const items: paper.Item[] | null = data.targetItems || (target ? [target] : null);
  const history = historyStep();
  let lastAngle = pressed.subtract(centre).angle;
  /** How far a text's been dragged round, before it's snapped. */
  let rawAngle = target?.className === "PointText" ? target.rotation || 0 : 0;

  /** However it's let go of. */
  const finish = () => {
    // Turning a stamp sets which way round the next one goes.
    if (target?.data?.isStamp) Engine.settings.stampRotation = target.data.rotation || 0;
    finishTransform(ctx, history.wasPushed());
    ctx.cursor.restoreCursor();
  };

  const turnText = (e: PointerEvent, text: paper.Item, delta: number) => {
    rawAngle += delta;
    let angle = rawAngle;
    if (e.shiftKey) {
      angle = Math.round(rawAngle / 15) * 15;
    } else {
      const nearest45 = Math.round(rawAngle / 45) * 45;
      if (Math.abs(rawAngle - nearest45) <= 5) angle = nearest45;
    }
    const turn = angle - (text.rotation || 0);
    if (Math.abs(turn) < 0.05) return;
    history.push();
    text.rotate(turn, centre);
    Engine.updateLayoutSelectionBoxes();
    ctx.deps.renderDrawings();
  };

  return {
    anyTool: true,
    move: (e, pt) => {
      ctx.cursor.applyRotateCursor();
      const angle = pt.subtract(centre).angle;
      let delta = angle - lastAngle;
      while (delta > 180) delta -= 360;
      while (delta < -180) delta += 360;

      if (target?.className === "PointText") {
        lastAngle = angle;
        turnText(e, target, delta);
        return;
      }

      if (e.shiftKey) delta = Math.round(delta / 15) * 15;
      if (Math.abs(delta) < 0.5) return;
      history.push();
      if (items) {
        items.forEach((item) => {
          item.rotate(delta, centre);
          if (item.data?.isStamp) Engine.noteStampTurned(item, delta);
          // A grainline remembers where its ends are: turned with it.
          Engine.syncGrainlineDataInItem(item);
        });
      } else {
        Engine.getSelectedLayers().forEach((layer) => Engine.rotateLayerItems(layer, delta, centre));
      }
      lastAngle = angle;
      Engine.updateLayoutSelectionBoxes();
      ctx.deps.renderDrawings();
    },
    end: finish,
    cancel: finish,
  };
}

/** The box's resize button: resizes the stamp or text it's round. */
function scaleDrag(ctx: ToolContext, pressed: paper.Point, data: Record<string, any>): Drag {
  const centre: paper.Point = data.center || data.scaleOrigin || data.targetItem?.bounds?.center;
  const target: paper.Item | null = data.targetItem || null;
  const history = historyStep();
  let lastDistance = Math.max(5, pressed.getDistance(centre));

  /** However it's let go of. */
  const finish = () => {
    // Resizing a stamp or text sets the size for the next one.
    if (target?.data?.isStamp) Engine.settings.stampSize = Math.round(Engine.stampSizeOf(target));
    if (target?.className === "PointText") Engine.settings.textSize = textSizeOf(target as paper.PointText);
    finishTransform(ctx, history.wasPushed());
  };

  return {
    anyTool: true,
    move: (_e, pt) => {
      const distance = pt.getDistance(centre);
      const factor = distance / lastDistance;
      if (factor <= 0.05 || Math.abs(factor - 1) <= 0.005) return;
      history.push();
      if (!target) return;
      const { width, height } = target.bounds;
      const fits = (size: number) => size === 0 || (size * factor >= 6 && size * factor <= 600);
      if (!fits(width) || !fits(height)) return;
      if (target.data?.isStamp) Engine.noteStampScaled(target, factor);
      target.scale(factor, centre);
      lastDistance = distance;
      Engine.updateLayoutSelectionBoxes();
      ctx.deps.renderDrawings();
    },
    end: finish,
    cancel: finish,
  };
}

/** A press on one of the buttons of the box round what's picked: null if it isn't on one. */
export function pressSelectionHandle(ctx: ToolContext, e: PointerEvent, pt: paper.Point): Drag | null {
  const tool = Engine.settings.activeTool;
  const box = Engine.layoutSelectionGroup;
  if (!box || (tool !== "select" && tool !== "stamp" && tool !== "text")) return null;
  // The buttons are close together, so the one whose middle is nearest the press is the one pressed
  // (a plain hit test would give the one drawn last of those in reach).
  const keys = ["isMoveHandle", "isRotateHandle", "isFlipHandle", "isScaleHandle"] as const;
  const near = box
    .hitTestAll(pt, {
      fill: true,
      stroke: true,
      tolerance: handleTolerance(e),
      match: (h: paper.HitResult) => keys.some((k) => h.item?.data?.[k]),
    })
    .sort((a, b) => pt.getDistance(a.item.bounds.center) - pt.getDistance(b.item.bounds.center))[0]?.item.data;
  const buttonAt = (key: (typeof keys)[number]) => (near?.[key] ? near : undefined);

  // The move button: drags what's picked, the piece or the items in it.
  const move = buttonAt("isMoveHandle");
  if (move) {
    ctx.cursor.applyHandleCursor("move");
    if (move.moveItems) return itemsDrag(ctx, e);
    // A copy on a fabric: the button moves it, as dragging it does.
    return piecesDrag(ctx, e, { copy: move.layer?.data?.isLayoutCopy ? move.layer : null });
  }
  const rotate = buttonAt("isRotateHandle");
  if (rotate) {
    ctx.cursor.applyRotateCursor();
    return rotateDrag(ctx, pt, rotate);
  }
  // The flip buttons flip when let go, unless dragged.
  const flip = buttonAt("isFlipHandle");
  if (flip) {
    return {
      move: () => {},
      end: (_e, _pt, wasTap) => {
        if (wasTap) ctx.deps.onShortcut?.(flip.flipUpAndDown ? "editFlipV" : "flipH");
      },
      cancel: () => {},
    };
  }
  const scale = buttonAt("isScaleHandle");
  if (scale) {
    ctx.cursor.applyHandleCursor("resize");
    return scaleDrag(ctx, pt, scale);
  }
  return null;
}

const normalizeAngleDelta = (deg: number) => ((deg + 540) % 360) - 180;

/** Two fingers turning a piece, and moving it with them. */
export function startTwist(ctx: ToolContext, layer: paper.Layer, p1: paper.Point, p2: paper.Point) {
  const history = historyStep();
  let lastAngle = p2.subtract(p1).angle;
  let lastMiddle = p1.add(p2).divide(2);
  /** How far the fingers have turned, and how far the piece has (it settles on a quarter turn). */
  let rawTurn = 0;
  let appliedTurn = 0;
  return {
    move: (q1: paper.Point, q2: paper.Point) => {
      const angle = q2.subtract(q1).angle;
      const middle = q1.add(q2).divide(2);
      history.push();
      rawTurn += normalizeAngleDelta(angle - lastAngle);
      const nearest90 = Math.round(rawTurn / 90) * 90;
      const turn = Math.abs(rawTurn - nearest90) <= 3 ? nearest90 : rawTurn;
      if (Math.abs(turn - appliedTurn) > 1e-6) {
        Engine.rotateLayerItems(layer, turn - appliedTurn, middle);
        appliedTurn = turn;
      }
      const shift = middle.subtract(lastMiddle);
      if (shift.length > 1e-6) Engine.translateLayerItems(layer, shift);
      lastAngle = angle;
      lastMiddle = middle;
      Engine.updateLayoutSelectionBoxes();
      ctx.deps.renderDrawings();
    },
    end: () => finishTransform(ctx, history.wasPushed()),
  };
}
