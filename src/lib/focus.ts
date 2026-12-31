/**
 * Where the keyboard is in the app, for every view:
 *
 * - `holdFocus` keeps Tab inside what covers the screen (a dialog, the menu), closes it on Escape,
 *   and puts the focus back where it was.
 * - `popupKeys` gives every menu and popover the same keys, with no way to get stuck in one.
 * - `installFocusKeeper` keeps the focus in place when what had it is drawn again.
 * - `pressesControl` says when Enter or Space belongs to the button that has the focus, so a view's
 *   shortcuts leave it alone.
 */

const STOPS = "a[href], button, input:not([type='hidden']), select, textarea, [tabindex], [contenteditable='true']";
const PRESSED = "button, a[href], summary, select, [role='button'], [role='tab'], [role='option'], [role^='menuitem'], [role='switch'], [role='checkbox'], [role='radio']";

/** Whether the last thing used was the keyboard, not a mouse, pen or finger. */
let usingKeys = false;
/** Whether what has the focus got it from the keyboard. */
let focusedByKeys = false;

export function isUsingKeys(): boolean {
  return usingKeys;
}

function isShowing(node: Element): boolean {
  return node.isConnected && (node.checkVisibility?.({ visibilityProperty: true }) ?? true);
}

function canFocus(node: Element): node is HTMLElement {
  return node instanceof HTMLElement && node.matches(STOPS) && !node.matches(":disabled, [inert] *") && isShowing(node);
}

/** What Tab stops at in `root`, in order. */
function tabStops(root: Element): HTMLElement[] {
  return Array.from(root.querySelectorAll(STOPS)).filter((n): n is HTMLElement => canFocus(n) && n.tabIndex >= 0);
}

function isTextField(node: Element | null): boolean {
  if (node instanceof HTMLTextAreaElement || (node as HTMLElement | null)?.isContentEditable) return true;
  return node instanceof HTMLInputElement && !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset"].includes(node.type);
}

/**
 * Whether a key presses the control that has the focus: Enter or Space on a button, a tab, a menu's
 * item. Not on a button that was clicked: that keeps the focus, and the next Enter or Space is meant
 * for the pattern (finish the line, pan).
 */
export function pressesControl(e: KeyboardEvent): boolean {
  if (e.key !== "Enter" && e.key !== " ") return false;
  return focusedByKeys && e.target instanceof Element && !!e.target.closest(PRESSED);
}

/** Puts the focus back on what had it before something opened. A touch screen's keyboard isn't brought up by it. */
function giveBack(opener: Element | null) {
  if (!(opener instanceof HTMLElement) || !opener.isConnected || opener === document.body) return;
  if (!usingKeys && isTextField(opener)) return;
  opener.focus({ preventScroll: true });
}

/** Whether the focus is nowhere, or in something that's going (or gone). */
function isFocusLoose(going: Element): boolean {
  const at = document.activeElement;
  return !at || at === document.body || going.contains(at);
}

// ---- What covers the screen: dialogs and the menu ----

interface Hold {
  /** What's covering the screen now: drawn again, it can be another element. */
  root: () => Element | null;
  onEscape: () => void;
}

const holds: Hold[] = [];

