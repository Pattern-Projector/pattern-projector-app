/**
 * Where the edit view's drawer floats: in the bottom right until it's dragged by its header
 * somewhere else, and lifted above the on-screen keyboard while something in it is being typed.
 */
import { makeDraggable } from "@/lib/dom";

/** Where it was dragged to, from the bottom right of the view. Kept while the app is open. */
let place: { right: number; bottom: number } | null = null;

/** Makes the drawer's slot draggable and keeps it on screen. Returns what undoes it. */
export function placeEditDrawer(slot: HTMLElement): () => void {
  const apply = () => {
    if (place) {
      slot.style.setProperty("--drawer-right", `${place.right}px`);
      slot.style.setProperty("--drawer-bottom", `${place.bottom}px`);
    } else {
      slot.style.removeProperty("--drawer-right");
      slot.style.removeProperty("--drawer-bottom");
    }
  };
  apply();

  const stopDragging = makeDraggable(slot, slot, {
    threshold: 4,
    // Only the header drags; its buttons are still buttons.
    ignore: (target) => !target.closest(".edit-drawer-header") || !!target.closest("button, input, a"),
    onDragEnd: () => {
      // Kept by its bottom right corner, so opening a section grows it upwards.
      const r = slot.getBoundingClientRect();
      const view = (slot.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      const right = view ? view.right : window.innerWidth;
      const bottom = view ? view.bottom : window.innerHeight;
      place = { right: Math.round(right - r.right), bottom: Math.round(bottom - r.bottom) };
      for (const prop of ["left", "top", "right", "bottom", "transform"]) slot.style.removeProperty(prop);
      apply();
    },
  });

  const vv = window.visualViewport;
  const fit = () => {
    const active = document.activeElement;
    const typing = !!active && slot.contains(active) && active.matches("input, textarea");
    const inset = typing && vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
    slot.style.setProperty("--keyboard-inset", `${Math.round(inset)}px`);
    // A smaller window can leave it off screen: back to the bottom right.
    if (place) {
      const r = slot.getBoundingClientRect();
      if (r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight) {
        place = null;
        apply();
      }
    }
  };
  // Focus moves before the keyboard is up or down, so this looks again once it has.
  const fitSoon = () => window.setTimeout(fit, 50);
  vv?.addEventListener("resize", fit);
  vv?.addEventListener("scroll", fit);
  window.addEventListener("resize", fit);
  slot.addEventListener("focusin", fitSoon);
  slot.addEventListener("focusout", fitSoon);

  return () => {
    stopDragging();
    vv?.removeEventListener("resize", fit);
    vv?.removeEventListener("scroll", fit);
    window.removeEventListener("resize", fit);
    slot.removeEventListener("focusin", fitSoon);
    slot.removeEventListener("focusout", fitSoon);
  };
}
