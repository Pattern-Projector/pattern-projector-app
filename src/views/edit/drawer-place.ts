/**
 * Where the edit view's drawer floats: in the top right below the toolbar until it's dragged by
 * its header somewhere else, and shrunk above the on-screen keyboard while something in it is being typed.
 */
import { makeDraggable } from "@/lib/dom";

/** Where it was dragged to, from the top right of the view. Kept while the app is open. */
let place: { right: number; top: number } | null = null;

function isPhoneSheetMode(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth < 720 && !(window.innerHeight < 500 && window.innerWidth > window.innerHeight);
}

/** How far down the phone sheet has been slid. Kept while the app is open. */
let sheetOffset = 0;
/** How much of the sheet stays on screen when it's slid down: its grip, so it can be grabbed back. */
const SHEET_KEEP_PX = 44;

/** Makes the drawer's slot draggable by its grip: snapped to the nearest edge, or (on phones) slid down, stopping at its grip. */
export function placeEditDrawer(slot: HTMLElement): () => void {
  const apply = () => {
    if (place && !isPhoneSheetMode()) {
      slot.style.setProperty("--drawer-right", `${place.right}px`);
      slot.style.setProperty("--drawer-top", `${place.top}px`);
    } else {
      slot.style.removeProperty("--drawer-right");
      slot.style.removeProperty("--drawer-top");
    }
    if (isPhoneSheetMode() && sheetOffset > 0) slot.style.transform = `translateY(${Math.round(sheetOffset)}px)`;
    else slot.style.removeProperty("transform");
  };
  apply();

  let sheetStartY = 0;
  let sheetNext = sheetOffset;
  let sheetDragging = false;
  /** Down as far as the grip, and no further up than where it sits. */
  const clampSheet = (offset: number) => Math.max(0, Math.min(Math.max(0, slot.offsetHeight - SHEET_KEEP_PX), offset));
  const onSheetDown = (e: PointerEvent) => {
    if (!isPhoneSheetMode() || !(e.target as HTMLElement | null)?.closest(".edit-drawer-grip")) return;
    sheetDragging = true;
    sheetStartY = e.clientY;
    sheetNext = sheetOffset;
    slot.classList.add("is-dragging");
    try {
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const onSheetMove = (e: PointerEvent) => {
    if (!sheetDragging) return;
    sheetNext = clampSheet(sheetOffset + e.clientY - sheetStartY);
    slot.style.transform = `translateY(${Math.round(sheetNext)}px)`;
  };
  const onSheetUp = () => {
    if (!sheetDragging) return;
    sheetDragging = false;
    slot.classList.remove("is-dragging");
    sheetOffset = sheetNext;
    apply();
  };
  slot.addEventListener("pointerdown", onSheetDown);
  slot.addEventListener("pointermove", onSheetMove);
  slot.addEventListener("pointerup", onSheetUp);
  slot.addEventListener("pointercancel", onSheetUp);

  const stopDragging = makeDraggable(slot, slot, {
    threshold: 4,
    // Only the grip drags (A1); on phone sheet mode, the sheet swipe handler above handles it.
    ignore: (target) => isPhoneSheetMode() || !target.closest(".edit-drawer-grip"),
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
      let topOffset = Math.max(margin, Math.min(vh - margin - r.height, r.top - vTop));
      if (min === dLeft) rightOffset = Math.max(margin, vw - margin - r.width);
      else if (min === dRight) rightOffset = margin;
      else if (min === dTop) topOffset = margin;
      else topOffset = Math.max(margin, vh - margin - r.height);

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
      if (r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight - inset) {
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
    slot.removeEventListener("pointerdown", onSheetDown);
    slot.removeEventListener("pointermove", onSheetMove);
    slot.removeEventListener("pointerup", onSheetUp);
    slot.removeEventListener("pointercancel", onSheetUp);
    vv?.removeEventListener("resize", fit);
    vv?.removeEventListener("scroll", fit);
    window.removeEventListener("resize", fit);
    slot.removeEventListener("focusin", fitSoon);
    slot.removeEventListener("focusout", fitSoon);
  };
}
