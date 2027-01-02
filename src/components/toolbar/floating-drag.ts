import { el, suppressNextClick } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import { EDGE_MARGIN_PX, getSafeInsets, isKeyboardUp, isReachable, onViewportChange, safeArea } from "@/lib/reach";
import "@/components/toolbar/floating-drag.css";

interface FloatingDragOptions {
  /** Key used to remember the bar's moved position across re-renders. */
  id: string;
  orientation: "vertical" | "horizontal";
  /** Optional inner container where the drag handle should be prepended (defaults to `panel`). */
  handleContainer?: HTMLElement;
  /** Optional callback fired when the bar is moved. */
  onMove?: (pos: { left: number; top: number }) => void;
  /** What a double tap (or double click) on a handle does, such as turning the rail sideways. */
  onHandleDoubleTap?: () => void;
  /** When true, only the drag handles move the bar; touches elsewhere act on the controls inside. */
  gripOnly?: boolean;
  /** When true, releasing a moved bar snaps it to the nearest screen edge. */
  snapToEdge?: boolean;
  /**
   * When true, the bar may slide behind the edit view's drawer (it's drawn under it), but never
   * so far that less than `PEEK_UNDER_DRAWER` of it is left showing.
   */
  peekUnderDrawer?: boolean;
  /**
   * When true, a button with the tools icon shows in the bar's usual place while most of the bar
   * is off screen. Selecting it brings the bar back.
   */
  restoreTab?: boolean;
  /**
   * When true, the bar stays where it was slid to when what's in it gets shorter, for a bar whose
   * buttons change width as they're switched on and off. Otherwise it's brought back on screen whole.
   */
  staysWhenShorter?: boolean;
}

/** Two taps on a handle closer together than this (ms) are a double tap. */
const DOUBLE_TAP_MS = 350;
/** A tap moves less than this (px); more is a drag. */
const TAP_SLOP_PX = 6;
/** How far an arrow key moves a bar by its handle (px). */
const KEY_MOVE_PX = 16;

interface SavedPosition {
  left: number;
  top: number;
}

const savedPositions = new Map<string, SavedPosition>();

function snapPositionToEdge(
  panel: HTMLElement,
  left: number,
  top: number,
): { left: number; top: number } {
  // Settles against the edge of the safe area, not under the camera cutout or system bars.
  const area = safeArea({ margin: 8 });
  const rect = panel.getBoundingClientRect();
  const width = rect.width || panel.offsetWidth || 0;
  const height = rect.height || panel.offsetHeight || 0;
  const maxLeft = Math.max(area.left, area.right - width);
  const maxTop = Math.max(area.top, area.bottom - height);

  const dLeft = Math.max(0, left - area.left);
  const dRight = Math.max(0, maxLeft - left);
  const dTop = Math.max(0, top - area.top);
  const dBottom = Math.max(0, maxTop - top);

  const min = Math.min(dLeft, dRight, dTop, dBottom);
  const clampX = (x: number) => Math.max(area.left, Math.min(maxLeft, x));
  const clampY = (y: number) => Math.max(area.top, Math.min(maxTop, y));

  if (min === dLeft) return { left: area.left, top: clampY(top) };
  if (min === dRight) return { left: maxLeft, top: clampY(top) };
  if (min === dTop) return { left: clampX(left), top: area.top };
  return { left: clampX(left), top: maxTop };
}

/** Minimum length (px) of a bar kept visible on screen so it can always be scrolled or dragged back. */
const MIN_KEEP_VISIBLE = 64;
/** At least this much of a bar's end (its handle and a bit more) stays on screen, enough to grab. */
const MIN_GRAB_PX = 48;
/** How much of a bar's width across a finger needs to slide it from anywhere on it. */
const MIN_PRESS_PX = 16;
/** How much of a bar that's under the drawer stays showing, so it can be grabbed back. */
const PEEK_UNDER_DRAWER = 44;

/** How long (ms) a wheel/trackpad gesture stays locked to the bar after it slides out from under the cursor. */
const WHEEL_SESSION_TIMEOUT_MS = 350;

interface ActiveWheelSession {
  panel: HTMLElement;
  options: FloatingDragOptions;
  lastClientX: number;
  lastClientY: number;
  timer: ReturnType<typeof setTimeout> | null;
}

let activeWheelSession: ActiveWheelSession | null = null;
let windowWheelListenerInstalled = false;
const activeInertiaFrames = new Map<string, number>();

function clearActiveWheelSession() {
  if (activeWheelSession?.timer) {
    clearTimeout(activeWheelSession.timer);
  }
  activeWheelSession = null;
}

function cancelInertia(id: string) {
  const rafId = activeInertiaFrames.get(id);
  if (rafId !== undefined) {
    cancelAnimationFrame(rafId);
    activeInertiaFrames.delete(id);
  }
}

export function resetFloatingPositions(): void {
  savedPositions.clear();
  for (const tab of restoreTabs.values()) tab.remove();
  restoreTabs.clear();
  clearActiveWheelSession();
  for (const id of activeInertiaFrames.keys()) {
    cancelInertia(id);
  }
}

