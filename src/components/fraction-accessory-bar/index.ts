import { el } from "@/lib/dom";
import "./index.css";
import { t } from "@/lib/i18n";
import { visibleBottom } from "@/lib/reach";

/** The keys of the bar: operators have a translated name, fractions show their value. */
export const FRACTION_ITEMS: { label: string; insert?: string; fraction?: string; isOperator?: boolean; title?: string; titleKey?: string }[] = [
  { label: "/", insert: "/", isOperator: true, titleKey: "Fraction.slash" },
  { label: "⅛", fraction: "1/8", title: "1/8" },
  { label: "¼", fraction: "1/4", title: "1/4" },
  { label: "⅜", fraction: "3/8", title: "3/8" },
  { label: "½", fraction: "1/2", title: "1/2" },
  { label: "⅝", fraction: "5/8", title: "5/8" },
  { label: "¾", fraction: "3/4", title: "3/4" },
  { label: "⅞", fraction: "7/8", title: "7/8" },
  { label: "+", insert: " + ", isOperator: true, titleKey: "Fraction.plus" },
  { label: "−", insert: " - ", isOperator: true, titleKey: "Fraction.minus" },
];

let activeBar: HTMLElement | null = null;
let activeInput: HTMLInputElement | null = null;
let cleanupListeners: (() => void) | null = null;

function isTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "ontouchstart" in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.("(pointer: coarse)")?.matches ||
    false
  );
}

export function insertAtCursor(input: HTMLInputElement, text: string) {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.setRangeText(text, start, end, "end");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export function insertFraction(input: HTMLInputElement, fractionStr: string) {
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  const val = input.value;

  if (start !== end) {
    // Replace current selection: if preceded by a digit, ensure space separator
    const prevChar = start > 0 ? val[start - 1] : "";
    const prefix = prevChar && /[\d)]/.test(prevChar) ? ` ${fractionStr}` : fractionStr;
    input.setRangeText(prefix, start, end, "end");
  } else if (start === 0 || val.trim() === "0" || val.trim() === "") {
    input.value = fractionStr;
    input.setSelectionRange(fractionStr.length, fractionStr.length);
  } else {
    // If previous character is a digit or closing parenthesis, add a space (e.g. "2" -> "2 5/8")
    const prevChar = val[start - 1];
    const prefix = prevChar && /[\d)]/.test(prevChar) ? ` ${fractionStr}` : fractionStr;
    input.setRangeText(prefix, start, end, "end");
  }
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Sits the bar on top of the keyboard: at the bottom of the part of the page you can see.
 * Placed from the top, since an iPhone's window height doesn't always shrink for the keyboard,
 * so a gap measured from the bottom can leave the bar behind it.
 */
function setStyle(bar: HTMLElement, prop: "top" | "bottom" | "left" | "width", value: string) {
  if (bar.style[prop] !== value) bar.style[prop] = value;
}

function updateBarPosition(bar: HTMLElement) {
  const vv = window.visualViewport;
  // Where the keyboard shrinks the page itself (Firefox on Android), the bottom of the page is the
  // top of the keyboard, and the browser keeps the bar there with no help.
  const pageShrinks = !!vv && Math.abs(window.innerHeight - (vv.offsetTop + vv.height)) < 2;
  if (vv && !pageShrinks) {
    const height = bar.offsetHeight || 44;
    setStyle(bar, "top", `${Math.max(0, visibleBottom() - height)}px`);
    setStyle(bar, "bottom", "auto");
    setStyle(bar, "left", `${vv.offsetLeft}px`);
    setStyle(bar, "width", `${vv.width}px`);
  } else {
    setStyle(bar, "top", "auto");
    setStyle(bar, "bottom", "0px");
    setStyle(bar, "left", "0px");
    setStyle(bar, "width", "100%");
  }
}

/** How much shorter the visible page is with the keyboard up than without it (px). Any keyboard is taller. */
const KEYBOARD_MIN_PX = 100;

/**
 * Calls `onClosed` when the on-screen keyboard goes away. Closing it with its own button leaves
 * the field focused, so there's no blur to go by: the visible page getting tall again is the sign.
 */
