import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";

/** How long a press is held before it opens a button's popover. */
const HOLD_MS = 350;
/** How far a finger can drift during a hold and still count as a hold. */
const HOLD_SLOP_PX = 10;

interface PopoverButtonOptions {
  isOpen: () => boolean;
  open: () => void;
  close: () => void;
  /** What a tap does. Without it, a tap opens or closes the popover. */
  onTap?: () => void;
  /** Parts of the button (a chevron, a badge) that open the popover even when a tap does something else. */
  opensOn?: string;
}

/**
 * A rail button with a popover. A tap runs onTap, or opens and closes the popover; a long press,
 * a right-click or a tap on the chevron or badge opens the popover.
 */
export function bindPopoverButton(btn: HTMLElement, o: PopoverButtonOptions) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;
  let held = false;
  // Whether the popover was open when the press began. The press closes it (it's outside the
  // popover) before the click arrives, so the click goes by this to close rather than reopen.
  let wasOpen: boolean | null = null;

  const cancelHold = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    start = null;
  };
  const toggle = () => {
    const open = wasOpen ?? o.isOpen();
    wasOpen = null;
    if (open) o.close();
    else o.open();
  };

  btn.addEventListener("pointerdown", (e: PointerEvent) => {
    held = false;
    wasOpen = o.isOpen();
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
    // already opened the popover, so this mustn't close it again.
    if (held) return;
    toggle();
  });
  btn.addEventListener("click", (e: MouseEvent) => {
    if (held) {
      held = false;
      wasOpen = null;
      return;
    }
    const onOpener = o.opensOn && (e.target as HTMLElement).closest(o.opensOn);
    if (o.onTap && !onOpener) {
      wasOpen = null;
      o.onTap();
      return;
    }
    e.stopPropagation();
    toggle();
  });
}

/** The title and close button at the top of a rail popover, with the popover's own classes for each. */
export function popoverHeader(
  title: string,
  close: () => void,
  classes: { title: string; close: string },
): HTMLElement {
  return el("div", { class: "rail-popover-header" }, [
    el("span", { class: classes.title }, [title]),
    el("button", {
      class: `btn-ghost icon-only ${classes.close}`,
      "aria-label": t("Common.close"),
      type: "button",
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        close();
      },
    }, [icon("close")]),
  ]);
}