/** Forgets where a bar was moved to, so it goes back to its usual place. */
export function forgetFloatingPosition(id: string): void {
  savedPositions.delete(id);
}

/** The buttons that bring a bar back, by the bar's id. */
const restoreTabs = new Map<string, HTMLElement>();

/** Less of a bar than this shows: it counts as put away. */
const PUT_AWAY_FRACTION = 0.5;

/** How much of a bar's length is on screen, from 0 to 1. */
function shownFraction(panel: HTMLElement, orientation: "vertical" | "horizontal"): number {
  const rect = panel.getBoundingClientRect();
  const size = orientation === "vertical" ? rect.height : rect.width;
  if (size <= 0) return 1; // not laid out yet
  const inset = getSafeInsets();
  const shown = orientation === "vertical"
    ? Math.min(rect.bottom, (window.innerHeight || 768) - inset.bottom) - Math.max(rect.top, inset.top)
    : Math.min(rect.right, (window.innerWidth || 1024) - inset.right) - Math.max(rect.left, inset.left);
  return Math.max(0, shown) / size;
}

/** Shows a bar's restore button while most of the bar is off screen, and hides it otherwise. */
function updateRestoreTab(id: string) {
  const tab = restoreTabs.get(id);
  const panel = livePanels.get(id)?.panel;
  if (!tab) return;
  if (!panel?.isConnected) {
    tab.remove();
    restoreTabs.delete(id);
    return;
  }
  // The keyboard covers the bottom of the screen for a while: that's not a bar put away.
  if (isKeyboardUp()) return;
  const orientation = panel.classList.contains("floating-bar-horizontal") ? "horizontal" : "vertical";
  const putAway = savedPositions.has(id) && shownFraction(panel, orientation) < PUT_AWAY_FRACTION;
  if (putAway) tab.title = tab.ariaLabel = t("Common.showTools");
  tab.hidden = !putAway;
}

function addRestoreTab(panel: HTMLElement, id: string) {
  restoreTabs.get(id)?.remove();
  const tab = el(
    "button",
    {
      type: "button",
      class: "floating-restore-tab",
      hidden: true,
      onclick: () => {
        putBackInPlace(panel, id);
        updateRestoreTab(id);
      },
    },
    [icon("build")],
  );
  document.body.append(tab);
  restoreTabs.set(id, tab);
  // Moves are written to the bar's style, so watching it catches every way the bar can move.
  new MutationObserver(() => updateRestoreTab(id)).observe(panel, { attributes: true, attributeFilter: ["style"] });
  requestAnimationFrame(() => updateRestoreTab(id));
}

/** The bars on the page, and whether each slides from anywhere on it, so a change of screen size can check each one is still within reach. */
const livePanels = new Map<string, { panel: HTMLElement; slides: boolean }>();
let stopWatchingViewport: (() => void) | null = null;

/** Back to where its styles put it, with no moved position kept. */
function putBackInPlace(panel: HTMLElement, id: string) {
  forgetFloatingPosition(id);
  for (const prop of ["left", "top", "right", "bottom", "transform"]) panel.style.removeProperty(prop);
  panel.style.removeProperty("--floating-left");
  panel.style.removeProperty("--floating-top");
}

/**
 * Whether less of a moved bar is on screen than it takes to grab it: after the screen turned or
 * got smaller, a position that was fine before can leave it out of reach. `slides`: it can be
 * moved from anywhere on it, so its handles can be off screen.
 */
function isOutOfReach(panel: HTMLElement, slides = false): boolean {
  const rect = panel.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false; // not laid out yet
  if (slides) return !hasRoomToPress(panel, rect);
  const inset = getSafeInsets();
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const showingX = Math.min(rect.right, vw - inset.right) - Math.max(rect.left, inset.left);
  const showingY = Math.min(rect.bottom, vh - inset.bottom) - Math.max(rect.top, inset.top);
  if (showingX < Math.min(MIN_GRAB_PX, rect.width) || showingY < Math.min(MIN_GRAB_PX, rect.height)) return true;
  // Enough shows, but a handle has to be there to grab, not under the system's bars or another bar.
  return !isReachable(Array.from(panel.querySelectorAll(".floating-drag-handle")));
}

/**
 * Whether enough of a bar shows to slide it by, with a place there nothing else covers. What's in it
 * doesn't matter: a long name can be wider than a phone, so there may be no whole button on screen.
 */
function hasRoomToPress(panel: HTMLElement, rect: DOMRect): boolean {
  const area = safeArea();
  const left = Math.max(rect.left, area.left);
  const top = Math.max(rect.top, area.top);
  const width = Math.min(rect.right, area.right) - left;
  const height = Math.min(rect.bottom, area.bottom) - top;
  const upright = panel.classList.contains("floating-bar-vertical");
  if (width < Math.min(upright ? MIN_PRESS_PX : MIN_GRAB_PX, rect.width)) return false;
  if (height < Math.min(upright ? MIN_GRAB_PX : MIN_PRESS_PX, rect.height)) return false;
  // jsdom has no hit testing.
  if (!document.elementFromPoint) return true;
  const length = upright ? height : width;
  for (let along = MIN_PRESS_PX / 2; along < length; along += MIN_PRESS_PX) {
    const hit = upright
      ? document.elementFromPoint(left + width / 2, top + along)
      : document.elementFromPoint(left + along, top + height / 2);
    if (panel.contains(hit)) return true;
  }
  return false;
}

