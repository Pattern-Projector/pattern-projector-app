import { suppressNextClick } from "@/lib/dom";
import "./index.css";

const HOVER_DELAY = 300;
const WARM_GRACE_PERIOD = 250;
const LONG_PRESS_DURATION = 400;

interface TooltipState {
  tooltipEl: HTMLElement | null;
  currentTarget: HTMLElement | null;
  showTimeout: number | null;
  longPressTimeout: number | null;
  touchHideTimeout: number | null;
  lastHideTimestamp: number;
  suppressedTitles: Map<HTMLElement, string>;
  longPressTriggered: boolean;
  touchStartCoords: { x: number; y: number } | null;
  cleanupFns: Array<() => void>;
}

const tooltipState: TooltipState = {
  tooltipEl: null,
  currentTarget: null,
  showTimeout: null,
  longPressTimeout: null,
  touchHideTimeout: null,
  lastHideTimestamp: -Infinity,
  suppressedTitles: new Map(),
  longPressTriggered: false,
  touchStartCoords: null,
  cleanupFns: [],
};

function createTooltipElement(): HTMLElement {
  let el = document.getElementById("app-tooltip");
  if (!el) {
    el = document.createElement("div");
    el.id = "app-tooltip";
    el.className = "app-tooltip";
    el.setAttribute("role", "tooltip");
    el.setAttribute("aria-hidden", "true");
    document.body.appendChild(el);
  }
  return el;
}

export function calculateTooltipPosition(
  targetRect: DOMRect,
  tooltipRect: DOMRect,
  viewport: { width: number; height: number },
  touchPoint?: { x: number; y: number } | null,
  sideContainerRect?: DOMRect | null
): { left: number; top: number; placement: "top" | "bottom" | "left" | "right" } {
  const margin = 8;

  if (touchPoint) {
    let top = touchPoint.y - tooltipRect.height - 16;
    let placement: "top" | "bottom" | "left" | "right" = "top";
    if (top < margin) {
      top = touchPoint.y + 24;
      placement = "bottom";
    }
    let left = touchPoint.x - tooltipRect.width / 2;
    left = Math.max(margin, Math.min(viewport.width - tooltipRect.width - margin, left));
    return { left, top, placement };
  }

  if (sideContainerRect) {
    const top = Math.max(
      margin,
      Math.min(
        viewport.height - tooltipRect.height - margin,
        targetRect.top + (targetRect.height - tooltipRect.height) / 2
      )
    );
    if (sideContainerRect.left - tooltipRect.width - margin >= margin) {
      return { left: sideContainerRect.left - tooltipRect.width - margin, top, placement: "left" };
    }
    if (sideContainerRect.right + margin + tooltipRect.width <= viewport.width - margin) {
      return { left: sideContainerRect.right + margin, top, placement: "right" };
    }
  }

  // Desktop / focus calculation
  let placement: "top" | "bottom" | "left" | "right" = "top";
  let top = targetRect.top - tooltipRect.height - margin;

  if (top < margin) {
    top = targetRect.bottom + margin;
    placement = "bottom";
  }

  // Flip if overflowing bottom
  if (top + tooltipRect.height > viewport.height - margin) {
    top = Math.max(margin, targetRect.top - tooltipRect.height - margin);
    placement = "top";
  }

  let left = targetRect.left + (targetRect.width - tooltipRect.width) / 2;
  left = Math.max(margin, Math.min(viewport.width - tooltipRect.width - margin, left));

  return { left, top, placement };
}

