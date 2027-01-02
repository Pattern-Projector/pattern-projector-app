import { renderUnitDropdown, type UnitDropdown } from "@/components/dropdown/unit";
import { el } from "@/lib/dom";
import { attachFractionAccessory } from "@/components/fraction-accessory-bar";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";

const UNICODE_FRACTIONS: Record<string, string> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
};

export function evaluateMath(raw: string, allowTrailingDot = false): number | null {
  let str = raw.trim();
  if (!str) return null;
  for (const [uni, frac] of Object.entries(UNICODE_FRACTIONS)) {
    str = str.replaceAll(uni, ` ${frac} `);
  }
  str = str.trim();
  str = str.replace(/^([+-]?\d+)\s+(\d+)\/(\d+)$/, (_, whole, num, den) => {
    return whole.startsWith("-") ? `${whole}-${num}/${den}` : `${whole}+${num}/${den}`;
  });
  if (!/^[0-9.+\-*/()\s]+$/.test(str)) return null;
  if (!allowTrailingDot && /\.\s*($|[^0-9])/.test(str)) return null;

  let pos = 0;

  const skipWhitespace = () => {
    while (pos < str.length && /\s/.test(str[pos])) pos++;
  };

  const parseExpression = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;

    while (true) {
      skipWhitespace();
      if (pos < str.length && (str[pos] === "+" || str[pos] === "-")) {
        const op = str[pos++];
        const right = parseTerm();
        if (right === null) return null;
        left = op === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;

    while (true) {
      skipWhitespace();
      if (pos < str.length && (str[pos] === "*" || str[pos] === "/")) {
        const op = str[pos++];
        const right = parseFactor();
        if (right === null) return null;
        left = op === "*" ? left * right : left / right;
      } else if (
        pos < str.length &&
        (str[pos] === "(" || (pos > 0 && str[pos - 1] === ")" && /[0-9.]/.test(str[pos])))
      ) {
        const right = parseFactor();
        if (right === null) return null;
        left = left * right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseFactor = (): number | null => {
    skipWhitespace();
    if (pos >= str.length) return null;

    if (str[pos] === "+" || str[pos] === "-") {
      const op = str[pos++];
      const factor = parseFactor();
      if (factor === null) return null;
      return op === "-" ? -factor : factor;
    }

    if (str[pos] === "(") {
      pos++;
      const val = parseExpression();
      if (val === null) return null;
      skipWhitespace();
      if (pos >= str.length || str[pos] !== ")") return null;
      pos++;
      return val;
    }

    return parseNumber();
  };

  const parseNumber = (): number | null => {
    skipWhitespace();
    const start = pos;
    let hasDigits = false;
    let hasDot = false;

    while (pos < str.length) {
      const ch = str[pos];
      if (ch >= "0" && ch <= "9") {
        hasDigits = true;
        pos++;
      } else if (ch === ".") {
        if (hasDot) return null;
        hasDot = true;
        pos++;
      } else {
        break;
      }
    }

    if (!hasDigits) return null;
    const num = Number(str.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  };

  const result = parseExpression();
  skipWhitespace();
  if (result === null || pos !== str.length || !Number.isFinite(result) || Number.isNaN(result)) {
    return null;
  }
  return result;
}

interface StepperUnitOptions {
  unit?: string;
  /**
   * Switches between inches and centimetres. Offered as a dropdown, not a button: a tap-to-switch
   * was too easy to hit by accident.
   */
  onToggleUnit?: () => void;
  /** Other units to pick from, in the dropdown (with `onUnitChange`). */
  unitChoices?: string[];
  onUnitChange?: (unit: string) => void;
  /** The dropdown's name, for a screen reader. */
  unitLabel?: string;
  title?: string;
  prefix?: string | Node;
  /** A number typed with a leading + or − is added to the value, not taken as the new one ("+11" moves it on by 11). */
  relativeEntry?: boolean;
  /** Shift steps ten times as far, and Option (Alt) a tenth, with the arrow keys and the − and + buttons. */
  modifierSteps?: boolean;
}

/** How long − or + is held before it keeps stepping (ms). */
const REPEAT_AFTER_MS = 250;
/** The same for a finger, which may rest on the button before it starts to scroll. */
const TOUCH_REPEAT_AFTER_MS = 400;
/** A finger that moves further than this (px) is scrolling. It's also how far a toolbar lets it go before it follows. */
const TAP_SLOP_PX = 6;

/** How many steps to take at once, for the keys held: as in Chrome's dev tools. */
const stepsForKeys = (e: Pick<MouseEvent, "shiftKey" | "altKey">) => (e.shiftKey ? 10 : e.altKey ? 0.1 : 1);

/**
 * Reusable Stepper component for numerical inputs.
 * @param oninput - Called with each new value. `typing` is true while a number is still being
 *   typed; the value is final when it's false (Enter, leaving the field, or the − and + buttons).
 * @param vertical - When true, rotates the decrease button icon 90° (for height dimensions).
 */
export function renderStepper(
  value: number,
  min: number | null,
  max: number | null,
  oninput: (val: number, typing: boolean) => void,
  stepAmount: number = 1,
  vertical: boolean = false,
  formatValue?: (val: number) => string,
  unitOptions?: StepperUnitOptions
) {
  let lastValidValue = value;
  // The value as last set, not as typed: what a relative entry ("+11") is added to.
  let committedValue = value;
  // Typed in since the last commit: Enter and the blur after it commit only once.
  let typed = false;

  const input = el("input", {
    type: "text",
    inputmode: "decimal",
    value: formatValue ? formatValue(value) : value.toString(),
    class: "stepper-input"
  }) as HTMLInputElement;
  if (min !== null) input.min = min.toString();
  if (max !== null) input.max = max.toString();
  attachFractionAccessory(input);

  const show = (val: number) => {
    input.value = formatValue ? formatValue(val) : val.toString();
  };

  const update = (val: number, fromInput = false) => {
    if (min !== null && val < min) val = min;
    if (max !== null && val > max) val = max;
    // Fix floating point math precision issues
    val = Math.round(val * 100000) / 100000;
    lastValidValue = val;
    if (!fromInput) {
      committedValue = val;
      show(val);
    }
    oninput(val, fromInput);
  };

  /** What's in the field as a number: with relative entry, a leading + or − is added to the value. */
  const readInput = (allowTrailingDot: boolean): number | null => {
    const raw = input.value.trim();
    const num = evaluateMath(raw, allowTrailingDot);
    if (num !== null && unitOptions?.relativeEntry && /^[+-]/.test(raw)) return committedValue + num;
    return num;
  };

  const evaluateInput = () => {
    if (!typed) return;
    typed = false;
    update(readInput(true) ?? lastValidValue, false);
  };

  input.oninput = () => {
    typed = true;
    const evaluated = readInput(false);
    if (evaluated !== null) {
      update(evaluated, true);
    }
  };
  input.onchange = () => evaluateInput();
  input.onblur = () => evaluateInput();
  const modifierSteps = !!unitOptions?.modifierSteps;
  /** `delta`, or further or less far with Shift or Option held. */
  const deltaFor = (e: Pick<MouseEvent, "shiftKey" | "altKey">, delta: number) =>
    modifierSteps ? delta * stepsForKeys(e) : delta;

  input.onkeydown = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      evaluateInput();
      input.blur();
    } else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && (modifierSteps || !e.altKey) && !e.metaKey && !e.ctrlKey) {
      // As the + and − buttons do, which Tab passes by.
      e.preventDefault();
      stepBy(deltaFor(e, e.key === "ArrowUp" ? stepAmount : -stepAmount));
    }
  };

  const stepBy = (delta: number) => {
    const current = typed ? committedValue : (evaluateMath(input.value, true) ?? lastValidValue);
    typed = false;
    update(current + delta);
  };

  let holdTimer: number | null = null;
  let holdInterval: number | null = null;
  let activePointerId: number | null = null;
  let cleanupDocListeners: (() => void) | null = null;

  const stopHold = () => {
    activePointerId = null;
    cleanupDocListeners?.();
    cleanupDocListeners = null;
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (holdInterval !== null) {
      clearInterval(holdInterval);
      holdInterval = null;
    }
  };

  const startHold = (e: PointerEvent, delta: number) => {
    // Only primary button for mouse; ignore if already holding
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (activePointerId !== null) return;
    e.preventDefault();

    activePointerId = e.pointerId;
    // A finger (or pen) on − or + may be scrolling the toolbar: it only steps once it's let go or held still.
    const isTouch = e.pointerType === "touch" || e.pointerType === "pen";
    const btn = e.currentTarget as HTMLElement;
    let waiting = isTouch;

    // Listen on the window, in the capture phase, so we always catch the release: even if the
    // pointer leaves the button, the browser doesn't deliver pointerup/pointercancel to the
    // button itself, or something on the way stops it (the measurement layer over the pattern
    // does, so the workspace doesn't see it). Missing it would keep the value stepping.
    const onRelease = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      const tapped = waiting && ev.type === "pointerup";
      stopHold();
      if (tapped) step();
    };
    const onMove = (ev: PointerEvent) => {
      if (waiting && ev.pointerId === activePointerId && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > TAP_SLOP_PX) stopHold();
    };
    // While it's stepping, a finger that drifts doesn't drag the toolbar.
    const keepFromBar = (ev: PointerEvent) => {
      if (!waiting) ev.stopPropagation();
    };
    const onBlur = () => stopHold();
    window.addEventListener('pointerup', onRelease, true);
    window.addEventListener('pointercancel', onRelease, true);
    window.addEventListener('blur', onBlur);
    if (isTouch) {
      window.addEventListener("pointermove", onMove, true);
      btn.addEventListener("pointermove", keepFromBar);
    }
    cleanupDocListeners = () => {
      window.removeEventListener('pointerup', onRelease, true);
      window.removeEventListener('pointercancel', onRelease, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener("pointermove", onMove, true);
      btn.removeEventListener("pointermove", keepFromBar);
    };

    const step = () => {
      if (!input.isConnected) return stopHold();
      stepBy(delta);
    };

    if (!isTouch) step();

    holdTimer = window.setTimeout(() => {
      if (waiting) {
        waiting = false;
        // Every move comes to the button from here on, wherever the finger goes.
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // No such pointer, in tests.
        }
        step();
      }
      holdInterval = window.setInterval(step, 60);
    }, isTouch ? TOUCH_REPEAT_AFTER_MS : REPEAT_AFTER_MS);
  };

  const decreaseIconStyle = vertical ? "transform: rotate(90deg); display: inline-block;" : "";

  let currentUnit = unitOptions?.unit;
  let unitEl: HTMLElement | null = null;
  const toggle = unitOptions?.onToggleUnit;
  const choices = unitOptions?.unitChoices ?? (toggle ? ["in", "cm"] : undefined);
  // With two units, picking the other one is a toggle.
  const onUnitChange = unitOptions?.onUnitChange ?? (toggle ? () => toggle() : undefined);
  const isClickable = !!choices;

  let prefixEl: HTMLElement | null = null;
  if (unitOptions?.prefix) {
    prefixEl = el(
      "span",
      {
        class: "stepper-prefix",
        "aria-hidden": "true",
      },
      [unitOptions.prefix]
    );
  }

  if (currentUnit && choices && onUnitChange) {
    const dropdown = renderUnitDropdown(choices, currentUnit, onUnitChange, {
      label: unitOptions?.unitLabel ?? t("Common.unit"),
      title: unitOptions?.title,
    });
    dropdown.classList.add("stepper-unit", "is-clickable");
    unitEl = dropdown;
  } else if (currentUnit) {
    unitEl = el("span", { class: "stepper-unit stepper-unit-inside" }, [currentUnit]);
  }

  const stepButton = (delta: number, label: string) => ({
    "aria-label": label,
    // The keyboard has the arrows, in the box.
    tabindex: "-1",
    onpointerdown: (e: PointerEvent) => startHold(e, deltaFor(e, delta)),
    // Pressed by a screen reader, with no pointer.
    onclick: (e: MouseEvent) => {
      if (e.detail === 0 && e.isTrusted) stepBy(deltaFor(e, delta));
    },
  });

  const container = el(
    "div",
    {
      class: `stepper ${currentUnit ? (isClickable ? "has-unit" : "has-inside-unit") : ""} ${unitOptions?.prefix ? "has-prefix" : ""} ${vertical ? "is-vertical" : ""}`.trim(),
    },
    [
      el(
        "button",
        {
          type: "button",
          class: "stepper-btn",
          ...stepButton(-stepAmount, t("Common.less")),
          oncontextmenu: (e: Event) => e.preventDefault(),
        },
        [icon("remove", { style: decreaseIconStyle })],
      ),
      ...(prefixEl ? [prefixEl] : []),
      input,
      ...(unitEl && !isClickable ? [unitEl] : []),
      el(
        "button",
        {
          type: "button",
          class: "stepper-btn",
          ...stepButton(stepAmount, t("Common.more")),
          oncontextmenu: (e: Event) => e.preventDefault(),
        },
        [icon("add")],
      ),
      ...(unitEl && isClickable ? [unitEl] : []),
    ]
  );

  (container as any).setUnit = (newUnit: string) => {
    currentUnit = newUnit;
    if (unitEl && isClickable) {
      (unitEl as UnitDropdown).setUnit(newUnit);
    } else if (unitEl) {
      unitEl.textContent = newUnit;
    }
  };

  (container as any).setValue = (newVal: number) => {
    lastValidValue = newVal;
    committedValue = newVal;
    show(newVal);
  };

  return container as typeof container & { setValue: (value: number) => void };
}
