import { el, makeDraggable } from "@/lib/dom";
import { GRIP_REACH_PX, clampToReach, safeArea } from "@/lib/reach";
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { renderUnitDropdown } from "@/components/dropdown/unit";
import type { Point } from "@/lib/canvas-utils";
import { getInsetPoint, getHandlePoint, moveInsetPoint, INSET_INDEX } from "@/components/calibrate-grid/inset-point";
import { nudgePattern, type CalibrateSettings } from "@/views/project/engine";
import type { IconName } from "@/lib/icons";
import { renderButton } from "@/components/button";
import { renderInput } from "@/components/input";
import { evaluateMath } from "@/components/stepper";
import { attachFractionAccessory } from "@/components/fraction-accessory-bar";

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
  /** The pad was put away in the bottom right (true) or brought back (false). */
  onPutAwayChange?: (putAway: boolean) => void;
}

/** A typed nudge amount as a number, worked out as the steppers do ("1 1/2", "1/2 + 1/8"), or null if it isn't one. */
function readMoveAmount(raw: string): number | null {
  // A unit typed after it is left out: the unit menu says which it is.
  const amount = evaluateMath(raw.replace(/[a-z"″]/gi, ""), true);
  return amount !== null && amount > 0 ? amount : null;
}

/** How far a nudge goes: the amount given, or the unit's default if it can't be read. */
export function evaluateMoveAmount(raw: string | number | undefined, defaultUnit: "in" | "cm" = "in"): number {
  return readMoveAmount(String(raw ?? "")) ?? (defaultUnit === "in" ? 1 / 8 : 0.5);
}

/** The nudge amounts a fresh pad offers, in each unit. */
const DEFAULT_MOVE = { in: "1/8", cm: "0.5" };

/**
 * A nudge amount in the unit just picked: a default becomes the other unit's default, and a
 * typed amount is converted, so a nudge stays about as far.
 */
export function convertMoveAmount(raw: string, to: "in" | "cm"): string {
  const from = to === "cm" ? "in" : "cm";
  if (raw === DEFAULT_MOVE[from]) return DEFAULT_MOVE[to];
  const amount = evaluateMoveAmount(raw, from) * (to === "cm" ? 2.54 : 1 / 2.54);
  return String(Number(amount.toFixed(to === "cm" ? 2 : 3)));
}

/**
 * Screen pixels per nudge pixel. In extended mode the corners on screen are the projector's,
 * scaled down, so a nudge of 1 is 1 pixel on the projector, not on this screen.
 */
let calibrationNudgeScale = 1;
export function setCalibrationNudgeScale(scale: number) {
  calibrationNudgeScale = scale > 0 && Number.isFinite(scale) ? scale : 1;
}

/**
 * Moves calibration corners by `px` screen pixels, or the inset point (which changes the size).
 * Shared by the nudge pad and the arrow keys. With no corner selected, moves corner 1.
 * Returns the indices that moved.
 */
export function nudgeCalibrationPoints(
  s: CalibrateSettings,
  indices: number[],
  direction: "up" | "down" | "left" | "right",
  px: number
): number[] {
  px *= calibrationNudgeScale;
  const validIndices = indices.length > 0 && indices[0] !== -1 ? indices : [0];
  const step = (p: Point): Point => ({
    x: p.x + (direction === "left" ? -px : direction === "right" ? px : 0),
    y: p.y + (direction === "up" ? -px : direction === "down" ? px : 0),
  });
  for (const idx of validIndices) {
    if (idx === INSET_INDEX) {
      const p = getInsetPoint(s);
      if (p) moveInsetPoint(s, step(p));
      continue;
    }
    const p = s.points[idx];
    if (p) s.points[idx] = step(p);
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

  /** Selects the next handle: the four corners, then the inset point when the grid has one. */
  function cycleCorner() {
    const count = Math.min(4, s.points.length) + (s.points.length >= 4 && getInsetPoint(s) ? 1 : 0);
    if (count === 0) return;
    const showHandle = (idx: number) => {
      const p = getHandlePoint(s, idx);
      if (p) options.onDragHandle?.(p.x, p.y, true);
    };
    if (options.getFocusIndices && options.setFocusIndices) {
      const current = options.getFocusIndices();
      if (current.length === 0) {
        options.setFocusIndices([0]);
        showHandle(0);
      } else if (current.length === 1) {
        const next = (current[0] + 1) % count;
        options.setFocusIndices([next]);
        showHandle(next);
      } else {
        const next = current.map(idx => (idx + 1) % 4);
        options.setFocusIndices(next);
      }
    } else {
      const current = options.getFocusIdx ? options.getFocusIdx() : 0;
      const nextIdx = current === -1 ? 0 : (current + 1) % count;
      options.setFocusIdx?.(nextIdx);
      showHandle(nextIdx);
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
      const moved = validIndices.length === 1 ? getHandlePoint(s, validIndices[0]) : null;
      if (moved) options.onDragHandle?.(moved.x, moved.y, true);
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
    const btn = renderButton({
      variant: "ghost",
      className: `move-btn ${gridClass}`,
      icon: iconName,
      ariaLabel: label,
    });
    btn.onpointerdown = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      (e.currentTarget as HTMLElement)?.setPointerCapture?.(e.pointerId);
      handleStart(direction);
    };
    btn.onpointerup = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      handleStop();
    };
    btn.onpointercancel = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      handleStop();
    };
    btn.onpointerleave = () => {
      handleStop();
    };
    btn.oncontextmenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    return btn;
  };

  const cycleBtn = renderButton({
    variant: "ghost",
    className: "move-btn move-cycle",
    icon: "sync",
    title: t("MovementPad.next"),
    label: t("MovementPad.next"),
    onclick: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      cycleCorner();
    },
  });

  const amountInput = renderInput({
    className: "move-amount-input move-cycle",
    type: "text",
    inputmode: "decimal",
    title: t("MovementPad.amount"),
    value: (s as any).moveAmount || (state.unit === "in" ? "1/8" : "0.5"),
    onpointerdown: (e: PointerEvent) => {
      e.stopPropagation();
    },
    oninput: (e: Event) => {
      const val = (e.target as HTMLInputElement).value;
      // Half typed ("1/"), the last good amount stays.
      if (readMoveAmount(val) === null) return;
      (s as any).moveAmount = val;
      options.onSave?.();
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        (e.target as HTMLInputElement).blur();
      }
    },
  });

  // Left half typed, it goes back to the last good amount.
  amountInput.addEventListener("blur", () => {
    if (readMoveAmount(amountInput.value) === null) amountInput.value = s.moveAmount || DEFAULT_MOVE[state.unit === "cm" ? "cm" : "in"];
  });
  attachFractionAccessory(amountInput);

  // A dropdown, not a tap-to-switch button, so it isn't changed by a missed arrow. It's only
  // shown while projecting, for how far a nudge moves the pattern.
  const unitDropdown = renderUnitDropdown(["in", "cm"], state.unit || "in", (value) => {
    const unit = value as "in" | "cm";
    if (s.moveAmount) s.moveAmount = convertMoveAmount(s.moveAmount, unit);
    state.unit = unit;
    updatePadState();
    options.onUpdate();
    options.onSave?.();
  }, { label: t("Common.unit"), title: t("Common.unit") });
  unitDropdown.classList.add("move-unit");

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

  /**
   * The part of the pad that always stays within reach: from its top left to past the drag handle
   * (with room for a finger). So it can go off the right and bottom edges, but not the left or top.
   */
  const handleBox = () => ({
    left: 0,
    top: 0,
    width: dragHandle.offsetLeft + dragHandle.offsetWidth + GRIP_REACH_PX,
    height: dragHandle.offsetTop + dragHandle.offsetHeight + GRIP_REACH_PX,
  });

  // Moved by its drag handle or its background (anywhere that isn't a control).
  const pad = el("div", { class: "movement-pad" }, [
    dragHandle,
    createMoveBtn("up", "keyboard_arrow_up", t("MovementPad.up"), "move-up"),
    createMoveBtn("left", "keyboard_arrow_left", t("MovementPad.left"), "move-left"),
    cycleBtn,
    amountInput,
    createMoveBtn("right", "keyboard_arrow_right", t("MovementPad.right"), "move-right"),
    createMoveBtn("down", "keyboard_arrow_down", t("MovementPad.down"), "move-down"),
    unitDropdown,
  ]);

  const updatePadState = () => {
    const isProj = options.isProjecting ? options.isProjecting() : false;
    const moveUnit = isProj ? (state.unit || "in") : s.unit;
    unitDropdown.setUnit(moveUnit);
    if (isProj) {
      cycleBtn.style.display = "none";
      amountInput.style.display = "inline-flex";
      unitDropdown.style.display = "inline-flex";
      if (document.activeElement !== amountInput) {
        amountInput.value = s.moveAmount || (moveUnit === "in" ? "1/8" : "0.5");
      }
    } else {
      cycleBtn.style.display = "inline-flex";
      amountInput.style.display = "none";
      unitDropdown.style.display = "none";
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
    ignore: (target) => !!target.closest("button, input, .unit-dropdown, .segmented"),
    grips: () => [handleBox()],
    // A tap brings a pad that's put away back; a tap on the handle of one in view puts it away.
    onTap: () => {
      ignoreClicksUntil = performance.now() + 400;
      if (!bringBackOnScreen() && pressedHandle) putAway();
    },
  });

  // After a tap on the handle the pad moves, so the click that follows can land on a button
  // (the unit, in the corner). That click isn't a press on the button, so it's dropped.
  let ignoreClicksUntil = 0;
  pad.addEventListener("click", (e) => {
    if (performance.now() < ignoreClicksUntil) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  /** Slides the pad to (left, top), in window pixels. `instant`: moves it there without sliding. */
  function slideTo(left: number, top: number, instant = false) {
    if (!instant) pad.classList.add("is-returning");
    pad.style.right = "auto";
    pad.style.bottom = "auto";
    pad.style.transform = "none";
    pad.style.left = `${left}px`;
    pad.style.top = `${top}px`;
    if (!instant) setTimeout(() => pad.classList.remove("is-returning"), 250);
  }

  /** Where a pad of this size, headed for (left, top), fits wholly inside the safe area. */
  function fitInView(size: { width: number; height: number }, left: number, top: number) {
    return clampToReach(left, top, [{ left: 0, top: 0, width: size.width, height: size.height }], safeArea());
  }

  /** Slides a pad that's partly off screen back into full view. Returns false if it was already. */
  function bringBackOnScreen(): boolean {
    const rect = pad.getBoundingClientRect();
    const { left, top } = fitInView(rect, rect.left, rect.top);
    if (Math.round(left) === Math.round(rect.left) && Math.round(top) === Math.round(rect.top)) return false;
    slideTo(left, top);
    options.onPutAwayChange?.(false);
    return true;
  }

  /** Slides the pad off the bottom right, all but its drag handle, as far as a drag can. */
  function putAway(instant = false) {
    // As far down and right as the drag handle allows.
    const { left, top } = clampToReach(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, [handleBox()], safeArea());
    slideTo(left, top, instant);
    options.onPutAwayChange?.(true);
  }

  /** Whether the pad is showing but partly off the right or bottom edge (put away, or dragged there). */
  function isPutAway(): boolean {
    if (pad.style.display === "none" || !pad.isConnected) return false;
    const rect = pad.getBoundingClientRect();
    const edge = safeArea({ margin: 0 });
    return rect.width > 0 && (rect.right > edge.right + 1 || rect.bottom > edge.bottom + 1);
  }

  /** Brings the pad out (from being put away, or anywhere) centred on (x, y), kept on screen. */
  function bringTo(x: number, y: number) {
    const rect = pad.getBoundingClientRect();
    const { left, top } = fitInView(rect, x - rect.width / 2, y - rect.height / 2);
    slideTo(left, top);
    options.onPutAwayChange?.(false);
  }

  (pad as any).bringTo = bringTo;
  (pad as any).putAway = putAway;
  (pad as any).isPutAway = isPutAway;
  (pad as any).bringBackOnScreen = bringBackOnScreen;
  (pad as any).handleStop = handleStop;
  (pad as any).cycleCorner = cycleCorner;
  (pad as any).moveCurrentPointOrPattern = moveCurrentPointOrPattern;
  (pad as any).updatePadState = updatePadState;

  return pad;
}