function showTooltip(
  target: HTMLElement,
  text: string,
  touchPoint?: { x: number; y: number } | null
): void {
  if (typeof document !== "undefined" && document.documentElement.dataset.showLabels === "true") {
    return;
  }
  if (!text || !text.trim()) return;

  const el = tooltipState.tooltipEl || createTooltipElement();
  tooltipState.tooltipEl = el;
  tooltipState.currentTarget = target;

  el.textContent = text;
  el.setAttribute("aria-hidden", "false");
  el.classList.add("visible");

  // Position calculation
  const targetRect = target.getBoundingClientRect();
  const tooltipRect = el.getBoundingClientRect();
  const viewport = { width: window.innerWidth, height: window.innerHeight };

  const drawerContent = target.closest(".edit-drawer-content");
  const drawerRect = drawerContent ? target.closest(".edit-drawer")?.getBoundingClientRect() ?? null : null;
  const sideContainerRect = drawerRect && drawerRect.width < viewport.width * 0.75 ? drawerRect : null;

  const { left, top, placement } = calculateTooltipPosition(
    targetRect,
    tooltipRect,
    viewport,
    touchPoint,
    sideContainerRect
  );

  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
  el.setAttribute("data-placement", placement);

  // Accessible description linking
  if (!target.hasAttribute("aria-label") && !target.hasAttribute("aria-labelledby")) {
    target.setAttribute("aria-describedby", "app-tooltip");
  }
}

function hideTooltip(): void {
  if (tooltipState.showTimeout) {
    clearTimeout(tooltipState.showTimeout);
    tooltipState.showTimeout = null;
  }
  if (tooltipState.longPressTimeout) {
    clearTimeout(tooltipState.longPressTimeout);
    tooltipState.longPressTimeout = null;
  }
  if (tooltipState.touchHideTimeout) {
    clearTimeout(tooltipState.touchHideTimeout);
    tooltipState.touchHideTimeout = null;
  }

  const el = tooltipState.tooltipEl;
  if (el) {
    el.classList.remove("visible");
    el.setAttribute("aria-hidden", "true");
  }

  if (tooltipState.currentTarget) {
    if (tooltipState.currentTarget.getAttribute("aria-describedby") === "app-tooltip") {
      tooltipState.currentTarget.removeAttribute("aria-describedby");
    }
    restoreTitle(tooltipState.currentTarget);
    tooltipState.currentTarget = null;
  }

  tooltipState.lastHideTimestamp = Date.now();
  tooltipState.touchStartCoords = null;
}

/** Elements given their title as a label while it's suppressed. */
const namedByTitle = new WeakSet<HTMLElement>();

function suppressTitle(element: HTMLElement): string {
  const currentTitle = element.getAttribute("title");
  const dataTooltip = element.dataset.tooltip;

  if (currentTitle) {
    tooltipState.suppressedTitles.set(element, currentTitle);
    element.dataset.tooltip = currentTitle;
    element.removeAttribute("title");
    // An icon button's title is also its name: it keeps one while the title's away.
    if (!element.hasAttribute("aria-label") && !element.textContent?.trim()) {
      element.setAttribute("aria-label", currentTitle);
      namedByTitle.add(element);
    }
    return currentTitle;
  }
  return dataTooltip || "";
}

function restoreTitle(element: HTMLElement): void {
  const original = tooltipState.suppressedTitles.get(element);
  if (original !== undefined) {
    element.setAttribute("title", original);
    if (namedByTitle.delete(element)) element.removeAttribute("aria-label");
    tooltipState.suppressedTitles.delete(element);
  }
}

function getTooltippedTarget(e: Event): HTMLElement | null {
  const target = e.target as HTMLElement | null;
  if (!target) return null;
  return target.closest<HTMLElement>("[data-tooltip], [title]");
}

