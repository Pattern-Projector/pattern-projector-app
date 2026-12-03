/**
 * A popover that opens beside a rail button, or at a point (a tap on the canvas). Only one is
 * open at a time per instance, and it closes on Escape or a click outside it.
 */
export function anchoredPopover() {
  let active: HTMLElement | null = null;
  let cleanup: (() => void) | null = null;

  function close() {
    if (cleanup) {
      const c = cleanup;
      cleanup = null;
      c();
    }
    if (active) {
      active.remove();
      active = null;
    }
  }

  function isOpen(): boolean {
    return active !== null && active.isConnected;
  }

  /** Shows the popover next to the anchor. onClose runs after it's removed by any route. */
  function show(popover: HTMLElement, anchor: HTMLElement | { x: number; y: number }, onClose: () => void) {
    const anchorEl = anchor instanceof HTMLElement ? anchor : null;
    const rect: Pick<DOMRect, "left" | "right" | "top"> = anchor instanceof HTMLElement
      ? anchor.getBoundingClientRect()
      : { left: anchor.x, right: anchor.x, top: anchor.y };
    let left = rect.right + 8;
    if (left + 240 > window.innerWidth) {
      left = Math.max(8, rect.left - 240 - 8);
    }
    const top = Math.max(8, Math.min(rect.top, window.innerHeight - 250));
    popover.style.left = `${left}px`;
    popover.style.top = `${top}px`;

    document.body.appendChild(popover);
    active = popover;
    // Kept on screen by its real height (a tall panel near the bottom moves up).
    const height = popover.offsetHeight;
    if (height > 0 && top + height > window.innerHeight - 8) {
      popover.style.top = `${Math.max(8, window.innerHeight - height - 8)}px`;
    }

    // On a narrow screen there's no room beside the button, and the menu would cover it (and the
    // press that opened it would choose the first item). Open under the button, or above it.
    if (anchorEl) {
      const a = anchorEl.getBoundingClientRect();
      const m = popover.getBoundingClientRect();
      if (m.left < a.right && m.right > a.left && m.top < a.bottom && m.bottom > a.top) {
        const below = a.bottom + 4;
        const above = a.top - m.height - 4;
        const fitsBelow = below + m.height <= window.innerHeight - 8;
        popover.style.top = `${fitsBelow ? below : Math.max(8, above)}px`;
        popover.style.left = `${Math.max(8, Math.min(a.right - m.width, window.innerWidth - m.width - 8))}px`;
      }
    }

    // On a rail turned sideways along the bottom, it opens above the button instead.
    if (anchorEl?.closest(".rail-horizontal")) {
      const r = anchorEl.getBoundingClientRect();
      const width = popover.offsetWidth || 240;
      const height = popover.offsetHeight || 250;
      const above = r.top - height - 8;
      popover.style.top = `${above >= 8 ? above : Math.min(r.bottom + 8, window.innerHeight - height - 8)}px`;
      popover.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
    }

    const outsideClick = (e: MouseEvent | PointerEvent) => {
      if (!popover.contains(e.target as Node) && !anchorEl?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    queueMicrotask(() => {
      document.addEventListener("pointerdown", outsideClick);
    });

    cleanup = () => {
      document.removeEventListener("pointerdown", outsideClick);
      document.removeEventListener("keydown", onKey);
      onClose();
    };
  }

  return { close, isOpen, show };
}