function watchKeyboardClose(onClosed: () => void): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let tallest = vv.height;
  let width = vv.width;
  let sawKeyboard = false;
  const onResize = () => {
    // Turning the screen changes the size without a keyboard: start over.
    if (vv.width !== width) {
      width = vv.width;
      tallest = vv.height;
      sawKeyboard = false;
      return;
    }
    tallest = Math.max(tallest, vv.height);
    const up = vv.height < tallest - KEYBOARD_MIN_PX;
    if (up) sawKeyboard = true;
    else if (sawKeyboard) onClosed();
  };
  vv.addEventListener("resize", onResize);
  return () => vv.removeEventListener("resize", onResize);
}

/** Finishes with the field: commits what's typed, puts the keyboard away and takes the bar down. */
function finishEditing(input: HTMLInputElement) {
  input.dispatchEvent(new Event("change", { bubbles: true }));
  input.blur();
  hideFractionAccessory();
}

export function showFractionAccessory(input: HTMLInputElement): HTMLElement {
  if (activeBar && activeInput === input) {
    return activeBar;
  }
  hideFractionAccessory();

  activeInput = input;

  const bar = el("div", {
    class: "fraction-accessory-bar",
    role: "toolbar",
    "aria-label": t("Fraction.bar"),
  });

  const scrollContainer = el("div", { class: "fraction-accessory-scroll" });

  FRACTION_ITEMS.forEach((item) => {
    const btn = el("button", {
      type: "button",
      class: `fraction-accessory-btn ${item.isOperator ? "btn-operator" : ""}`.trim(),
      title: item.titleKey ? t(item.titleKey) : item.title,
      "data-value": item.fraction || item.insert || "",
    }, [item.label]) as HTMLButtonElement;

    // Prevent pointerdown from stealing focus from the input (keeps iOS keyboard open)
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
    });

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      if (item.fraction) {
        insertFraction(input, item.fraction);
      } else if (item.insert) {
        insertAtCursor(input, item.insert);
      }
    });

    scrollContainer.appendChild(btn);
  });

  const doneBtn = el("button", {
    type: "button",
    class: "fraction-accessory-done",
  }, [t("Common.done")]) as HTMLButtonElement;

  doneBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
  });

  doneBtn.addEventListener("click", (e) => {
    e.preventDefault();
    finishEditing(input);
  });

  bar.appendChild(scrollContainer);
  bar.appendChild(doneBtn);

  document.body.appendChild(bar);
  activeBar = bar;

  updateBarPosition(bar);

  // Followed on every frame while it's up: the keyboard slides in and changes size (its tool row
  // comes and goes) without the browser always saying so, and a position worked out once can end up
  // half behind it.
  let frame = 0;
  const follow = () => {
    if (!bar.isConnected) return;
    updateBarPosition(bar);
    frame = requestAnimationFrame(follow);
  };
  frame = requestAnimationFrame(follow);

  const stopWatchingKeyboard = watchKeyboardClose(() => finishEditing(input));

  cleanupListeners = () => {
    stopWatchingKeyboard();
    cancelAnimationFrame(frame);
  };

  return bar;
}

export function hideFractionAccessory() {
  if (cleanupListeners) {
    cleanupListeners();
    cleanupListeners = null;
  }
  if (activeBar) {
    activeBar.remove();
    activeBar = null;
  }
  activeInput = null;
}

export function attachFractionAccessory(
  input: HTMLInputElement,
  options?: { forceTouch?: boolean }
): () => void {
  const onFocus = () => {
    if (options?.forceTouch || isTouchDevice()) {
      showFractionAccessory(input);
    }
  };

  const onBlur = () => {
    // Small timeout to allow clicks on accessory buttons to process without premature teardown
    setTimeout(() => {
      if (activeInput === input && document.activeElement !== input) {
        hideFractionAccessory();
      }
    }, 150);
  };

  input.addEventListener("focus", onFocus);
  input.addEventListener("blur", onBlur);

  return () => {
    input.removeEventListener("focus", onFocus);
    input.removeEventListener("blur", onBlur);
    if (activeInput === input) {
      hideFractionAccessory();
    }
  };
}