/**
 * After a bar's been moved: if none of its handles can be grabbed, it goes back to where it was
 * before (when that was within reach), and otherwise to its usual place.
 */
function settleInReach(panel: HTMLElement, options: FloatingDragOptions, before?: SavedPosition) {
  if (!isOutOfReach(panel)) return;
  if (before) {
    applyFloatingPosition(panel, before.left, before.top);
    if (!isOutOfReach(panel)) {
      const pos = { left: Math.round(before.left), top: Math.round(before.top) };
      savedPositions.set(options.id, pos);
      options.onMove?.(pos);
      return;
    }
  }
  putBackInPlace(panel, options.id);
}

function putStrandedBarsBack() {
  for (const id of restoreTabs.keys()) updateRestoreTab(id);
  // The keyboard covers the bottom of the screen for a while: a bar under it stays where it is.
  if (isKeyboardUp()) return;
  for (const [id, { panel, slides }] of livePanels) {
    if (!panel.isConnected) {
      livePanels.delete(id);
    } else if (savedPositions.has(id) && isOutOfReach(panel, slides)) {
      putBackInPlace(panel, id);
    }
  }
}


/**
 * After a bar grew past the edge of the screen, slides it left by up to `maxPx` so some of what
 * it gained shows. It never slides far enough to push its start off screen.
 */
export function nudgeFloatingIntoView(id: string, maxPx: number): void {
  const panel = livePanels.get(id)?.panel;
  if (!panel?.isConnected) return;
  const area = safeArea({ margin: 8 });
  const rect = panel.getBoundingClientRect();
  const shift = Math.min(rect.right - area.right, maxPx, rect.left - area.left);
  if (shift <= 0) return;
  const pos = readPanelPosition(panel);
  applyFloatingPosition(panel, pos.left - shift, pos.top);
  savedPositions.set(id, { left: Math.round(pos.left - shift), top: Math.round(pos.top) });
}

export function getFloatingPosition(id: string): SavedPosition | undefined {
  return savedPositions.get(id);
}

function applyFloatingPosition(panel: HTMLElement, left: number, top: number) {
  const roundedLeft = Math.round(left);
  const roundedTop = Math.round(top);
  panel.style.left = `${roundedLeft}px`;
  panel.style.top = `${roundedTop}px`;
  panel.style.right = "auto";
  panel.style.bottom = "auto";
  panel.style.transform = "none";
  panel.style.setProperty("--floating-left", `${roundedLeft}px`);
  panel.style.setProperty("--floating-top", `${roundedTop}px`);
}

function readPanelPosition(panel: HTMLElement): { left: number; top: number } {
  const offsetParent = (panel.offsetParent as HTMLElement | null) || document.documentElement;
  const parentRect = offsetParent.getBoundingClientRect();
  const rect = panel.getBoundingClientRect();

  const styleLeft = parseFloat(panel.style.left);
  const styleTop = parseFloat(panel.style.top);
  const left = !isNaN(styleLeft) ? styleLeft : rect.left - parentRect.left;
  const top = !isNaN(styleTop) ? styleTop : rect.top - parentRect.top;
  return { left, top };
}

function getPanelAxisSize(panel: HTMLElement, orientation: "vertical" | "horizontal"): number {
  const rect = panel.getBoundingClientRect();
  if (orientation === "horizontal") {
    return rect.width || panel.offsetWidth || panel.scrollWidth || 0;
  }
  return rect.height || panel.offsetHeight || panel.scrollHeight || 0;
}

/** The left edge of the edit view's drawer, when it's open and level with the bar: bars are kept
 * clear of it. It's read from the drawer's slot, which doesn't move as the drawer opens, so it's
 * right while the drawer's still coming in. */
function getEditDrawerLeft(panel: HTMLElement): number | null {
  const slot = document.querySelector(".view-edit.drawer-open .edit-drawer-slot") as HTMLElement | null;
  if (!slot || slot.contains(panel)) return null;
  const rect = slot.getBoundingClientRect();
  const vw = window.innerWidth || 1024;
  if (rect.width <= 0 || rect.left >= vw) return null;
  // The drawer floats in a corner: a bar above or below it can run past its edge.
  const bar = panel.getBoundingClientRect();
  if (bar.height > 0 && (bar.bottom <= rect.top || bar.top >= rect.bottom)) return null;
  return rect.left;
}

/**
 * Where a bar under the edit view's drawer has to move so that enough of it shows: it's pulled
 * out to the side of the drawer, leaving `PEEK_UNDER_DRAWER` of it under the drawer's edge. Null
 * when it doesn't need to move.
 */
