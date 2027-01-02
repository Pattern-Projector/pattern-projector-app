/**
 * Where the edit view's drawer floats: in the top right below the toolbar until it's dragged by a
 * grip somewhere else (it can go off any edge, as long as one of its two grips stays on screen),
 * and shrunk above the on-screen keyboard while something in it is being typed. Closed, it's rolled
 * up to just its header, where it is. Its Pieces button opens and closes it, or a tap on its top grip.
 */
import { makeDraggable } from "@/lib/dom";
import { clampToReach, gripBoxes, inflate, isKeyboardUp, isReachable, onViewportChange, safeArea } from "@/lib/reach";

/** Where it was dragged to, from the top right of the view. Kept while the app is open. */
let place: { right: number; top: number } | null = null;

/** How long rolling up or opening out takes (ms). */
const FOLD_MS = 200;

export interface DrawerPlace {
  /** Rolls it up to its header, or opens it out. `draw` draws what's in it, part way through. */
  setOpen: (open: boolean, draw?: () => void) => void;
  /** Whether what's under the header is on screen: it's open, or still rolling up. */
  showsContent: () => boolean;
  /** Ends any rolling up or opening out now, so it can be measured as it'll be. */
  settle: () => void;
  destroy: () => void;
}

/**
 * Makes the drawer's slot draggable by its grips. Whether it's open belongs to the view: a tap on
 * the top grip only asks for the other with `onToggle`.
 */
export function placeEditDrawer(slot: HTMLElement, { open, onToggle }: { open: boolean; onToggle: () => void }): DrawerPlace {
  let collapsed = !open;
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
  slot.classList.toggle("is-collapsed", collapsed);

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

  /** Moves an opened out drawer up just enough that its bottom edge is on screen. */
  const bringBottomIntoView = () => {
    if (!place) return;
    const from = place;
    // Its full height is what it has in its usual place: lower down, a short screen squeezes it.
    place = null;
    apply();
    const height = slot.getBoundingClientRect().height;
    place = from;
    apply();
    const margin = 8;
    const visible = safeArea({ margin });
    const view = viewBox();
    const top = Math.round(Math.max(visible.top, visible.bottom - height) - view.top);
    if (top >= from.top) return;
    slot.getBoundingClientRect(); // so it slides from where it was
    slot.classList.add("is-returning");
    place = { right: from.right, top };
    apply();
    window.setTimeout(() => slot.classList.remove("is-returning"), FOLD_MS + 50);
  };

  let folding: Animation | null = null;
  const settle = () => {
    const animation = folding;
    folding = null;
    slot.classList.remove("is-folding");
    animation?.cancel();
  };
  /** Rolls it up to its header, or opens it out again. Its top edge stays put if there's room under it. */
  const setOpen = (toOpen: boolean, draw?: () => void) => {
    const to = !toOpen;
    if (collapsed === to) return;
    const height = () => slot.querySelector(".edit-drawer")?.getBoundingClientRect().height ?? 0;
    const from = height();
    settle();
    const animates = !!from && !!slot.animate && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    collapsed = to;
    // What's in it stays drawn while it rolls up. The slot is what's animated: the drawer in it can
    // be drawn again part way through.
    slot.classList.toggle("is-folding", animates);
    // Opened first, so a list that's drawn in it can be scrolled back to where it was.
    if (!to) slot.classList.remove("is-collapsed");
    draw?.();
    slot.classList.remove("is-folding");
    slot.classList.toggle("is-collapsed", to);
    if (!to) bringBottomIntoView();
    if (!animates) return;
    const end = height();
    slot.classList.add("is-folding");
    const animation = slot.animate([{ height: `${from}px` }, { height: `${end}px` }], { duration: FOLD_MS, easing: "ease-out" });
    folding = animation;
    const done = () => {
      if (folding !== animation) return;
      folding = null;
      slot.classList.remove("is-folding");
    };
    animation.onfinish = done;
    animation.oncancel = done;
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
    },
    onTap: () => {
      if (pressedTopGrip) onToggle();
    },
    onDragEnd: () => {
      const r = slot.getBoundingClientRect();
      const view = viewBox();
      // It stays where it's dropped.
      place = { right: Math.round(view.left + view.width - r.right), top: Math.round(r.top - view.top) };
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

  return {
    setOpen,
    showsContent: () => !collapsed || slot.classList.contains("is-folding"),
    settle,
    destroy: () => {
      stopDragging();
      slot.removeEventListener("pointerdown", notePress, true);
      vv?.removeEventListener("scroll", fit);
      stopWatchingViewport();
      slot.removeEventListener("focusin", fitSoon);
      slot.removeEventListener("focusout", fitSoon);
    },
  };
}
