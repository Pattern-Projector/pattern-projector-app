/**
 * Menus open when the button is pressed, and a choice is made when the pointer is let go over it,
 * so one press-drag-release picks an item. A keyboard press still clicks as usual.
 *
 * A button on a bar that can be dragged (the rail) opens on a tap instead: a press there may be
 * the start of a drag, and it mustn't open the menu.
 *
 * It works for every menu at once: a button that says `aria-haspopup` opens on pointer down, and
 * an item in a menu or popover chooses on pointer up. Each one runs its own click handler.
 */

/** What opens a menu. */
const OPENER = "[aria-haspopup]:not(:disabled):not([aria-disabled='true'])";

/** What's in a menu that can be chosen. */
const CHOICE = [
  ".dropdown-menu .dropdown-item",
  ".dropdown-menu .menu-item",
  ".card-menu-popover .card-menu-item",
].join(", ");

let installed = false;
/** The element whose real click (after the press) has already been handled. */
let handled: Element | null = null;

function isPrimaryPress(e: PointerEvent): boolean {
  return e.isPrimary && (e.pointerType === "touch" || e.button === 0);
}

/** Runs the element's click now, and ignores the click that follows the press. */
function clickNow(target: Element): void {
  handled = target;
  (target as HTMLElement).click();
}

export function installPressMenus(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;

  document.addEventListener(
    "pointerdown",
    (e) => {
      handled = null;
      if (!isPrimaryPress(e) || !(e.target instanceof Element)) return;
      // A touch stays with the element it started on; let it go so the menu's items get the release.
      if (e.target.hasPointerCapture?.(e.pointerId)) e.target.releasePointerCapture(e.pointerId);
      const opener = e.target.closest(OPENER);
      if (opener && !opener.closest(".floating-bar")) clickNow(opener);
    },
    true,
  );

  document.addEventListener(
    "pointerup",
    (e) => {
      if (!isPrimaryPress(e) || !(e.target instanceof Element)) return;
      const choice = e.target.closest(CHOICE);
      if (!choice || choice.matches(".disabled, :disabled, [aria-disabled='true']")) return;
      clickNow(choice);
    },
    true,
  );

  // The click that comes after a press was already handled on pointer down or up.
  document.addEventListener(
    "click",
    (e) => {
      const target = handled;
      if (!target || e.detail === 0) return;
      handled = null;
      // A menu that's drawn again when an item is chosen (a switch in the Display panel) has a
      // new item under the finger by the time the click comes. On touch the click goes to that
      // new item, and would choose it a second time.
      const redrawn = !target.isConnected && e.target instanceof Element && !!e.target.closest(CHOICE);
      if ((e.target instanceof Node && target.contains(e.target)) || redrawn) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
}