function peekOutOfDrawer(panel: HTMLElement): { left: number; top: number } | null {
  const slot = document.querySelector(".view-edit.drawer-open .edit-drawer-slot") as HTMLElement | null;
  if (!slot || slot.contains(panel)) return null;
  const d = slot.getBoundingClientRect();
  const r = panel.getBoundingClientRect();
  if (d.width <= 0 || r.width <= 0 || r.height <= 0) return null;
  const overlapX = Math.min(r.right, d.right) - Math.max(r.left, d.left);
  const overlapY = Math.min(r.bottom, d.bottom) - Math.max(r.top, d.top);
  if (overlapX <= 0 || overlapY <= 0) return null;
  // What shows: the part of the bar the drawer doesn't reach, across or along it.
  const showsX = overlapY >= r.height - 1 ? r.width - overlapX : r.width;
  const showsY = overlapX >= r.width - 1 ? r.height - overlapY : r.height;
  if (showsX >= PEEK_UNDER_DRAWER || showsY >= PEEK_UNDER_DRAWER) return null;
  const pos = readPanelPosition(panel);
  const margin = 8;
  const toLeft = d.left - PEEK_UNDER_DRAWER;
  if (toLeft >= margin) return { left: pos.left + (toLeft - r.left), top: pos.top };
  const above = d.top - PEEK_UNDER_DRAWER;
  return { left: pos.left, top: pos.top + Math.max(margin, above) - r.top };
}

function getVisibleBounds(
  panel: HTMLElement,
  orientation: "vertical" | "horizontal",
): { start: number; end: number } {
  const margin = 8;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const inset = getSafeInsets();

  if (orientation === "vertical") {
    return { start: margin + inset.top, end: vh - margin - inset.bottom };
  }

  let start = margin + inset.left;
  let end = vw - margin - inset.right;

  const rail = document.querySelector(".app-rail") as HTMLElement | null;
  const panelRect = panel.getBoundingClientRect();
  if (rail && rail !== panel) {
    const railRect = rail.getBoundingClientRect();
    const overlapsY =
      panelRect.height === 0 ||
      railRect.height === 0 ||
      (panelRect.bottom > railRect.top && panelRect.top < railRect.bottom);
    if (overlapsY && railRect.left < 100 && railRect.right > 0) {
      start = Math.max(start, Math.round(railRect.right + margin));
    }
  }

  const drawerLeft = getEditDrawerLeft(panel);
  if (drawerLeft !== null) end = Math.min(end, Math.round(drawerLeft - margin));

  return { start, end };
}

/**
 * How far along its length a bar can go: until all that's left on screen is the drag handle at
 * one end (so it can always be grabbed back). Null for a bar without its two handles.
 */
function handleRange(panel: HTMLElement, orientation: "vertical" | "horizontal"): { min: number; max: number } | null {
  const start = panel.querySelector(".floating-drag-handle-start");
  const end = panel.querySelector(".floating-drag-handle-end");
  if (!start || !end) return null;
  const bar = panel.getBoundingClientRect();
  const s = start.getBoundingClientRect();
  const e = end.getBoundingClientRect();
  const vertical = orientation === "vertical";
  const size = vertical ? bar.height : bar.width;
  if (size <= 0) return null;
  // From the bar's start to the far side of its first handle; from its last handle to its end.
  const startSpan = vertical ? s.bottom - bar.top : s.right - bar.left;
  const endSpan = vertical ? bar.bottom - e.top : bar.right - e.left;
  const viewport = vertical ? window.innerHeight || 768 : window.innerWidth || 1024;
  const inset = getSafeInsets();
  const before = EDGE_MARGIN_PX + (vertical ? inset.top : inset.left);
  const after = EDGE_MARGIN_PX + (vertical ? inset.bottom : inset.right);
  // A bar shorter than the room to grab it in is never pushed off, so it keeps the most it can.
  const grab = Math.min(MIN_GRAB_PX, size);
  return { min: before + Math.max(endSpan, grab) - size, max: viewport - after - Math.max(startSpan, grab) };
}

function getScrollRange(
  panel: HTMLElement,
  orientation: "vertical" | "horizontal",
  currentPos: number,
  size: number,
): { minPos: number; maxPos: number } {
  const { start: visibleStart, end: visibleEnd } = getVisibleBounds(panel, orientation);
  const keep = Math.min(MIN_KEEP_VISIBLE, Math.max(32, size));
  const handles = handleRange(panel, orientation);
  const minPos = Math.min(currentPos, visibleStart + keep - size, handles?.min ?? Infinity);
  const maxPos = Math.max(currentPos, visibleEnd - keep, handles?.max ?? -Infinity);
  return { minPos, maxPos };
}

function extractWheelDelta(e: WheelEvent, orientation: "vertical" | "horizontal"): number {
  return orientation === "horizontal"
    ? Math.abs(e.deltaX) >= Math.abs(e.deltaY)
      ? e.deltaX
      : e.deltaY
    : Math.abs(e.deltaY) >= Math.abs(e.deltaX)
      ? e.deltaY
      : e.deltaX;
}

