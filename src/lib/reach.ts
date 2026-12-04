/**
 * Where a menu you can move may go, so it can always be grabbed again. Every movable menu (the
 * rail and toolbars, the edit drawer, the movement pad, the scale panel) uses this one set of
 * rules: a menu may be pushed partly off screen, but at least one of its grips stays fully inside
 * the safe area (clear of the camera cutout, the status and navigation bars and the on-screen
 * keyboard) and isn't covered by anything else.
 */

/** A rectangle: for a grip, from the top left of the menu it moves. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The part of the window a grip can sit in, in window pixels. */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** How far in from the screen's edge a menu can be pushed, besides the system's own insets. */
export const EDGE_MARGIN_PX = 4;
/** Space kept round a grip that's on screen, so a finger can reach it. */
export const GRIP_REACH_PX = 8;
/** Measuring is in fractions of a pixel: a grip this close to the edge is still inside. */
const TOLERANCE_PX = 1;

let insetsCache: { key: string; insets: Insets } | null = null;

/**
 * The room the system keeps at each edge (camera cutouts, status and navigation bars), so a menu
 * can't be pushed under them where it can't be reached. Read from CSS: the browser's own
 * env(safe-area-inset-*), or the --safe-area-inset-* values the Android app sets where the web
 * view doesn't give those.
 */
export function getSafeInsets(): Insets {
  const none = { top: 0, right: 0, bottom: 0, left: 0 };
  if (typeof document === "undefined" || !document.body) return none;
  const key = `${window.innerWidth}x${window.innerHeight}`;
  if (insetsCache?.key === key) return insetsCache.insets;
  const probe = document.createElement("div");
  const side = (name: string) => `padding-${name}:max(env(safe-area-inset-${name}, 0px), var(--safe-area-inset-${name}, 0px));`;
  probe.style.cssText = `position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;${["top", "right", "bottom", "left"].map(side).join("")}`;
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  const insets = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  probe.remove();
  insetsCache = { key, insets };
  return insets;
}

/**
 * How much of the bottom of the page the browser says the keyboard leaves free but it doesn't.
 * On Android in full screen the page reaches under the gesture bar, and the keyboard's top is
 * worked out about one bar's height too low (24 px on a Pixel).
 */
const FULLSCREEN_KEYBOARD_ERROR_PX = 24;

/**
 * Where the visible part of the page ends, in window pixels: the top of the on-screen keyboard
 * when it's up, and the bottom of the window when it isn't.
 */
export function visibleBottom(): number {
  const vv = window.visualViewport;
  const height = window.innerHeight || 768;
  if (!vv) return height;
  const bottom = vv.offsetTop + vv.height;
  const keyboardUp = height - bottom > 100;
  const androidFullscreen = !!document.fullscreenElement && /Android/i.test(navigator.userAgent);
  return keyboardUp && androidFullscreen ? bottom - FULLSCREEN_KEYBOARD_ERROR_PX : bottom;
}

/** How far up from the bottom of the window the on-screen keyboard (and the fraction bar on it) reaches. */
function keyboardRoom(): number {
  const vv = window.visualViewport;
  const height = window.innerHeight || 768;
  let room = vv ? Math.max(0, height - visibleBottom()) : 0;
  // The fraction bar sits on the keyboard, at the bottom of what's showing.
  const bar = document.querySelector(".fraction-accessory-bar");
  const r = bar?.getBoundingClientRect();
  if (r && r.height > 0) room = Math.max(room, height - r.top);
  return room;
}

/**
 * The part of the window a grip can sit in: the window less the system's insets, the on-screen
 * keyboard and a small margin. `margin` is that margin; `bottomExtra` is more room to keep at the
 * bottom.
 */
export function safeArea(options: { margin?: number; bottomExtra?: number } = {}): Area {
  const margin = options.margin ?? EDGE_MARGIN_PX;
  const insets = getSafeInsets();
  const width = window.innerWidth || 1024;
  const height = window.innerHeight || 768;
  return {
    left: margin + insets.left,
    top: margin + insets.top,
    right: width - margin - insets.right,
    bottom: height - margin - Math.max(insets.bottom, keyboardRoom()) - (options.bottomExtra ?? 0),
  };
}

