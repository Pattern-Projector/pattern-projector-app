import { el } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { renderButton } from "@/components/button";
import {
  SHORTCUTS,
  formatShortcutKeys,
  shortcutLabel,
  normalizeKey,
  type ShortcutGroup,
  type ShortcutScope,
  type ShortcutDef,
} from "@/lib/shortcuts";
import "./index.css";
import { t } from "@/lib/i18n";

const GROUP_ORDER: ShortcutGroup[] = ["calibration", "tools", "showHide", "pattern", "guideline", "view", "general"];

let openSheet: { close: () => void } | null = null;


/** The ? sheet: every shortcut that works in this view, grouped, with the keys as chips. */
function showShortcutSheet(scope: ShortcutScope) {
  if (openSheet) {
    openSheet.close();
    return;
  }

  const defs = (SHORTCUTS as readonly ShortcutDef[]).filter((s) => s.scopes.includes(scope));
  const groups = GROUP_ORDER
    .map((group) => ({ group, items: defs.filter((s) => s.group === group) }))
    .filter((g) => g.items.length > 0);

  const body = el("div", { class: "shortcut-sheet" }, groups.map(({ group, items }) =>
    el("section", { class: "shortcut-group" }, [
      el("h3", {}, [t(`Shortcuts.group.${group}`)]),
      el("dl", {}, items.flatMap((s) => [
        el("dt", {}, [
          shortcutLabel(s.id),
          ...(s.context ? [el("span", { class: "shortcut-context" }, [t(`Shortcuts.context.${s.context}`)])] : []),
        ]),
        el("dd", {}, formatShortcutKeys(s.id as any).flatMap((keys, i) => [
          ...(i > 0 ? [el("span", { class: "shortcut-or" }, [t("Common.or")])] : []),
          el("kbd", {}, [keys]),
        ])),
      ])),
    ])
  ));

  const closeBtn = renderButton({
    variant: "primary",
    text: t("Common.done"),
    onclick: () => modal.close(),
  });

  // While the sheet is open, keys belong to it: Esc or ? closes it, the rest do nothing.
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Tab") return;
    e.stopPropagation();
    if (e.key === "Escape" || isHelpKey(e)) {
      e.preventDefault();
      modal.close();
    }
  };
  window.addEventListener("keydown", onKey, true);

  // Hand focus back on close: the project view only hears keys while its workspace has focus.
  const returnFocus = document.activeElement as HTMLElement | null;

  const modal = createModal({
    title: shortcutLabel("help"),
    body,
    actions: [closeBtn],
    onClose: () => {
      window.removeEventListener("keydown", onKey, true);
      openSheet = null;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    },
  });
  // Wider than a dialog, so the groups can sit side by side.
  body.closest(".modal-content")?.classList.add("shortcut-sheet-modal");
  openSheet = modal;
  closeBtn.focus();
}

/** Typing in a text box, where ? is just a character. */
function isTextField(target: EventTarget | null) {
  if (target instanceof HTMLTextAreaElement || (target as HTMLElement | null)?.isContentEditable) return true;
  if (!(target instanceof HTMLInputElement)) return false;
  return !["button", "checkbox", "radio", "range", "color", "file", "submit", "reset"].includes(target.type);
}

/** ? or / (the same key, with or without Shift). */
function isHelpKey(e: KeyboardEvent) {
  const key = normalizeKey(e);
  return key === "?" || key === "/";
}

/**
 * ? or / opens the sheet from anywhere in the app (unless you're typing in a box), for the view
 * that's showing. Listens before the views do, so a view can't swallow it.
 */
export function installShortcutSheetKey(getScope: () => ShortcutScope) {
  const onKey = (e: KeyboardEvent) => {
    if (openSheet || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!isHelpKey(e) || isTextField(e.target)) return;
    // Another dialog is open: leave it alone.
    if (document.querySelector(".modal-overlay")) return;
    e.preventDefault();
    e.stopPropagation();
    showShortcutSheet(getScope());
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
