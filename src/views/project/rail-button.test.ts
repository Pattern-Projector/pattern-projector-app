import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { bindHoldButton } from "./rail-button";

/** A rail button bound the way the toolbar does it, with the toolbar's open state kept in `shown`. */
function railButton(shown: { open: boolean }, onTap: () => void, onOpen: () => void) {
  const btn = document.createElement("button");
  bindHoldButton(btn, {
    isOpen: () => shown.open,
    open: () => {
      shown.open = true;
      onOpen();
    },
    close: () => {
      shown.open = false;
    },
    onTap,
  });
  document.body.appendChild(btn);
  return btn;
}

const press = (btn: HTMLElement) => btn.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "touch", button: 0, clientX: 10, clientY: 10, bubbles: true }));

describe("a rail button's toolbar", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it("opens on a long press and stays open when the finger lifts", () => {
    const shown = { open: false };
    const onTap = vi.fn();
    const btn = railButton(shown, onTap, () => {});
    press(btn);
    vi.advanceTimersByTime(400);
    expect(shown.open).toBe(true);
    btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(shown.open).toBe(true);
    expect(onTap).not.toHaveBeenCalled();
  });

  it("stays open when the browser's context menu reaches a new copy of the button drawn during the hold", () => {
    const shown = { open: false };
    const onTap = vi.fn();
    let btn = railButton(shown, onTap, () => {
      // Opening the toolbar draws the rail's buttons again, and the held one is replaced.
      btn.remove();
      btn = railButton(shown, onTap, () => {});
    });
    press(btn);
    vi.advanceTimersByTime(400);
    expect(shown.open).toBe(true);

    btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(shown.open).toBe(true);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(shown.open).toBe(true);
    expect(onTap).not.toHaveBeenCalled();
  });

  it("a new press makes a tap a tap again, and a right-click opens and closes it", () => {
    const shown = { open: false };
    const onTap = vi.fn();
    const btn = railButton(shown, onTap, () => {});
    press(btn);
    vi.advanceTimersByTime(400);
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    press(btn);
    btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(onTap).toHaveBeenCalledTimes(1);

    shown.open = false;
    btn.dispatchEvent(new PointerEvent("pointerdown", { pointerType: "mouse", button: 2, bubbles: true }));
    btn.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(shown.open).toBe(true);
  });
});