/** A box grown by `by` px on every side. */
export function inflate(box: Box, by: number = GRIP_REACH_PX): Box {
  return { left: box.left - by, top: box.top - by, width: box.width + 2 * by, height: box.height + 2 * by };
}

/** Where each grip sits in its menu, measured from the menu's top left. */
export function gripBoxes(menu: Element, grips: Iterable<Element>): Box[] {
  const m = menu.getBoundingClientRect();
  const boxes: Box[] = [];
  for (const grip of grips) {
    const r = grip.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) boxes.push({ left: r.left - m.left, top: r.top - m.top, width: r.width, height: r.height });
  }
  return boxes;
}

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), Math.max(min, max));

/**
 * The nearest place to (left, top), where the menu's top left is headed, with at least one grip
 * fully inside `area`. A menu can go off any edge, as far as that one grip allows. With no
 * grips measured the place is left as it is.
 */
export function clampToReach(left: number, top: number, grips: Box[], area: Area): { left: number; top: number } {
  let best: { left: number; top: number } | null = null;
  let bestDistance = Infinity;
  for (const g of grips) {
    const l = clamp(left, area.left - g.left, area.right - g.left - g.width);
    const t = clamp(top, area.top - g.top, area.bottom - g.top - g.height);
    const distance = Math.hypot(l - left, t - top);
    if (distance < bestDistance) {
      best = { left: l, top: t };
      bestDistance = distance;
    }
  }
  return best ?? { left, top };
}

/**
 * Whether one of the grips can be grabbed: fully inside the safe area, and with nothing else on
 * top of it. Grips that haven't been laid out can't be told, so they count as reachable.
 */
export function isReachable(grips: Element[], area: Area = safeArea()): boolean {
  const measured = grips.filter((g) => {
    const r = g.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  if (measured.length === 0) return true;
  return measured.some((grip) => {
    const r = grip.getBoundingClientRect();
    const inside =
      r.left >= area.left - TOLERANCE_PX &&
      r.top >= area.top - TOLERANCE_PX &&
      r.right <= area.right + TOLERANCE_PX &&
      r.bottom <= area.bottom + TOLERANCE_PX;
    if (!inside) return false;
    // jsdom has no hit testing.
    const hit = document.elementFromPoint?.((r.left + r.right) / 2, (r.top + r.bottom) / 2);
    return !hit || grip.contains(hit);
  });
}

const watchers = new Set<() => void>();
let watching = false;

/** The window's height with no keyboard up, at its width now (it's measured again when it turns). */
let fullWindow = { width: 0, height: 0 };

function noteWindowSize() {
  const width = window.innerWidth || 1024;
  const height = window.innerHeight || 768;
  if (width !== fullWindow.width) fullWindow = { width, height };
  else fullWindow.height = Math.max(fullWindow.height, height);
}

/**
 * Whether the on-screen keyboard is up, or coming or going: something is being typed in, or the
 * window or what shows of it is well short of its full height. Some browsers (Chrome on Android)
 * make the window itself shorter, so the keyboard doesn't show as a gap at the bottom.
 */
export function isKeyboardUp(): boolean {
  const active = document.activeElement;
  if (active?.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, [contenteditable='true']")) return true;
  if (typeof matchMedia === "function" && !matchMedia("(pointer: coarse)").matches) return false;
  noteWindowSize();
  const height = window.innerHeight || 768;
  const showing = Math.min(height, visibleBottom());
  return fullWindow.height - showing > 100;
}

function notifyWatchers() {
  noteWindowSize();
  for (const fn of [...watchers]) fn();
}

/**
 * Calls `fn` when the window turns, resizes or the keyboard comes or goes, so a menu moved
 * before can be checked it's still within reach. Returns a function that stops it.
 */
export function onViewportChange(fn: () => void): () => void {
  watchers.add(fn);
  if (!watching && typeof window !== "undefined") {
    watching = true;
    noteWindowSize();
    window.addEventListener("resize", notifyWatchers);
    window.addEventListener("orientationchange", notifyWatchers);
    window.visualViewport?.addEventListener("resize", notifyWatchers);
  }
  return () => {
    watchers.delete(fn);
  };
}