function startOrExtendWheelSession(
  panel: HTMLElement,
  options: FloatingDragOptions,
  clientX: number,
  clientY: number,
) {
  if (activeWheelSession?.timer) {
    clearTimeout(activeWheelSession.timer);
  }
  const timer = setTimeout(() => {
    activeWheelSession = null;
  }, WHEEL_SESSION_TIMEOUT_MS);

  activeWheelSession = {
    panel,
    options,
    lastClientX: clientX,
    lastClientY: clientY,
    timer,
  };
}

function ensureWindowWheelCaptureInstalled() {
  if (windowWheelListenerInstalled || typeof window === "undefined") return;
  windowWheelListenerInstalled = true;

  window.addEventListener(
    "wheel",
    (e: WheelEvent) => {
      if (!activeWheelSession) return;
      const { panel, options, lastClientX, lastClientY } = activeWheelSession;
      if (!panel.isConnected) {
        clearActiveWheelSession();
        return;
      }

      const target = e.target as Node | null;
      // A menu open over the bar scrolls itself; the bar lets go of the wheel.
      if (target instanceof Element && target.closest(".dropdown-menu")) {
        clearActiveWheelSession();
        return;
      }
      const isOverPanel = !!(target && panel.contains(target));
      if (!isOverPanel) {
        const pointerMovedDist = Math.hypot(e.clientX - lastClientX, e.clientY - lastClientY);
        if (pointerMovedDist > 24) {
          clearActiveWheelSession();
          return;
        }
      }

      startOrExtendWheelSession(panel, options, e.clientX, e.clientY);
      e.stopPropagation();
      e.preventDefault();

      const rawDelta = extractWheelDelta(e, options.orientation);
      if (rawDelta !== 0) {
        scrollFloatingPanel(panel, options, rawDelta);
      }
    },
    { capture: true, passive: false },
  );
}

/**
 * Scrolls a floating bar by moving the entire bar along its primary axis, keeping at least
 * `MIN_KEEP_VISIBLE` px on screen so it can always be scrolled back into view.
 */
function scrollFloatingPanel(
  panel: HTMLElement,
  options: FloatingDragOptions,
  scrollDelta: number,
): boolean {
  const size = getPanelAxisSize(panel, options.orientation);
  if (size <= 0 || scrollDelta === 0) return false;

  const { left, top } = readPanelPosition(panel);
  const currentPos = options.orientation === "horizontal" ? left : top;
  const { minPos, maxPos } = getScrollRange(panel, options.orientation, currentPos, size);

  const moveDelta = -scrollDelta;
  const nextPos = Math.min(Math.max(currentPos + moveDelta, minPos), maxPos);
  if (Math.round(nextPos) === Math.round(currentPos)) {
    return false;
  }

  const nextLeft = options.orientation === "horizontal" ? nextPos : left;
  const nextTop = options.orientation === "vertical" ? nextPos : top;
  applyFloatingPosition(panel, nextLeft, nextTop);
  const pos = { left: Math.round(nextLeft), top: Math.round(nextTop) };
  savedPositions.set(options.id, pos);
  options.onMove?.(pos);
  return true;
}

/**
 * Adds a drag handle to a floating rail or toolbar so it can be moved anywhere on screen,
 * and allows bars to be scrolled along their primary axis while keeping enough of the bar
 * visible on screen so it can always be scrolled back.
 */