function onHeldKey(e: KeyboardEvent) {
  // One taken off the page without being closed holds nothing.
  while (holds.length > 0 && !holds[holds.length - 1].root()?.isConnected) holds.pop();
  const hold = holds[holds.length - 1];
  const root = hold?.root();
  if (!hold || !root) return;
  // What's behind it doesn't hear the keys.
  e.stopPropagation();
  if (e.defaultPrevented) return;
  if (e.key === "Escape") {
    e.preventDefault();
    hold.onEscape();
    return;
  }
  if (e.key !== "Tab") return;
  const stops = tabStops(root);
  if (stops.length === 0) {
    e.preventDefault();
    return;
  }
  const at = document.activeElement;
  const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
  if (at !== edge && at && root.contains(at)) return;
  e.preventDefault();
  (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
}

/**
 * Keeps the keyboard in something that covers the screen until the function it gives is called.
 * `first` is what gets the focus, unless something in it has it already.
 */
export function holdFocus(root: () => Element | null, options: { onEscape: () => void; first?: HTMLElement | null }): () => void {
  const opener = document.activeElement;
  const hold: Hold = { root, onEscape: options.onEscape };
  if (holds.length === 0) document.addEventListener("keydown", onHeldKey);
  holds.push(hold);
  const now = root();
  const first = options.first ?? (now ? tabStops(now)[0] : null);
  if (first && !now?.contains(opener)) first.focus({ preventScroll: true });
  return () => {
    const at = holds.indexOf(hold);
    if (at < 0) return;
    holds.splice(at, 1);
    if (holds.length === 0) document.removeEventListener("keydown", onHeldKey);
    if (!now || isFocusLoose(root() ?? now)) giveBack(opener);
  };
}

// ---- Menus and popovers ----

/** The next one round from the one that has the focus. */
function step(items: HTMLElement[], by: 1 | -1): HTMLElement {
  const at = items.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return by > 0 ? items[0] : items[items.length - 1];
  return items[(at + by + items.length) % items.length];
}

/**
 * The keys of a menu or popover. In a menu (or list) the arrows, Home, End and a letter go to an item;
 * in a panel of controls Tab goes through them. Escape closes either, back to `opener`, and so does
 * Tab when there's nothing further in it, going on from there.
 */
export function popupKeys(popup: HTMLElement, options: { close: () => void; opener: () => HTMLElement | null }) {
  const leave = () => {
    options.close();
    giveBack(options.opener());
  };
  popup.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    const isMenu = popup.getAttribute("role") !== "dialog";
    const typing = isTextField(e.target as Element);
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      leave();
      return;
    }
    if (e.key === "Tab") {
      const stops = tabStops(popup);
      const hasFields = stops.some(isTextField);
      const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
      // Not prevented: Tab goes on from the opener.
      if ((isMenu && !hasFields) || !edge || document.activeElement === edge || document.activeElement === popup) leave();
      // Still in it: a dialog it was opened from doesn't take the focus back.
      else e.stopPropagation();
      return;
    }
    if (!isMenu || typing || e.metaKey || e.ctrlKey || e.altKey) return;
    // The pattern behind doesn't hear a menu's keys.
    e.stopPropagation();
    const items = menuItems(popup);
    if (items.length === 0) return;
    let next: HTMLElement | undefined;
    if (e.key === "ArrowDown") next = step(items, 1);
    else if (e.key === "ArrowUp") next = step(items, -1);
    else if (e.key === "Home") next = items[0];
    else if (e.key === "End") next = items[items.length - 1];
    else if (e.key.length === 1 && e.key !== " ") {
      const at = items.indexOf(document.activeElement as HTMLElement);
      next = [...items.slice(at + 1), ...items.slice(0, at + 1)].find((i) => i.textContent?.trim().toLowerCase().startsWith(e.key.toLowerCase()));
    } else return;
    e.preventDefault();
    next?.focus();
  });
}

/** What can be chosen in a menu, or a list whose items Tab doesn't stop at. */
function menuItems(menu: HTMLElement): HTMLElement[] {
  return Array.from(menu.querySelectorAll(`[role='option'], ${STOPS}`)).filter((n): n is HTMLElement => canFocus(n) && n.getAttribute("aria-disabled") !== "true" && !isTextField(n));
}

/** Puts the focus in a menu or popover that's just opened: on what's chosen in it, or the first thing. */
export function focusPopup(popup: HTMLElement) {
  if (popup.contains(document.activeElement)) return;
  const items = popup.getAttribute("role") === "dialog" ? tabStops(popup) : menuItems(popup);
  (items.find((i) => i.matches("[aria-selected='true']")) ?? items[0])?.focus({ preventScroll: true });
}

// ---- What had the focus is drawn again ----

/** What had the focus: the element, and what it was in, from the nearest out. */
interface Spot {
  node: HTMLElement;
  /** Each thing it was in, and where it was in that. */
  within: { parent: Element; index: number }[];
}

/** What had the focus, the latest last: when one's gone for good, the one before is where it came from. */
const spots: Spot[] = [];
const SPOTS_KEPT = 12;
/** How long something being drawn again can take before the focus goes back to what had it before (ms). */
const REDRAW_WAIT_MS = 200;
/** How long it's looked for after that: a view can take a while to open (ms). */
const LOOK_FOR_MS = 5000;

function noteSpot(node: HTMLElement) {
  const within: Spot["within"] = [];
  for (let at: Element = node; at.parentElement; at = at.parentElement) {
    within.push({ parent: at.parentElement, index: Array.prototype.indexOf.call(at.parentElement.children, at) });
  }
  const was = spots.findIndex((s) => s.node === node);
  if (was >= 0) spots.splice(was, 1);
  spots.push({ node, within });
  if (spots.length > SPOTS_KEPT) spots.shift();
}

/** How alike two elements' classes are, from 0 to 1. */
function classesAlike(a: Element | undefined, b: Element | null | undefined): number {
  if (!a || !b) return a || b ? 0 : 1;
  if (a.classList.length === 0 && b.classList.length === 0) return a.tagName === b.tagName ? 1 : 0;
  const shared = Array.from(a.classList).filter((c) => b.classList.contains(c)).length;
  return shared / Math.max(a.classList.length, b.classList.length);
}

const labelOf = (n: Element) => n.getAttribute("aria-label") || n.getAttribute("data-label") || n.textContent?.trim() || "";
/** What a row, card or tab is for, kept when it's drawn again: its data attributes (not its look). */
const madeFor = (n: Element | undefined | null) =>
  n instanceof HTMLElement ? Object.entries(n.dataset).filter(([k]) => !["tooltip", "label", "iconOnly"].includes(k)).map(([k, v]) => `${k}=${v}`).join("|") : "";

