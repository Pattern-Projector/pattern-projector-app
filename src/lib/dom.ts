import { clampToReach, onViewportChange, safeArea, type Area, type Box } from "@/lib/reach";

/**
 * Lightweight helper to create DOM elements with attributes
 */
/** A button label from its tooltip: drops a trailing shortcut such as "(R)" or "(Ctrl+S)". */
export function shortLabel(tooltip: string): string {
  return tooltip.replace(/\s*\([^)]*\)\s*$/, "").trim() || tooltip;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Partial<HTMLElementTagNameMap[K]> | Record<string, any>,
  children?: (Node | string | null | undefined | false)[],
): HTMLElementTagNameMap[K];
export function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Partial<SVGElementTagNameMap[K]> | Record<string, any>,
  children?: (Node | string | null | undefined | false)[],
): SVGElementTagNameMap[K];
export function el(
  tag: string,
  attrs: Record<string, any> = {},
  children: (Node | string | null | undefined | false)[] = [],
): any {
  const isSvg = ["svg", "path", "g", "rect", "circle", "line"].includes(tag);
  // SVGs require a different namespace to render correctly in the browser
  const element = isSvg
    ? document.createElementNS(
        "http://www.w3.org/2000/svg",
        tag,
      )
    : document.createElement(tag);

  Object.entries(attrs).forEach(([key, value]) => {
    if (key.startsWith("on") && typeof value === "function") {
      // Efficiently map "onclick" to addEventListener("click", ...)
      element.addEventListener(key.toLowerCase().substring(2), value);
    } else if (key === "className" || key === "class") {
      element.setAttribute("class", value);
    } else if (
      key === "value" ||
      key === "selected" ||
      key === "checked" ||
      key === "disabled" ||
      key === "innerHTML"
    ) {
      // Set as property instead of attribute for form states and innerHTML
      (element as any)[key] = value;
      if (key === "value") {
        element.setAttribute(key, value);
      }
    } else if (key === "title") {
      element.setAttribute("title", value);
      element.setAttribute("data-tooltip", value);
    } else {
      element.setAttribute(key, value);
    }
  });

  let hasTextNode = false;
  children.forEach((child) => {
    if (!child) return;
    if (typeof child === "string") {
      if (child.trim().length > 0) {
        hasTextNode = true;
      }
      element.append(document.createTextNode(child));
    } else {
      element.append(child);
    }
  });

  // A button is icon-only when nothing in it reads as text: icons and SVGs don't count, but a
  // label in a child <span> does. Only
  // icon-only buttons get an extra label from "Show Button Labels".
  const hasVisibleLabel =
    hasTextNode ||
    Array.from(element.children).some(
      (c) =>
        !c.classList.contains("icon") &&
        c.tagName.toLowerCase() !== "svg" &&
        (c.textContent || "").trim().length > 0
    );
  // data-label="" says the button's name is for the tooltip only, even with "Show button labels" on.
  if (tag === "button" && !hasVisibleLabel && (attrs.title || attrs["data-tooltip"]) && attrs["data-label"] !== "") {
    element.setAttribute("data-icon-only", "true");
    // "Show Button Labels" shows a short label, not the whole tooltip: by default the tooltip
    // without its trailing shortcut ("Rotate 90 (R)" -> "Rotate 90"); pass data-label to override, or "" for none.
    if (!attrs["data-label"]) {
      const tooltip = String(attrs.title || attrs["data-tooltip"]);
      element.setAttribute("data-label", shortLabel(tooltip));
    }
  }

  return element;
}

/**
 * Enables pointer drag-to-reposition for floating elements, kept within reach (see lib/reach.ts).
 * `threshold`: how far (px) the pointer must move before the element does, so a press that just
 * misses a control doesn't nudge it. `ignore`: presses on these targets never start a drag (the
 * element's own buttons, when the whole element is the handle).
 */
