import { el, makeDraggable } from "@/lib/dom";
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { getPointInQuad, getNormalizedCoords } from "@/lib/canvas-utils";
import { nudgePattern, type CalibrateSettings } from "@/views/project/engine";
import { icon, type IconName } from "@/lib/icons";

export const PIXEL_LIST = [1, 4, 8, 16];
const HOLD_DELAY_MS = 400;
const REPEAT_MS = 100;
const REPEAT_PX_COUNT = 6;

interface MovementPadOptions {
  isProjecting?: () => boolean;
  getFocusIdx?: () => number;
  setFocusIdx?: (idx: number) => void;
  getFocusIndices?: () => number[];
  setFocusIndices?: (indices: number[]) => void;
  onUpdate: () => void;
  onSave?: () => void;
  onDragHandle?: (x: number, y: number, isDragging: boolean) => void;
  /** Hides the pad (its close button, bottom left). No button without it. */
  onClose?: () => void;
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

  const createMoveBtn = (direction: "up" | "down" | "left" | "right", iconName: IconName, label: string, gridClass: string) => {
    // No tooltip: the arrows say what they do, and a tooltip would cover the pattern while nudging.
    return el("button", {
      class: `btn-ghost move-btn ${gridClass}`,
      "aria-label": label,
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
    }, [icon(iconName)]);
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
  }, [icon("sync")]);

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
    title: t("Common.unit"),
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

  // Bottom left, away from the drag handle, so closing it isn't hit by mistake.
  const closeBtn = options.onClose
    ? el("button", {
        type: "button",
        class: "btn-ghost move-btn move-close",
        "aria-label": t("Common.close"),
        onclick: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
          options.onClose?.();
        },
      }, [icon("close")])
    : null;

  // Top left. Tap it (or drag the pad off the right or bottom edge) to put the pad away in the
  // bottom right corner: this stays on screen, and a tap brings the whole pad back.
  const dragHandle = el("div", {
    class: "floating-drag-handle move-handle",
    role: "button",
    tabindex: "0",
    "aria-label": t("Common.dragToMoveOrPutAway"),
    title: t("Common.dragToMoveOrPutAway"),
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (!bringBackOnScreen()) putAway();
      }
    },
  }, [el("span", { class: "floating-drag-pill", "aria-hidden": "true" })]);

  // Moved by its drag handle or its background (anywhere that isn't a control).
  const pad = el("div", { class: "movement-pad" }, [
    dragHandle,
    closeBtn,
    createMoveBtn("up", "keyboard_arrow_up", t("MovementPad.up"), "move-up"),
    createMoveBtn("left", "keyboard_arrow_left", t("MovementPad.left"), "move-left"),
    cycleBtn,
    amountInput,
    createMoveBtn("right", "keyboard_arrow_right", t("MovementPad.right"), "move-right"),
    createMoveBtn("down", "keyboard_arrow_down", t("MovementPad.down"), "move-down"),
    unitIndicator,
  ]);

  const updatePadState = () => {
    const isProj = options.isProjecting ? options.isProjecting() : false;
    const moveUnit = isProj ? (state.unit || "in") : s.unit;
    unitIndicator.textContent = moveUnit;
    unitIndicator.title = moveUnit === "cm" ? t("Core.switchToInches") : t("Core.switchToCm");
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

  // Whether the press that's about to be a tap began on the drag handle (the pad captures the
  // pointer, so the tap itself doesn't say).
  let pressedHandle = false;
  pad.addEventListener("pointerdown", (e: PointerEvent) => {
    pressedHandle = !!(e.target as Element | null)?.closest?.(".move-handle");
  }, true);

  // Drag anywhere on the background to move it. Not from its controls, and only once the
  // pointer has moved a little, so a press that just misses a button doesn't move the pad.
  // It can go off the right and bottom edges as far as the drag handle.
  makeDraggable(pad, pad, {
    threshold: 5,
    ignore: (target) => !!target.closest("button, input, .segmented"),
    keepVisible: () => ({
      width: dragHandle.offsetLeft + dragHandle.offsetWidth + 8,
      height: dragHandle.offsetTop + dragHandle.offsetHeight + 8,
    }),
    // A tap brings a pad that's put away back; a tap on the handle of one in view puts it away.
    onTap: () => {
      if (!bringBackOnScreen() && pressedHandle) putAway();
    },
  });

  /** Slides the pad to (left, top), in window pixels. */
  function slideTo(left: number, top: number) {
    pad.classList.add("is-returning");
    pad.style.right = "auto";
    pad.style.bottom = "auto";
    pad.style.transform = "none";
    pad.style.left = `${left}px`;
    pad.style.top = `${top}px`;
    setTimeout(() => pad.classList.remove("is-returning"), 250);
  }

  /** Slides a pad that's partly off screen back into full view. Returns false if it was already. */
  function bringBackOnScreen(): boolean {
    const rect = pad.getBoundingClientRect();
    const left = Math.max(0, Math.min(rect.left, window.innerWidth - rect.width));
    const top = Math.max(0, Math.min(rect.top, window.innerHeight - rect.height));
    if (Math.round(left) === Math.round(rect.left) && Math.round(top) === Math.round(rect.top)) return false;
    slideTo(left, top);
    return true;
  }

  /** Slides the pad off the bottom right, all but its drag handle, as far as a drag can. */
  function putAway() {
    slideTo(
      window.innerWidth - (dragHandle.offsetLeft + dragHandle.offsetWidth + 8),
      window.innerHeight - (dragHandle.offsetTop + dragHandle.offsetHeight + 8),
    );
  }

  (pad as any).handleStop = handleStop;
  (pad as any).cycleCorner = cycleCorner;
  (pad as any).moveCurrentPointOrPattern = moveCurrentPointOrPattern;
  (pad as any).updatePadState = updatePadState;

  return pad;
}
