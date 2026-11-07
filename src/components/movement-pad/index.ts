import { el, makeDraggable } from "@/lib/dom";
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { getPointInQuad, getNormalizedCoords } from "@/lib/canvas-utils";
import { nudgePattern, type CalibrateSettings } from "@/views/project/engine";

export const PIXEL_LIST = [1, 4, 8, 16];
export const HOLD_DELAY_MS = 400;
export const REPEAT_MS = 100;
export const REPEAT_PX_COUNT = 6;

export interface MovementPadOptions {
  isProjecting?: () => boolean;
  getFocusIdx?: () => number;
  setFocusIdx?: (idx: number) => void;
  getFocusIndices?: () => number[];
  setFocusIndices?: (indices: number[]) => void;
  onUpdate: () => void;
  onSave?: () => void;
  onDragHandle?: (x: number, y: number, isDragging: boolean) => void;
  /** Hides the pad (its close button, top right). No button without it. */
  onClose?: () => void;
  /** The close button's tooltip. */
  closeTitle?: string;
}

export function evaluateMoveAmount(raw: string | number | undefined, defaultUnit: "in" | "cm" = "in"): number {
  if (typeof raw === "number" && !isNaN(raw) && raw > 0) return raw;
  if (!raw || typeof raw !== "string") return defaultUnit === "in" ? 1 / 8 : 0.5;
  try {
    const sanitized = raw.replace(/[^0-9\.\+\-\*\/\(\) ]/g, "");
    if (!sanitized) return defaultUnit === "in" ? 1 / 8 : 0.5;
    const evaluated = new Function(`return ${sanitized}`)();
    if (typeof evaluated === "number" && !isNaN(evaluated) && isFinite(evaluated) && evaluated > 0) {
      return evaluated;
    }
  } catch {}
  const parsed = parseFloat(raw);
  return (!isNaN(parsed) && parsed > 0) ? parsed : (defaultUnit === "in" ? 1 / 8 : 0.5);
}

/**
 * Moves calibration corners by `px` screen pixels, keeping the width/height handle (point 4) in
 * sync. Shared by the nudge pad and the arrow keys. With no corner selected, moves corner 1.
 * Returns the indices that moved.
 */
/**
 * Screen pixels per nudge pixel. In extended mode the corners on screen are the projector's,
 * scaled down, so a nudge of 1 is 1 pixel on the projector, not on this screen.
 */
let calibrationNudgeScale = 1;
export function setCalibrationNudgeScale(scale: number) {
  calibrationNudgeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
}

export function nudgeCalibrationPoints(
  s: CalibrateSettings,
  indices: number[],
  direction: "up" | "down" | "left" | "right",
  px: number
): number[] {
  px *= calibrationNudgeScale;
  const validIndices = indices.length > 0 && indices[0] !== -1 ? indices : [0];
  for (const idx of validIndices) {
    const p = s.points[idx];
    if (!p) continue;
    if (direction === "up") p.y -= px;
    else if (direction === "down") p.y += px;
    else if (direction === "left") p.x -= px;
    else if (direction === "right") p.x += px;
  }
  if (validIndices.includes(4) && validIndices.length === 1) {
    const { u, v } = getNormalizedCoords(s.points[4], s.points);
    s.width = Math.max(1, s.handleUnitsX / u);
    s.height = Math.max(1, s.handleUnitsY / v);
  } else if (s.points.length >= 5) {
    s.points[4] = getPointInQuad(s.points, s.handleUnitsX / s.width, s.handleUnitsY / s.height);
  }
  return validIndices;
}

/** Pixels per step when a nudge is held: 1, then 4, 8, 16 as it repeats (like the pad). */
export function heldNudgePixels(repeatCount: number): number {
  const stage = Math.min(PIXEL_LIST.length - 1, Math.floor(repeatCount / REPEAT_PX_COUNT));
  return PIXEL_LIST[stage];
}