/** The same control as one that's been taken away, if it's there again. With `renamed`, being in the same place is enough. */
function drawnAgain({ node, within }: Spot, renamed = false): HTMLElement | null {
  const root = within.find(({ parent }) => parent.isConnected)?.parent;
  if (!root) return null;
  let best: HTMLElement | null = null;
  let bestScore = 0;
  for (const other of root.querySelectorAll(node.tagName)) {
    const own = classesAlike(node, other);
    const holder = (classesAlike(within[0]?.parent, other.parentElement) + classesAlike(within[1]?.parent, other.parentElement?.parentElement)) / 2;
    if (own < 0.5 || holder < 0.5) continue;
    const sameId = !!node.id && node.id === other.id;
    const sameLabel = labelOf(node) === labelOf(other);
    const sameData = madeFor(node) === madeFor(other);
    // Buttons side by side can differ only by name.
    if (!sameId && !sameLabel && !((sameData || renamed) && indexOf(other) === within[0]?.index)) continue;
    let score = own + holder + (sameId ? 4 : 0) + (sameLabel ? 3 : 0) + (sameData ? 2 : 0);
    // In the same row of a list, or else in the one that's in its place now.
    let at: Element | null = other;
    for (const { parent, index } of within.slice(0, 5)) {
      if (!at?.parentElement) break;
      if (indexOf(at) === index) score += 0.2;
      if (madeFor(parent) && madeFor(parent) === madeFor(at.parentElement)) score += 2;
      at = at.parentElement;
    }
    if (score > bestScore && canFocus(other)) {
      best = other;
      bestScore = score;
    }
  }
  return best;
}

function indexOf(node: Element): number {
  return node.parentElement ? Array.prototype.indexOf.call(node.parentElement.children, node) : -1;
}

/** A row that was around what had the focus, there again: a name that was typed in is its row's. */
function rowAgain({ within }: Spot): HTMLElement | null {
  for (const [i, { parent }] of within.entries()) {
    if (parent.isConnected) return null;
    if (parent instanceof HTMLElement && parent.matches("[tabindex='0'], button")) return drawnAgain({ node: parent, within: within.slice(i + 1) }, true);
  }
  return null;
}

/** Where the focus goes when what had it is gone: the same thing drawn again, or what had it before. */
function nextSpot(lookBack: boolean): HTMLElement | null {
  const last = spots[spots.length - 1];
  if (!last) return null;
  if (last.node.isConnected) return null;
  const again = drawnAgain(last) ?? rowAgain(last);
  if (again || !lookBack) return again;
  for (let i = spots.length - 2; i >= 0; i--) {
    const { node } = spots[i];
    const back = node.isConnected ? (canFocus(node) ? node : null) : drawnAgain(spots[i]);
    if (back) return back;
  }
  return null;
}

/**
 * Keeps the keyboard's place. The views draw their toolbars and lists again after most changes, which
 * takes away the button that was just pressed, and Tab would start over from the top of the page.
 */
export function installFocusKeeper(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** When what had the focus was first found gone. */
  let goneAt: number | null = null;
  /** Enter or Escape was pressed in a text box: it's done with, so it doesn't get the focus back by itself. */
  let letGo = false;
  /** Pressed somewhere that doesn't take the focus (the pattern): the keys are for that now, so what had it doesn't get it back by itself. */
  let pressedAway = false;
  const isLoose = () => !document.activeElement || document.activeElement === document.body;
  const stopWaiting = () => {
    goneAt = null;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const goTo = (node: HTMLElement | null) => {
    if (!node || (letGo && isTextField(node))) return;
    node.focus({ preventScroll: true });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    usingKeys = true;
    if (isTextField(e.target as Element) && (e.key === "Enter" || e.key === "Escape")) letGo = true;
    // From nowhere, Tab goes on from what had the focus last.
    if (e.key === "Tab" && isLoose()) {
      letGo = false;
      goTo(nextSpot(true));
    }
  };
  const onPointerDown = () => {
    usingKeys = false;
    pressedAway = true;
    stopWaiting();
  };
  const onFocusIn = (e: FocusEvent) => {
    focusedByKeys = usingKeys;
    letGo = false;
    pressedAway = false;
    stopWaiting();
    if (e.target instanceof HTMLElement && e.target !== document.body) noteSpot(e.target);
  };
  const observer = new MutationObserver(() => {
    if (!usingKeys || pressedAway || !isLoose()) return;
    const last = spots[spots.length - 1];
    if (!last || last.node.isConnected) return;
    const isFirst = goneAt === null;
    goneAt ??= performance.now();
    if (performance.now() - goneAt > LOOK_FOR_MS) return;
    goTo(nextSpot(false));
    if (isLoose() && isFirst) {
      timer = setTimeout(() => {
        timer = null;
        if (usingKeys && isLoose()) goTo(nextSpot(true));
      }, REDRAW_WAIT_MS);
    }
  });

  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("focusin", onFocusIn, true);
  observer.observe(document.body, { childList: true, subtree: true });
  return () => {
    stopWaiting();
    observer.disconnect();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("focusin", onFocusIn, true);
    spots.length = 0;
    usingKeys = false;
    focusedByKeys = false;
  };
}
