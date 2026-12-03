/**
 * Where the edit view's drawer floats: in the top right below the toolbar until it's dragged by
 * its grip somewhere else (or pushed down until only the grip shows), and shrunk above the on-screen
 * keyboard while something in it is being typed.
 */
import { makeDraggable } from "@/lib/dom";

/** Where it was dragged to, from the top right of the view. Kept while the app is open. */
let place: { right: number; top: number } | null = null;

/** How much of the drawer stays on screen when it's pushed down or aside: its grip, so it can be grabbed back. */
const KEEP_PX = 52;

/** Makes the drawer's slot draggable by its grip, snapped to the nearest edge, or pushed down until only its grip shows. */
export function placeEditDrawer(slot: HTMLElement): () => void {
  const apply = () => {
    if (place) {
      slot.style.setProperty("--drawer-right", `${place.right}px`);
      slot.style.setProperty("--drawer-top", `${place.top}px`);
    } else {
      slot.style.removeProperty("--drawer-right");
      slot.style.removeProperty("--drawer-top");
    }
  };
  apply();

  const stopDragging = makeDraggable(slot, slot, {
    threshold: 4,
    // Only the grip drags.
    ignore: (target) => !target.closest(".edit-drawer-grip"),
    // It can be pushed down until only its grip is left.
    keepVisible: () => ({ width: slot.offsetWidth, height: KEEP_PX }),
    onDragEnd: () => {
      const r = slot.getBoundingClientRect();
      const view = (slot.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      const vw = view ? view.width : window.innerWidth;
      const vh = view ? view.height : window.innerHeight;
      const vLeft = view ? view.left : 0;
      const vTop = view ? view.top : 0;
      const vRight = view ? view.right : vw;
      const vBottom = view ? view.bottom : vh;
      const margin = 8;

      // Snap to nearest edge (A2)
      const dLeft = Math.max(0, r.left - (vLeft + margin));
      const dRight = Math.max(0, vRight - margin - r.right);
      const dTop = Math.max(0, r.top - (vTop + margin));
      const dBottom = Math.max(0, vBottom - margin - r.bottom);
      const min = Math.min(dLeft, dRight, dTop, dBottom);

      let rightOffset = Math.max(margin, Math.min(vw - margin - r.width, vRight - r.right));
      // Down as far as its grip (not its whole height), so it can be pushed off the bottom.
      let topOffset = Math.max(margin, Math.min(vh - KEEP_PX, r.top - vTop));
      if (min === dLeft) rightOffset = Math.max(margin, vw - margin - r.width);
      else if (min === dRight) rightOffset = margin;
      else if (min === dTop) topOffset = margin;

      place = { right: Math.round(rightOffset), top: Math.round(topOffset) };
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
    // A smaller window or on-screen keyboard can leave it off screen: back to the top right.
    if (place) {
      const r = slot.getBoundingClientRect();
      if (r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.top > window.innerHeight - inset - KEEP_PX) {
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