export function renderMovementPad(s: CalibrateSettings, options: MovementPadOptions): HTMLElement {
  let initialDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let intervalTimer: ReturnType<typeof setInterval> | null = null;

  function cycleCorner() {
    const count = Math.min(4, s.points.length);
    if (count === 0) return;
    if (options.getFocusIndices && options.setFocusIndices) {
      const current = options.getFocusIndices();
      if (current.length === 0) {
        options.setFocusIndices([0]);
        if (s.points[0]) options.onDragHandle?.(s.points[0].x, s.points[0].y, true);
      } else if (current.length === 1) {
        const next = (current[0] + 1) % s.points.length;
        options.setFocusIndices([next]);
        if (s.points[next]) options.onDragHandle?.(s.points[next].x, s.points[next].y, true);
      } else {
        const next = current.map(idx => (idx + 1) % 4);
        options.setFocusIndices(next);
      }
    } else {
      const current = options.getFocusIdx ? options.getFocusIdx() : 0;
      const nextIdx = current === -1 ? 0 : (current + 1) % s.points.length;
      options.setFocusIdx?.(nextIdx);
      if (s.points[nextIdx]) {
        options.onDragHandle?.(s.points[nextIdx].x, s.points[nextIdx].y, true);
      }
    }
    options.onUpdate();
  }

  function moveCurrentPointOrPattern(direction: "up" | "down" | "left" | "right", mult: number = 1) {
    const isProj = options.isProjecting ? options.isProjecting() : false;

    if (isProj) {
      const moveUnit = state.unit || "in";
      const step = evaluateMoveAmount(s.moveAmount, moveUnit) * mult;
      nudgePattern(s as any, direction, step, moveUnit);
      options.onUpdate();
    } else {
      const indices = options.getFocusIndices ? options.getFocusIndices() : (options.getFocusIdx ? [options.getFocusIdx()] : [0]);
      const validIndices = nudgeCalibrationPoints(s, indices, direction, mult);

      options.onUpdate();
      if (validIndices.length === 1 && s.points[validIndices[0]]) {
        options.onDragHandle?.(s.points[validIndices[0]].x, s.points[validIndices[0]].y, true);
      }
    }
  }

  function handleStart(direction: "up" | "down" | "left" | "right") {
    handleStop();
    const isProj = options.isProjecting ? options.isProjecting() : false;
    const initialMult = isProj ? 1 : PIXEL_LIST[0];
    moveCurrentPointOrPattern(direction, initialMult);

    let tick = 0;
    initialDelayTimer = setTimeout(() => {
      intervalTimer = setInterval(() => {
        tick++;
        let mult: number;
        if (isProj) {
          mult = 1;
        } else {
          mult = heldNudgePixels(tick);
        }
        moveCurrentPointOrPattern(direction, mult);
      }, REPEAT_MS);
    }, HOLD_DELAY_MS);
  }

  function handleStop() {
    if (initialDelayTimer !== null) {
      clearTimeout(initialDelayTimer);
      initialDelayTimer = null;
    }
    if (intervalTimer !== null) {
      clearInterval(intervalTimer);
      intervalTimer = null;
      options.onSave?.();
    }
  }

  const createMoveBtn = (direction: "up" | "down" | "left" | "right", icon: string, title: string, gridClass: string) => {
    return el("button", {
      class: `btn-ghost move-btn ${gridClass}`,
      title,
      type: "button",
      onpointerdown: (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
        handleStart(direction);
      },
      onpointerup: (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        handleStop();
      },
      onpointercancel: (e: PointerEvent) => {
        e.preventDefault();
        e.stopPropagation();
        handleStop();
      },
      onpointerleave: () => {
        handleStop();
      },
      oncontextmenu: (e: MouseEvent) => {
        e.preventDefault();
      }
    }, [el("span", { class: "material-symbols-rounded" }, [icon])]);
  };

  const cycleBtn = el("button", {
    class: "btn-ghost move-btn move-cycle",
    title: t("MovementPad.next"),
    "data-label": t("MovementPad.next"),
    type: "button",
    onclick: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      cycleCorner();
    }
  }, [el("span", { class: "material-symbols-rounded" }, ["sync"])]);

  const amountInput = el("input", {
    class: "move-amount-input move-cycle",
    type: "text",
    inputmode: "decimal",
    title: t("MovementPad.amount"),
    value: (s as any).moveAmount || (state.unit === "in" ? "1/8" : "0.5"),
    onpointerdown: (e: PointerEvent) => {
      e.stopPropagation();
    },
    oninput: (e: Event) => {
      const val = (e.target as HTMLInputElement).value;
      (s as any).moveAmount = val;
      options.onSave?.();
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        (e.target as HTMLInputElement).blur();
      }
    }
  }) as HTMLInputElement;

  const unitIndicator = el("button", {
    type: "button",
    class: "btn-ghost move-btn move-unit",
    title: t("Calibration.unit") || "Unit",
    onclick: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const isProj = options.isProjecting ? options.isProjecting() : false;
      if (isProj) {
        state.unit = state.unit === "cm" ? "in" : "cm";
      } else {
        s.unit = s.unit === "cm" ? "in" : "cm";
      }
      updatePadState();
      options.onUpdate();
      options.onSave?.();
    }
  }, [state.unit || "in"]);

  // Top right, the usual place for a close button (that corner of the grid is free).
  const closeBtn = options.onClose
    ? el("button", {
        type: "button",
        class: "btn-ghost move-btn move-close",
        title: options.closeTitle || t("Header.hideMovement"),
        onclick: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          options.onClose?.();
        },
      }, [el("span", { class: "material-symbols-rounded" }, ["close"])])
    : null;

  // Moved by dragging its background (anywhere that isn't a control).
  const pad = el("div", { class: "movement-pad", title: "Drag to move" }, [
    closeBtn,
    createMoveBtn("up", "keyboard_arrow_up", t("MovementPad.up") || "Up", "move-up"),
    createMoveBtn("left", "keyboard_arrow_left", t("MovementPad.left") || "Left", "move-left"),
    cycleBtn,
    amountInput,
    createMoveBtn("right", "keyboard_arrow_right", t("MovementPad.right") || "Right", "move-right"),
    createMoveBtn("down", "keyboard_arrow_down", t("MovementPad.down") || "Down", "move-down"),
    unitIndicator,
  ]);

  const updatePadState = () => {
    const isProj = options.isProjecting ? options.isProjecting() : false;
    const moveUnit = isProj ? (state.unit || "in") : s.unit;
    unitIndicator.textContent = moveUnit;
    unitIndicator.title = moveUnit === "cm" ? "Switch to inches" : "Switch to centimetres";
    unitIndicator.setAttribute("aria-label", unitIndicator.title);
    if (isProj) {
      cycleBtn.style.display = "none";
      amountInput.style.display = "inline-flex";
      unitIndicator.style.display = "inline-flex";
      if (document.activeElement !== amountInput) {
        amountInput.value = s.moveAmount || (moveUnit === "in" ? "1/8" : "0.5");
      }
    } else {
      cycleBtn.style.display = "inline-flex";
      amountInput.style.display = "none";
      unitIndicator.style.display = "none";
    }
  };

  updatePadState();

  // Drag anywhere on the background to move it. Not from its controls, and only once the
  // pointer has moved a little, so a press that just misses a button doesn't move the pad.
  makeDraggable(pad, pad, {
    threshold: 5,
    ignore: (target) => !!target.closest("button, input, .segmented"),
  });

  (pad as any).handleStop = handleStop;
  (pad as any).cycleCorner = cycleCorner;
  (pad as any).moveCurrentPointOrPattern = moveCurrentPointOrPattern;
  (pad as any).updatePadState = updatePadState;

  return pad;
}