export function initTooltip(): () => void {
  // Clean up any existing listeners
  destroyTooltip();

  tooltipState.tooltipEl = createTooltipElement();

  const onPointerOver = (e: PointerEvent) => {
    if (e.pointerType === "touch") return; // Touch handled by pointerdown
    const target = getTooltippedTarget(e);
    if (!target) return;

    const text = suppressTitle(target);
    if (!text) return;

    if (document.documentElement.dataset.showLabels === "true") return;

    if (tooltipState.currentTarget === target) return;

    if (tooltipState.showTimeout) {
      clearTimeout(tooltipState.showTimeout);
    }

    const inDrawerList = Boolean(target.closest(".edit-drawer-content"));
    const isWarm = !inDrawerList && Date.now() - tooltipState.lastHideTimestamp < WARM_GRACE_PERIOD;
    const delay = isWarm ? 0 : HOVER_DELAY;

    if (delay === 0) {
      showTooltip(target, text);
    } else {
      tooltipState.showTimeout = window.setTimeout(() => {
        showTooltip(target, text);
      }, delay);
    }
  };

  const onPointerOut = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const target = getTooltippedTarget(e);
    if (!target) return;

    const related = e.relatedTarget as HTMLElement | null;
    if (target.contains(related)) return;

    restoreTitle(target);
    hideTooltip();
  };

  const onFocusIn = (e: FocusEvent) => {
    const target = getTooltippedTarget(e);
    if (!target) return;

    const text = suppressTitle(target);
    if (!text) return;

    if (document.documentElement.dataset.showLabels === "true") return;

    showTooltip(target, text);
  };

  const onFocusOut = (e: FocusEvent) => {
    const target = getTooltippedTarget(e);
    if (target) {
      restoreTitle(target);
    }
    hideTooltip();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      hideTooltip();
    }
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return;

    const target = getTooltippedTarget(e);
    if (!target) {
      hideTooltip();
      return;
    }

    const text = suppressTitle(target);
    if (!text) return;

    if (document.documentElement.dataset.showLabels === "true") return;

    tooltipState.longPressTriggered = false;
    tooltipState.touchStartCoords = { x: e.clientX, y: e.clientY };

    if (tooltipState.longPressTimeout) {
      clearTimeout(tooltipState.longPressTimeout);
    }

    tooltipState.longPressTimeout = window.setTimeout(() => {
      tooltipState.longPressTriggered = true;
      showTooltip(target, text, tooltipState.touchStartCoords);

      // The long press shows the tooltip; letting go shouldn't press the button too.
      suppressNextClick();
    }, LONG_PRESS_DURATION);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
    if (!tooltipState.touchStartCoords || !tooltipState.longPressTimeout) return;

    const dx = e.clientX - tooltipState.touchStartCoords.x;
    const dy = e.clientY - tooltipState.touchStartCoords.y;
    if (Math.hypot(dx, dy) > 10) {
      // User moved/scrolled finger, cancel long press
      clearTimeout(tooltipState.longPressTimeout);
      tooltipState.longPressTimeout = null;
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return;

    if (tooltipState.longPressTimeout) {
      clearTimeout(tooltipState.longPressTimeout);
      tooltipState.longPressTimeout = null;
    }

    if (tooltipState.longPressTriggered) {
      // Keep tooltip visible briefly after releasing long press
      tooltipState.touchHideTimeout = window.setTimeout(() => {
        hideTooltip();
      }, 1500);
    }
  };

  const onPointerCancel = (e: PointerEvent) => {
    if (e.pointerType !== "touch" && e.pointerType !== "pen") return;
    hideTooltip();
  };

  const onScroll = () => {
    hideTooltip();
  };

  const onClick = () => {
    if (!tooltipState.longPressTriggered) {
      hideTooltip();
    }
  };

  document.addEventListener("pointerover", onPointerOver, true);
  document.addEventListener("pointerout", onPointerOut, true);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointermove", onPointerMove, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("pointercancel", onPointerCancel, true);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("click", onClick, true);

  const cleanup = () => {
    document.removeEventListener("pointerover", onPointerOver, true);
    document.removeEventListener("pointerout", onPointerOut, true);
    document.removeEventListener("focusin", onFocusIn, true);
    document.removeEventListener("focusout", onFocusOut, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("pointermove", onPointerMove, true);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("pointercancel", onPointerCancel, true);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("click", onClick, true);
  };

  tooltipState.cleanupFns.push(cleanup);
  return cleanup;
}

export function destroyTooltip(): void {
  hideTooltip();
  for (const [el, original] of tooltipState.suppressedTitles.entries()) {
    el.setAttribute("title", original);
  }
  tooltipState.suppressedTitles.clear();
  tooltipState.lastHideTimestamp = -Infinity;
  tooltipState.cleanupFns.forEach((fn) => fn());
  tooltipState.cleanupFns = [];
  if (tooltipState.tooltipEl) {
    tooltipState.tooltipEl.remove();
    tooltipState.tooltipEl = null;
  }
}
