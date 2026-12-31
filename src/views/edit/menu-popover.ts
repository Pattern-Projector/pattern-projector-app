/** A menu of choices opened from a button: a piece's ⋮, Download, and a toolbar's More. */
import { el } from "@/lib/dom";
import { icon, type IconName } from "@/lib/icons";
import { focusPopup } from "@/lib/focus";
import type { anchoredPopover } from "@/components/anchored-popover";

export type MenuItem = {
  label: string;
  title?: string;
  className: string;
  danger?: boolean;
  run: () => void | Promise<void>;
} & (
  | { icon: IconName }
  // A setting that's on or off, or one of a set ("radio"): ticked when it's on.
  | { checked: boolean; radio?: boolean }
);

/** Opens a menu of `items` anchored to `btn` using the given popover controller. */
export function openMenuPopover(
  popover: ReturnType<typeof anchoredPopover>,
  btn: HTMLElement,
  menuLabel: string,
  menuClass: string,
  items: (MenuItem | "divider")[],
): void {
  if (popover.isOpen() && btn.getAttribute("aria-expanded") === "true") {
    popover.close();
    return;
  }
  popover.close();
  const rows = items.map((item) => {
    if (item === "divider") return el("div", { class: "dropdown-divider", role: "separator" });
    const choose = () => {
      popover.close();
      // What it does can draw the button again, or put the focus somewhere of its own.
      btn.focus({ preventScroll: true });
      void item.run();
    };
    const mark = icon("checked" in item ? "check" : item.icon);
    // Kept in place when unticked, so the labels line up.
    if ("checked" in item && !item.checked) mark.style.visibility = "hidden";
    return el("div", {
      class: `dropdown-item ${item.className} ${item.danger ? "danger" : ""}`.trim(),
      role: "checked" in item ? (item.radio ? "menuitemradio" : "menuitemcheckbox") : "menuitem",
      ...("checked" in item ? { "aria-checked": String(item.checked) } : {}),
      tabindex: "0",
      ...(item.title ? { title: item.title } : {}),
      onclick: (e: Event) => {
        e.stopPropagation();
        choose();
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          choose();
        }
      },
    }, [mark, item.label]);
  });
  const menu = el("div", { class: `dropdown-menu ${menuClass}`, role: "menu", "aria-label": menuLabel }, rows);
  btn.setAttribute("aria-expanded", "true");
  btn.classList.add("is-open");
  popover.show(menu, btn, () => {
    btn.setAttribute("aria-expanded", "false");
    btn.classList.remove("is-open");
  });
  focusPopup(menu);
}
