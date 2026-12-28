/**
 * The grip at the left of each row in the Pieces list, dragged up or down to put the pieces in
 * another order. With the keyboard, the up and down arrows move the row while its grip is focused.
 */
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { icon } from "@/lib/icons";
import * as Engine from "@/views/edit/engine";

interface ReorderActions {
  refresh: () => void;
}

/** How near the list's top or bottom edge, in pixels, a drag scrolls it, and how far each time it's drawn. */
const SCROLL_EDGE = 36;
const SCROLL_STEP = 8;

const layerOf = (entry: Element | null) => {
  const name = entry?.getAttribute("data-list-piece");
  return name == null ? null : (Engine.getLayoutPieces().find((l) => l.name === name) ?? null);
};

/** Lists a piece before another (or last), as a step that can be undone. */
function place(piece: paper.Layer, next: paper.Layer | null, actions: ReorderActions) {
  Engine.pushHistory(t("Edit.historyReorderPieces"));
  if (Engine.listPieceBefore(piece, next)) {
    Engine.saveSettings();
    Engine.commitHistory();
  }
  actions.refresh();
}

/** What scrolls the list: the nearest thing around it that's taller inside than out. */
function scrollerOf(list: HTMLElement): HTMLElement | null {
  for (let at: HTMLElement | null = list; at; at = at.parentElement) {
    if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return null;
}

/** Drags a row (`entry`, with whatever's open under it) among the others in its list. */
function startDrag(e: PointerEvent, entry: HTMLElement, piece: paper.Layer, actions: ReorderActions) {
  const list = entry.parentElement;
  if (!list) return;
  const scroller = scrollerOf(list);
  const wasNext = entry.nextElementSibling;
  // Where on the row it was taken hold of.
  const hold = e.clientY - entry.getBoundingClientRect().top;
  let pointerY = e.clientY;
  let shift = 0;
  let frame = 0;

  /** Keeps the row under the pointer. The rows it passes change places with it. */
  const follow = () => {
    const place = () => entry.getBoundingClientRect().top - shift;
    const top = pointerY - hold;
    const height = entry.offsetHeight;
    // The neighbours are what's moved in the page: the row stays put in it, so it keeps the pointer.
    for (let before = entry.previousElementSibling as HTMLElement | null; before; before = entry.previousElementSibling as HTMLElement | null) {
      const r = before.getBoundingClientRect();
      if (top >= r.top + r.height / 2) break;
      entry.after(before);
    }
    for (let after = entry.nextElementSibling as HTMLElement | null; after; after = entry.nextElementSibling as HTMLElement | null) {
      const r = after.getBoundingClientRect();
      if (top + height <= r.top + r.height / 2) break;
      entry.before(after);
    }
    const next = top - place();
    shift = next;
    entry.style.transform = `translateY(${shift}px)`;
  };

  const scroll = () => {
    frame = requestAnimationFrame(scroll);
    if (!scroller) return;
    const r = scroller.getBoundingClientRect();
    const by = pointerY < r.top + SCROLL_EDGE ? -SCROLL_STEP : pointerY > r.bottom - SCROLL_EDGE ? SCROLL_STEP : 0;
    const was = scroller.scrollTop;
    if (by) scroller.scrollTop += by;
    if (scroller.scrollTop !== was) follow();
  };

  const onMove = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return;
    pointerY = m.clientY;
    follow();
  };
  const stop = (keep: boolean) => {
    cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKey, true);
    entry.classList.remove("is-reordering");
    entry.style.transform = "";
    // The list was drawn again meanwhile, or the row's back where it was: nothing to change.
    if (!list.isConnected) return;
    if (keep && entry.nextElementSibling !== wasNext) place(piece, layerOf(entry.nextElementSibling), actions);
    else if (!keep) list.insertBefore(entry, wasNext);
  };
  const onUp = (u: PointerEvent) => {
    if (u.pointerId === e.pointerId) stop(true);
  };
  const onCancel = (c: PointerEvent) => {
    if (c.pointerId === e.pointerId) stop(false);
  };
  const onKey = (k: KeyboardEvent) => {
    if (k.key !== "Escape") return;
    k.preventDefault();
    k.stopPropagation();
    stop(false);
  };

  entry.classList.add("is-reordering");
  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKey, true);
  frame = requestAnimationFrame(scroll);
}

/** A row's grip. `name` is the piece's name as it's shown. */
export function reorderGrip(piece: paper.Layer, name: string, actions: ReorderActions): HTMLElement {
  const label = t("Edit.reorderPiece").replace("{name}", name);
  const grip = el("button", {
    type: "button",
    class: "edit-piece-grip",
    title: t("Edit.reorderPieceTitle"),
    "aria-label": label,
    onclick: (e: Event) => e.stopPropagation(),
    ondblclick: (e: Event) => e.stopPropagation(),
    onpointerdown: (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      // No text is selected, and nothing's pressed, by the drag.
      e.preventDefault();
      const entry = grip.closest<HTMLElement>("[data-list-piece]");
      if (entry) startDrag(e, entry, piece, actions);
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") {
        // Enter and Space are the row's otherwise.
        if (e.key === "Enter" || e.key === " ") e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const entry = grip.closest("[data-list-piece]");
      const list = entry?.parentElement;
      const next = e.key === "ArrowUp" ? entry?.previousElementSibling : entry?.nextElementSibling;
      if (!entry || !list || !next) return;
      const panel = list.closest(".edit-drawer")?.parentElement ?? null;
      place(piece, layerOf(e.key === "ArrowUp" ? next : next.nextElementSibling), actions);
      // The list's drawn again: the same grip keeps the focus.
      const again = [...(panel ?? document).querySelectorAll<HTMLElement>("[data-list-piece]")].find((r) => layerOf(r) === piece);
      again?.querySelector<HTMLElement>(".edit-piece-grip")?.focus();
    },
  }, [icon("drag_handle")]);
  return grip;
}