export function makeDraggable(
  element: HTMLElement,
  handle: HTMLElement,
  options?: {
    onDragStart?: () => void;
    onDragEnd?: () => void;
    draggingClass?: string;
    threshold?: number;
    ignore?: (target: Element) => boolean;
    /**
     * The grips that can pull the element back, measured from its top left. It can go off any edge,
     * as long as one of them stays fully on screen (default: the whole element is the grip).
     */
    grips?: () => Box[];
    /** Where a grip can be (default: the safe area, clear of the system's bars). */
    area?: () => Area;
    /** A press and release that didn't move it. */
    onTap?: () => void;
  }
): () => void {
  let pressed = false;
  let isDragging = false;
  let dragStartPointer = { x: 0, y: 0 };
  let dragStartOffset = { left: 0, top: 0 };
  const draggingClass = options?.draggingClass || "is-dragging";
  const threshold = options?.threshold ?? 0;

  /** Where the element ends up when it's headed for (left, top): a grip stays within reach. */
  const clampInReach = (left: number, top: number) => {
    const grips = options?.grips?.() ?? [
      { left: 0, top: 0, width: element.offsetWidth || 150, height: element.offsetHeight || 150 },
    ];
    return clampToReach(left, top, grips, options?.area?.() ?? safeArea());
  };

  /** After the window turns or resizes, a menu that was moved is pulled back to where it can be grabbed. */
  const stopWatching = onViewportChange(() => {
    if (!element.isConnected || !element.style.left || !element.style.top) return;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const kept = clampInReach(rect.left, rect.top);
    if (Math.abs(kept.left - rect.left) < 1 && Math.abs(kept.top - rect.top) < 1) return;
    element.style.left = `${kept.left}px`;
    element.style.top = `${kept.top}px`;
  });

  const startDragging = () => {
    isDragging = true;
    const rect = element.getBoundingClientRect();
    dragStartOffset = { left: rect.left, top: rect.top };
    element.style.right = "auto";
    element.style.bottom = "auto";
    element.style.transform = "none";
    element.style.left = `${dragStartOffset.left}px`;
    element.style.top = `${dragStartOffset.top}px`;
    element.classList.add(draggingClass);
    options?.onDragStart?.();
  };

  const onPointerDown = (e: PointerEvent) => {
    const target = e.target as Element | null;
    if (target && options?.ignore?.(target)) return;
    pressed = true;
    dragStartPointer = { x: e.clientX, y: e.clientY };
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {}
    if (threshold <= 0) startDragging();
    e.preventDefault();
    e.stopPropagation();
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!pressed) return;
    const dx = e.clientX - dragStartPointer.x;
    const dy = e.clientY - dragStartPointer.y;
    if (!isDragging) {
      if (Math.hypot(dx, dy) < threshold) return;
      startDragging();
    }
    let newLeft = dragStartOffset.left + dx;
    let newTop = dragStartOffset.top + dy;

    ({ left: newLeft, top: newTop } = clampInReach(newLeft, newTop));
    element.style.left = `${newLeft}px`;
    element.style.top = `${newTop}px`;
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!pressed) return;
    pressed = false;
    try {
      if (handle.hasPointerCapture(e.pointerId)) {
        handle.releasePointerCapture(e.pointerId);
      }
    } catch {}
    if (isDragging) {
      isDragging = false;
      element.classList.remove(draggingClass);
      options?.onDragEnd?.();
    } else if (e.type === "pointerup") {
      options?.onTap?.();
    }
  };

  handle.addEventListener("pointerdown", onPointerDown);
  handle.addEventListener("pointermove", onPointerMove);
  handle.addEventListener("pointerup", onPointerUp);
  handle.addEventListener("pointercancel", onPointerUp);
  handle.addEventListener("lostpointercapture", onPointerUp);

  return () => {
    stopWatching();
    handle.removeEventListener("pointerdown", onPointerDown);
    handle.removeEventListener("pointermove", onPointerMove);
    handle.removeEventListener("pointerup", onPointerUp);
    handle.removeEventListener("pointercancel", onPointerUp);
    handle.removeEventListener("lostpointercapture", onPointerUp);
  };
}

/** Running inside the iOS or Android app (Capacitor), not a browser or an installed web app. */
export function isNativeApp(): boolean {
  return typeof window !== "undefined" && Boolean((window as any).Capacitor?.isNativePlatform?.());
}

export function isStandalonePWA(): boolean {
  if (typeof window === "undefined") return false;
  if ((navigator as any).standalone === true) return true;
  if (isNativeApp()) return true;

  if (typeof window.matchMedia === "function") {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.matchMedia("(display-mode: minimal-ui)").matches ||
      window.matchMedia("(display-mode: window-controls-overlay)").matches
    );
  }

  return false;
}

interface ToastAction {
  label: string;
  onClick: () => void;
}