export function makeFloatingDraggable(panel: HTMLElement, options: FloatingDragOptions): HTMLElement {
  ensureWindowWheelCaptureInstalled();
  panel.classList.add("floating-bar", `floating-bar-${options.orientation}`);

  const host = options.handleContainer ?? panel;
  host.querySelectorAll(":scope > .floating-drag-handle").forEach((h) => h.remove());

  // One handle at each end, so the bar can be grabbed from whichever end is on screen.
  const label = options.onHandleDoubleTap ? t("Common.dragToMoveOrTurn") : t("Common.dragToMove");
  const makeHandle = (end: "start" | "end") =>
    el(
      "div",
      {
        class: `floating-drag-handle floating-drag-handle-${options.orientation} floating-drag-handle-${end}`,
        title: label,
        // The keyboard needs only one of them.
        ...(end === "start" ? { role: "button", tabindex: "0", "aria-label": label } : { "aria-hidden": "true" }),
      },
      [el("span", { class: "floating-drag-pill", "aria-hidden": "true" })],
    );
  const handle = makeHandle("start");
  const endHandle = makeHandle("end");

  host.prepend(handle);
  host.append(endHandle);

  const saved = savedPositions.get(options.id);
  if (saved) applyFloatingPosition(panel, saved.left, saved.top);
  const slides = !options.gripOnly;
  livePanels.set(options.id, { panel, slides });
  if (options.restoreTab) addRestoreTab(panel, options.id);
  stopWatchingViewport ??= onViewportChange(putStrandedBarsBack);
  // If the bar's content shrank on re-render while it was scrolled far off to one side, or a
  // drawer opened over it, pull it back enough that at least MIN_KEEP_VISIBLE stays on screen
  // (with its handle, so it can still be grabbed).
  requestAnimationFrame(() => {
    if (!panel.isConnected) return;
    if (savedPositions.has(options.id) && !isKeyboardUp() && isOutOfReach(panel, slides)) {
      putBackInPlace(panel, options.id);
      return;
    }
    // Bars start centred (in CSS, with auto margins). One longer than the screen would then
    // start off the top (or left) edge, out of reach: it starts at that edge instead.
    if (!savedPositions.has(options.id)) {
      const rect = panel.getBoundingClientRect();
      if (options.orientation === "vertical" ? rect.top < 0 : rect.left < 0) {
        panel.style.setProperty(options.orientation === "vertical" ? "margin-block" : "margin-inline", "0");
      }
    }
    if (options.peekUnderDrawer) {
      const peek = peekOutOfDrawer(panel);
      if (peek) {
        applyFloatingPosition(panel, peek.left, peek.top);
        savedPositions.set(options.id, { left: Math.round(peek.left), top: Math.round(peek.top) });
      }
    }
    if (!savedPositions.has(options.id) && getEditDrawerLeft(panel) === null) return;
    keepOnScreen(false);
  });

  // A bar can be scrolled until only its end handle shows. If its content then gets shorter (the
  // rail swaps to the calibrate tools, say), it's pulled back so the whole bar is on screen
  // again where it fits, and otherwise as much as the scrolling allows.
  const keepOnScreen = (refit: boolean) => {
    const size = getPanelAxisSize(panel, options.orientation);
    if (size <= 0) return;
    const { left, top } = readPanelPosition(panel);
    const currentPos = options.orientation === "horizontal" ? left : top;
    const { start: visibleStart, end: visibleEnd } = getVisibleBounds(panel, options.orientation);
    const keep = Math.min(MIN_KEEP_VISIBLE, Math.max(32, size));
    const handles = handleRange(panel, options.orientation);
    let minAllowed = Math.min(visibleStart + keep - size, handles?.min ?? Infinity);
    let maxAllowed = Math.max(visibleEnd - keep, handles?.max ?? -Infinity);
    if (refit && visibleEnd - visibleStart >= size) {
      minAllowed = visibleStart;
      maxAllowed = visibleEnd - size;
    }
    const clampedPos = Math.min(Math.max(currentPos, minAllowed), maxAllowed);
    if (Math.round(clampedPos) !== Math.round(currentPos)) {
      const nextLeft = options.orientation === "horizontal" ? clampedPos : left;
      const nextTop = options.orientation === "vertical" ? clampedPos : top;
      applyFloatingPosition(panel, nextLeft, nextTop);
      savedPositions.set(options.id, { left: Math.round(nextLeft), top: Math.round(nextTop) });
    }
  };

  if (typeof ResizeObserver !== "undefined") {
    let lastSize = -1;
    const sizeObserver = new ResizeObserver(() => {
      if (!panel.isConnected) {
        sizeObserver.disconnect();
        return;
      }
      const size = getPanelAxisSize(panel, options.orientation);
      const shrank = lastSize > 0 && size < lastSize;
      lastSize = size;
      if (shrank && savedPositions.has(options.id)) keepOnScreen(!options.staysWhenShorter);
    });
    sizeObserver.observe(panel);
  }

  // 1. Free 2D dragging via the drag handle
  let isHandleDragging = false;
  let startClientX = 0;
  let startClientY = 0;
  let startLeft = 0;
  let startTop = 0;
  let lastTapTime = 0;

  const bindHandle = (h: HTMLElement) => {
    h.addEventListener("pointerdown", (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      cancelInertia(options.id);
      isHandleDragging = true;
      startClientX = e.clientX;
      startClientY = e.clientY;

      const current = readPanelPosition(panel);
      startLeft = current.left;
      startTop = current.top;

      try {
        h.setPointerCapture(e.pointerId);
      } catch {
        // ignore in synthetic test events without pointer capture
      }
      panel.classList.add("is-dragging");
      e.preventDefault();
      e.stopPropagation();
    });

    h.addEventListener("pointermove", (e: PointerEvent) => {
      if (!isHandleDragging) return;
      const dx = e.clientX - startClientX;
      const dy = e.clientY - startClientY;

      const vw = window.innerWidth || 1024;
      const vh = window.innerHeight || 768;
      const rect = panel.getBoundingClientRect();
      const width = rect.width || panel.offsetWidth || 0;
      const height = rect.height || panel.offsetHeight || 0;
      const inset = getSafeInsets();
      let minLeft = Math.min(EDGE_MARGIN_PX + inset.left, vw - MIN_KEEP_VISIBLE - width);
      let minTop = Math.min(EDGE_MARGIN_PX + inset.top, vh - MIN_KEEP_VISIBLE - height);
      // Not right under the edit view's drawer: enough is kept beside it to grab again.
      const drawerLeft = getEditDrawerLeft(panel);
      let maxLeft = Math.min(vw - inset.right, drawerLeft ?? vw) - MIN_KEEP_VISIBLE;
      let maxTop = vh - inset.bottom - MIN_KEEP_VISIBLE;
      // Along its length it can go off either end, as long as one of its handles is still there.
      const handles = handleRange(panel, options.orientation);
      if (handles && options.orientation === "vertical") {
        minTop = Math.min(minTop, handles.min);
        maxTop = Math.max(maxTop, handles.max);
      } else if (handles) {
        minLeft = Math.min(minLeft, handles.min);
        if (drawerLeft === null) maxLeft = Math.max(maxLeft, handles.max);
      }
      const nextLeft = Math.max(minLeft, Math.min(maxLeft, startLeft + dx));
      const nextTop = Math.max(minTop, Math.min(maxTop, startTop + dy));

      applyFloatingPosition(panel, nextLeft, nextTop);
      const pos = { left: Math.round(nextLeft), top: Math.round(nextTop) };
      savedPositions.set(options.id, pos);
      options.onMove?.(pos);
    });

    const endHandleDrag = (e: PointerEvent) => {
      if (!isHandleDragging) return;
      isHandleDragging = false;
      let doubleTapped = false;
      if (options.onHandleDoubleTap && e.type === "pointerup") {
        const moved = Math.hypot(e.clientX - startClientX, e.clientY - startClientY) > TAP_SLOP_PX;
        const now = performance.now();
        if (moved) {
          lastTapTime = 0;
        } else if (now - lastTapTime < DOUBLE_TAP_MS) {
          lastTapTime = 0;
          doubleTapped = true;
        } else {
          lastTapTime = now;
        }
      }
      panel.classList.remove("is-dragging");
      try {
        h.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const moved = Math.hypot(e.clientX - startClientX, e.clientY - startClientY) > TAP_SLOP_PX;
      if (moved && !doubleTapped) {
        const pos = readPanelPosition(panel);
        if (options.snapToEdge) {
          const snapped = snapPositionToEdge(panel, pos.left, pos.top);
          applyFloatingPosition(panel, snapped.left, snapped.top);
          const rounded = { left: Math.round(snapped.left), top: Math.round(snapped.top) };
          savedPositions.set(options.id, rounded);
          options.onMove?.(rounded);
        }
        if (options.peekUnderDrawer) {
          const peek = peekOutOfDrawer(panel);
          if (peek) {
            applyFloatingPosition(panel, peek.left, peek.top);
            const rounded = { left: Math.round(peek.left), top: Math.round(peek.top) };
            savedPositions.set(options.id, rounded);
            options.onMove?.(rounded);
          }
        }
      }
      if (moved && !doubleTapped) settleInReach(panel, options, { left: startLeft, top: startTop });
      if (doubleTapped) options.onHandleDoubleTap?.();
    };

    h.addEventListener("pointerup", endHandleDrag);
    h.addEventListener("pointercancel", endHandleDrag);
  };
  bindHandle(handle);
  bindHandle(endHandle);

  // With the keyboard: the arrows move the bar (further with Shift), and Enter turns it, as a double tap does.
  handle.addEventListener("keydown", (e: KeyboardEvent) => {
    if ((e.key === "Enter" || e.key === " ") && options.onHandleDoubleTap) {
      e.preventDefault();
      e.stopPropagation();
      options.onHandleDoubleTap();
      return;
    }
    const by = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
    if (!by || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    cancelInertia(options.id);
    const before = readPanelPosition(panel);
    const step = e.shiftKey ? KEY_MOVE_PX * 4 : KEY_MOVE_PX;
    const pos = { left: Math.round(before.left + by[0] * step), top: Math.round(before.top + by[1] * step) };
    applyFloatingPosition(panel, pos.left, pos.top);
    savedPositions.set(options.id, pos);
    options.onMove?.(pos);
    settleInReach(panel, options, before);
  });

  // 2. Whole-bar scrolling: moves the entire bar along its axis while keeping enough on screen to scroll back
  if (!panel.dataset.floatingScrollBound) {
    panel.dataset.floatingScrollBound = "true";

    // A bar that's never been moved sits in its usual place, centred by its styles. Selecting
    // something in it can change what it holds (Duplicate, New piece), which would centre it
    // again: so it's kept where it is from then on.
    panel.addEventListener(
      "click",
      (e: MouseEvent) => {
        if (!panel.isConnected || savedPositions.has(options.id)) return;
        if ((e.target as Element | null)?.closest?.(".floating-drag-handle")) return;
        savedPositions.set(options.id, readPanelPosition(panel));
      },
      true,
    );

    panel.addEventListener(
      "wheel",
      (e: WheelEvent) => {
        cancelInertia(options.id);
        startOrExtendWheelSession(panel, options, e.clientX, e.clientY);
        const rawDelta = extractWheelDelta(e, options.orientation);
        e.stopPropagation();
        if (rawDelta === 0) return;
        const moved = scrollFloatingPanel(panel, options, rawDelta);
        if (moved) {
          e.preventDefault();
        }
      },
      { passive: false },
    );

    if (!options.gripOnly) {
      // Touch / pointer drag-scroll along the bar (with swipe inertia)
    let isScrollDragging = false;
    let hasExceededThreshold = false;
    let scrollPointerId = -1;
    let scrollStartX = 0;
    let scrollStartY = 0;
    let scrollStartLeft = 0;
    let scrollStartTop = 0;
    let scrollMinPos = 0;
    let scrollMaxPos = 0;
    let lastMoveTime = 0;
    let lastAxisPos = 0;
    let velocityPxPerMs = 0;

    panel.addEventListener("pointerdown", (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(".floating-drag-handle")) return;
      // A mouse on a field selects its text, and a field that's being edited keeps its caret and
      // selection. A finger on any other field drags the bar, and a tap still focuses the field.
      const field = target?.closest("input, select, textarea, [contenteditable='true']");
      if (field && (e.pointerType === "mouse" || field === document.activeElement)) return;

      cancelInertia(options.id);
      const size = getPanelAxisSize(panel, options.orientation);
      if (size <= 0) return;

      const { left, top } = readPanelPosition(panel);
      const currentPos = options.orientation === "horizontal" ? left : top;
      const { minPos, maxPos } = getScrollRange(panel, options.orientation, currentPos, size);

      isScrollDragging = true;
      hasExceededThreshold = false;
      scrollPointerId = e.pointerId;
      scrollStartX = e.clientX;
      scrollStartY = e.clientY;
      scrollStartLeft = left;
      scrollStartTop = top;
      scrollMinPos = minPos;
      scrollMaxPos = maxPos;
      lastMoveTime = performance.now();
      lastAxisPos = options.orientation === "horizontal" ? e.clientX : e.clientY;
      velocityPxPerMs = 0;
    });

    panel.addEventListener("pointermove", (e: PointerEvent) => {
      if (!isScrollDragging || e.pointerId !== scrollPointerId) return;
      const axisCoord = options.orientation === "horizontal" ? e.clientX : e.clientY;
      const axisDelta =
        options.orientation === "horizontal"
          ? e.clientX - scrollStartX
          : e.clientY - scrollStartY;

      if (!hasExceededThreshold) {
        if (Math.abs(axisDelta) <= 6) return;
        hasExceededThreshold = true;
        panel.classList.add("is-dragging");
        try {
          panel.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }

      const now = performance.now();
      const dt = now - lastMoveTime;
      if (dt > 0) {
        const instVel = (axisCoord - lastAxisPos) / dt;
        velocityPxPerMs = velocityPxPerMs * 0.4 + instVel * 0.6;
        lastMoveTime = now;
        lastAxisPos = axisCoord;
      }

      const startPos = options.orientation === "horizontal" ? scrollStartLeft : scrollStartTop;
      const nextPos = Math.min(Math.max(startPos + axisDelta, scrollMinPos), scrollMaxPos);
      const nextLeft = options.orientation === "horizontal" ? nextPos : scrollStartLeft;
      const nextTop = options.orientation === "vertical" ? nextPos : scrollStartTop;
      applyFloatingPosition(panel, nextLeft, nextTop);
      const pos = { left: Math.round(nextLeft), top: Math.round(nextTop) };
      savedPositions.set(options.id, pos);
      options.onMove?.(pos);
      e.preventDefault();
      e.stopPropagation();
    });

    const endScrollDrag = (e: PointerEvent) => {
      if (!isScrollDragging || e.pointerId !== scrollPointerId) return;
      const wasActive = hasExceededThreshold;
      const releaseVelocity = velocityPxPerMs;
      const minPos = scrollMinPos;
      const maxPos = scrollMaxPos;
      isScrollDragging = false;
      hasExceededThreshold = false;
      scrollPointerId = -1;
      velocityPxPerMs = 0;
      panel.classList.remove("is-dragging");
      if (wasActive) {
        try {
          panel.releasePointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        suppressNextClick();

        // Continue with swipe momentum if released with flick velocity
        if (Math.abs(releaseVelocity) > 0.25 && typeof requestAnimationFrame !== "undefined") {
          let frameVel = releaseVelocity * 16;
          const stepInertia = () => {
            if (!panel.isConnected) {
              activeInertiaFrames.delete(options.id);
              return;
            }
            const { left, top } = readPanelPosition(panel);
            const currentPos = options.orientation === "horizontal" ? left : top;
            const nextPos = Math.min(Math.max(currentPos + frameVel, minPos), maxPos);
            if (Math.abs(nextPos - currentPos) < 0.5 || Math.abs(frameVel) < 0.5) {
              activeInertiaFrames.delete(options.id);
              return;
            }
            const nextLeft = options.orientation === "horizontal" ? nextPos : left;
            const nextTop = options.orientation === "vertical" ? nextPos : top;
            applyFloatingPosition(panel, nextLeft, nextTop);
            const pos = { left: Math.round(nextLeft), top: Math.round(nextTop) };
            savedPositions.set(options.id, pos);
            options.onMove?.(pos);
            frameVel *= 0.9;
            activeInertiaFrames.set(options.id, requestAnimationFrame(stepInertia));
          };
          activeInertiaFrames.set(options.id, requestAnimationFrame(stepInertia));
        }
      }
    };

    panel.addEventListener("pointerup", endScrollDrag);
    panel.addEventListener("pointercancel", endScrollDrag);
    }
  }

  return handle;
}
