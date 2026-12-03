/**
 * Where the edit view's drawer floats: in the top right below the toolbar until it's dragged by a
 * grip somewhere else (it can go off any edge, as long as one of its two grips stays on screen),
 * and shrunk above the on-screen keyboard while something in it is being typed.
 */
import { makeDraggable } from "@/lib/dom";

/** Where it was dragged to, from the top right of the view. Kept while the app is open. */
let place: { right: number; top: number } | null = null;

/** Where a grip sits in the drawer, from its corner (see .edit-drawer-grip in style.css). */
const GRIP = { inset: 6, edgeGap: 2, width: 40, height: 14 };
/** Space kept round a grip that's on screen, so a finger can reach it. */
const GRIP_REACH = 8;

/**
 * Where the drawer ends up when it's headed for (left, top): the nearest place where at least one
 * of its grips (top left, bottom left) is fully on screen.
 */
function keepAGripOnScreen(left: number, top: number, drawer: { width: number; height: number }, view: { width: number; height: number }) {
  const x0 = GRIP_REACH - GRIP.inset;
  const x1 = view.width - GRIP_REACH - GRIP.inset - GRIP.width;
  const clampX = Math.max(x0, Math.min(x1, left));
  // The top grip is GRIP.edgeGap below the drawer's top; the bottom grip, one grip's height above its bottom.
  const topGripOffset = GRIP.edgeGap;
  const bottomGripOffset = drawer.height - GRIP.edgeGap - GRIP.height;
  const best = [topGripOffset, bottomGripOffset]
    .map((offset) => Math.max(GRIP_REACH - offset, Math.min(view.height - GRIP_REACH - GRIP.height - offset, top)))
    .reduce((a, b) => (Math.abs(a - top) <= Math.abs(b - top) ? a : b));
  return { left: clampX, top: best };
}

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

  /** The view the drawer floats in: its size, and where it starts on the page. */
  const viewBox = () => {
    const view = (slot.offsetParent as HTMLElement | null)?.getBoundingClientRect();
    return {
      left: view ? view.left : 0,
      top: view ? view.top : 0,
      width: view ? view.width : window.innerWidth,
      height: view ? view.height : window.innerHeight,
    };
  };

  const stopDragging = makeDraggable(slot, slot, {
    threshold: 4,
    // Only a grip drags.
    ignore: (target) => !target.closest(".edit-drawer-grip"),
    // Anywhere, as long as one grip is left on screen.
    clamp: (left, top) => {
      const view = viewBox();
      const kept = keepAGripOnScreen(left - view.left, top - view.top, { width: slot.offsetWidth, height: slot.offsetHeight }, view);
      return { left: kept.left + view.left, top: kept.top + view.top };
    },
    onDragEnd: () => {
      const r = slot.getBoundingClientRect();
      const view = viewBox();
      const margin = 8;
      let right = view.left + view.width - r.right;
      let topOffset = r.top - view.top;

      // Wholly on screen: it settles against the nearest edge. Part off screen: it stays where it was left.
      const onScreen = r.left >= view.left && r.right <= view.left + view.width && r.top >= view.top && r.bottom <= view.top + view.height;
      if (onScreen) {
        const dLeft = Math.max(0, r.left - (view.left + margin));
        const dRight = Math.max(0, view.left + view.width - margin - r.right);
        const dTop = Math.max(0, r.top - (view.top + margin));
        const dBottom = Math.max(0, view.top + view.height - margin - r.bottom);
        const min = Math.min(dLeft, dRight, dTop, dBottom);
        right = Math.max(margin, right);
        topOffset = Math.max(margin, topOffset);
        if (min === dLeft) right = Math.max(margin, view.width - margin - r.width);
        else if (min === dRight) right = margin;
        else if (min === dTop) topOffset = margin;
      }

      place = { right: Math.round(right), top: Math.round(topOffset) };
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
    // A smaller window or on-screen keyboard can leave both grips off screen: back to the top right.
    if (place) {
      const r = slot.getBoundingClientRect();
      const view = { width: window.innerWidth, height: window.innerHeight - inset };
      const kept = keepAGripOnScreen(r.left, r.top, { width: r.width, height: r.height }, view);
      if (Math.abs(kept.left - r.left) > 1 || Math.abs(kept.top - r.top) > 1) {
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