export function showToast(
  message: string,
  durationOrOptions: number | { durationMs?: number; action?: ToastAction } = 3000,
): void {
  const options = typeof durationOrOptions === "number" ? { durationMs: durationOrOptions } : durationOrOptions;
  const durationMs = options.durationMs ?? (options.action ? 5000 : 3000);
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.style.cssText = `
    position: fixed;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    background: var(--text-main, #333);
    color: var(--bg-header, #fff);
    padding: 12px 24px;
    border-radius: 8px;
    font-family: inherit;
    font-weight: 500;
    z-index: 10000;
    opacity: 0;
    transition: opacity 0.3s ease-in-out;
    ${options.action ? "display: inline-flex; align-items: center; gap: 12px;" : ""}
  `;
  let handled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const dismiss = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    toast.style.opacity = "0";
    setTimeout(() => toast.remove(), 300);
  };
  if (options.action) {
    const action = options.action;
    const btn = el("button", {
      type: "button",
      class: "toast-action",
      style: "background: transparent; border: 1px solid currentColor; color: inherit; font: inherit; font-weight: 700; padding: 4px 10px; border-radius: 6px; cursor: pointer; white-space: nowrap;",
      onclick: () => {
        if (handled) return;
        handled = true;
        action.onClick();
        dismiss();
      },
    }, [action.label]);
    toast.append(el("span", {}, [message]), btn);
  } else {
    toast.textContent = message;
  }
  document.body.appendChild(toast);

  requestAnimationFrame(() => {
    toast.style.opacity = "1";
  });

  timer = setTimeout(dismiss, durationMs);
}

function isFullscreenSupported(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as any;
  if (doc.fullscreenEnabled === false || doc.webkitFullscreenEnabled === false) {
    return false;
  }
  const el = (doc.documentElement || {}) as any;
  return Boolean(
    doc.fullscreenEnabled ||
    doc.webkitFullscreenEnabled ||
    typeof el.requestFullscreen === "function" ||
    typeof el.webkitRequestFullscreen === "function"
  );
}

/** A phone or tablet: iOS, iPadOS (which says it's a Mac, but has touch) or Android. */
function isMobileOS(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/android|iphone|ipad|ipod/i.test(ua)) return true;
  return navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1;
}

/**
 * Whether full screen is worth offering here: not in the iOS and Android apps or an installed web
 * app on a phone or tablet (they already fill the screen, with nothing of the browser showing),
 * nor where the browser can't do it. A computer's browser always gets it: Chrome on a Mac says
 * display-mode fullscreen for a full-screen window, with its tabs and toolbar still showing.
 */
export function canUseFullscreen(): boolean {
  if (!isFullscreenSupported()) return false;
  // Already full screen: there's always a way out. (A phone's browser says display-mode
  // fullscreen then, which would look like an installed app.)
  if (isFullscreen()) return true;
  if (isNativeApp()) return false;
  if (isStandalonePWA() && isMobileOS()) return false;
  return true;
}

export function isFullscreen(): boolean {
  return Boolean(
    document.fullscreenElement ||
    (document as any).webkitFullscreenElement
  );
}

/** The browser's own full screen (F11, or a Mac's green button), which has no full screen element. */
export const BROWSER_FULLSCREEN_QUERY = "(display-mode: fullscreen)";

/** Whether the window fills the screen, whichever way it got there: a button on the page or the browser's own full screen. */
export function isWindowFullscreen(): boolean {
  return isFullscreen() || (typeof window.matchMedia === "function" && window.matchMedia(BROWSER_FULLSCREEN_QUERY).matches);
}

export function requestFullscreen(element: Element = document.documentElement): Promise<void> {
  const el = element as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  if (typeof el.requestFullscreen === "function") {
    return el.requestFullscreen().catch(() => {});
  }
  if (typeof el.webkitRequestFullscreen === "function") {
    try {
      const res = el.webkitRequestFullscreen();
      if (res instanceof Promise) return res.catch(() => {});
    } catch {}
  }
  return Promise.resolve();
}

export function exitFullscreen(): Promise<void> {
  const doc = document as Document & {
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  if (typeof doc.exitFullscreen === "function") {
    return doc.exitFullscreen().catch(() => {});
  }
  if (typeof doc.webkitExitFullscreen === "function") {
    try {
      const res = doc.webkitExitFullscreen();
      if (res instanceof Promise) return res.catch(() => {});
    } catch {}
  }
  return Promise.resolve();
}

/**
 * Swallows the click that ends a drag or long press, so it doesn't press the button under the
 * finger. Only that gesture's click: a drag on touch often ends with no click at all, so it
 * stops at the next press, or the next tap would be lost.
 */
export function suppressNextClick(): void {
  const swallow = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    stop();
  };
  const stop = () => {
    window.removeEventListener("click", swallow, true);
    window.removeEventListener("pointerdown", stop, true);
  };
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerdown", stop, true);
}
