/**
 * Where the edit view's drawer floats: in the top right below the toolbar until it's dragged by a
 * grip somewhere else (it can go off any edge, as long as one of its two grips stays on screen),
 * and shrunk above the on-screen keyboard while something in it is being typed. Like the nudge
 * pad, a tap on its top grip puts it away in the bottom right, with only its header showing, and
 * another tap brings it back.
 */
import { makeDraggable } from "@/lib/dom";
import { clampToReach, gripBoxes, inflate, isKeyboardUp, isReachable, onViewportChange, safeArea } from "@/lib/reach";

/** Where it was dragged to, from the top right of the view. Kept while the app is open. */
let place: { right: number; top: number } | null = null;
/** Where it was before it was put away, to bring it back to. */
let placeBeforePutAway: { right: number; top: number } | null = null;
/** Whether it's put away in the bottom right. */
let putAway = false;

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

  /** Its grips (top left, bottom left): one of them always stays within reach. */
  const grips = () => Array.from(slot.querySelectorAll(".edit-drawer-grip"));
  const area = () => safeArea();
  /** Where it was when a drag began, to go back to if it's dropped where it can't be grabbed. */
  let placeBeforeDrag = place;

  /** Slides it to `to` (null: its usual place). */
  const slideTo = (to: { right: number; top: number } | null) => {
    slot.classList.add("is-returning");
    place = to;
    apply();
    window.setTimeout(() => slot.classList.remove("is-returning"), 250);
  };

  /** Puts it away in the bottom right, as far down as leaves its header (and top grip) showing. */
  const putAwayInCorner = () => {
    const header = slot.querySelector(".edit-drawer-header");
    const r = slot.getBoundingClientRect();
    const h = header?.getBoundingClientRect();
    const headerBox = { left: 0, top: 0, width: r.width, height: h ? h.bottom - r.top : 52 };
    const at = clampToReach(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, [headerBox], area());
    const view = viewBox();
    placeBeforePutAway = place;
    putAway = true;
    slideTo({ right: Math.round(view.left + view.width - (at.left + r.width)), top: Math.round(at.top - view.top) });
  };

  /** Whether the press that's about to be a tap began on the top grip. */
  let pressedTopGrip = false;
  const notePress = (e: PointerEvent) => {
    pressedTopGrip = !!(e.target as Element | null)?.closest?.(".edit-drawer-grip-top");
  };
  slot.addEventListener("pointerdown", notePress, true);

  const stopDragging = makeDraggable(slot, slot, {
    threshold: 4,
    // Only a grip drags.
    ignore: (target) => !target.closest(".edit-drawer-grip"),
    // Anywhere, as long as one grip is left within reach.
    grips: () => gripBoxes(slot, grips()).map((g) => inflate(g)),
    area,
    onDragStart: () => {
      placeBeforeDrag = place;
      putAway = false;
    },
    // A tap on the top grip puts it away, or brings it back if it's put away.
    onTap: () => {
      if (!pressedTopGrip) return;
      if (putAway) {
        putAway = false;
        slideTo(placeBeforePutAway);
      } else {
        putAwayInCorner();
      }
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
      // Dropped under the rail or the system's bars: back to where it was.
      if (!isReachable(grips(), area())) {
        place = placeBeforeDrag;
        apply();
        if (!isReachable(grips(), area())) {
          place = null;
          apply();
        }
      }
    },
  });

  const vv = window.visualViewport;
  const fit = () => {
    const active = document.activeElement;
    const typing = !!active && slot.contains(active) && active.matches("input, textarea");
    const inset = typing && vv ? Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)) : 0;
    slot.style.setProperty("--keyboard-inset", `${Math.round(inset)}px`);
    // A smaller window or a turned screen can leave every grip out of reach: back to the top
    // right. The on-screen keyboard only moves it while something in it is being typed: typing
    // on the pattern leaves it where it is.
    if (place && (typing || !isKeyboardUp())) {
      const r = slot.getBoundingClientRect();
      const kept = clampToReach(r.left, r.top, gripBoxes(slot, grips()).map((g) => inflate(g)), area());
      if (Math.abs(kept.left - r.left) > 1 || Math.abs(kept.top - r.top) > 1 || !isReachable(grips(), area())) {
        place = null;
        putAway = false;
        apply();
      }
    }
  };
  // Focus moves before the keyboard is up or down, so this looks again once it has.
  const fitSoon = () => window.setTimeout(fit, 50);
  vv?.addEventListener("scroll", fit);
  const stopWatchingViewport = onViewportChange(fit);
  slot.addEventListener("focusin", fitSoon);
  slot.addEventListener("focusout", fitSoon);

  return () => {
    stopDragging();
    slot.removeEventListener("pointerdown", notePress, true);
    vv?.removeEventListener("scroll", fit);
    stopWatchingViewport();
    slot.removeEventListener("focusin", fitSoon);
    slot.removeEventListener("focusout", fitSoon);
  };
}
