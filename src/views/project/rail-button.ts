import "./rail-button.css";

/** How long a press is held before it opens a button's toolbar. */
const HOLD_MS = 350;
/** How far a finger can drift during a hold and still count as a hold. */
const HOLD_SLOP_PX = 10;

interface HoldButtonOptions {
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
  /** What a tap does. Without it, a tap opens or closes the toolbar. */
  onTap?: () => void;
  /** Parts of the button (a chevron, a badge) that open the toolbar even when a tap does something else. */
  opensOn?: string;
}

/**
 * A rail button with a toolbar. A tap runs onTap, or opens and closes the toolbar; a long press,
 * a right-click or a tap on the chevron or badge opens and closes it.
 */
export function bindHoldButton(btn: HTMLElement, o: HoldButtonOptions) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;
  let held = false;

  const cancelHold = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    start = null;
  };
  const toggle = () => {
    if (o.isOpen()) o.close();
    else o.open();
  };

  btn.addEventListener("pointerdown", (e: PointerEvent) => {
    held = false;
    cancelHold();
    if (e.pointerType === "mouse" && e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => {
      timer = null;
      held = true;
      if (!o.isOpen()) o.open();
    }, HOLD_MS);
  });
  btn.addEventListener("pointermove", (e: PointerEvent) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > HOLD_SLOP_PX) cancelHold();
  });
  btn.addEventListener("pointerup", cancelHold);
  btn.addEventListener("pointercancel", cancelHold);
  btn.addEventListener("contextmenu", (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // A touch hold fires this too, on some devices only when the finger lifts. The hold has
    // already opened the toolbar, so this mustn't close it again.
    if (held) return;
    toggle();
  });
  btn.addEventListener("click", (e: MouseEvent) => {
    if (held) {
      held = false;
      return;
    }
    const onOpener = o.opensOn && (e.target as HTMLElement).closest(o.opensOn);
    if (o.onTap && !onOpener) {
      o.onTap();
      return;
    }
    e.stopPropagation();
    toggle();
  });
}
