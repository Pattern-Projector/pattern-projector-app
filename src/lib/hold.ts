/** How long a press is held to do a button's second action. */
const HOLD_MS = 500;
/** How far a finger can drift and still be holding. */
const HOLD_SLOP_PX = 10;
/** How long after a hold ends its click can still come. */
const CLICK_WAIT_MS = 400;

/**
 * Drops the click that ends a hold, or a tap on a touch screen, wherever it lands: what's under the
 * finger may have been drawn again by then, or something may have opened there. It still counts `within`.
 */
export function dropNextClick(within?: HTMLElement) {
  const drop = (e: Event) => {
    if (!(within && e.target instanceof Node && within.contains(e.target))) {
      e.stopPropagation();
      e.preventDefault();
    }
    stop();
  };
  const stop = () => {
    window.clearTimeout(timer);
    window.removeEventListener("click", drop, true);
    window.removeEventListener("pointerdown", stop, true);
  };
  const timer = window.setTimeout(stop, CLICK_WAIT_MS);
  window.addEventListener("click", drop, true);
  window.addEventListener("pointerdown", stop, true);
}

/**
 * Gives a button a second action for when it's held. `onEnd` runs once the hold is let go: redraw
 * the button there and not in `onHold`, so it isn't taken away from under the finger. A hold
 * doesn't also count as a click.
 */
export function bindHold(btn: HTMLElement, { onHold, onEnd }: { onHold: () => void; onEnd: () => void }) {
  let timer: number | null = null;
  let held = false;
  let start = { x: 0, y: 0 };
  const cancel = () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };
  const finish = () => {
    cancel();
    if (!held) return;
    held = false;
    dropNextClick();
    onEnd();
  };
  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    held = false;
    start = { x: e.clientX, y: e.clientY };
    cancel();
    timer = window.setTimeout(() => {
      timer = null;
      held = true;
      onHold();
      navigator.vibrate?.(10);
    }, HOLD_MS);
  });
  btn.addEventListener("pointermove", (e) => {
    if (timer !== null && Math.hypot(e.clientX - start.x, e.clientY - start.y) > HOLD_SLOP_PX) cancel();
  });
  btn.addEventListener("pointerup", finish);
  btn.addEventListener("pointercancel", finish);
  btn.addEventListener("pointerleave", finish);
  // A long touch would otherwise open the browser's menu.
  btn.addEventListener("contextmenu", (e) => e.preventDefault());
}
