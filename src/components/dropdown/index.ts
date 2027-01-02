import { el } from "@/lib/dom";
import { focusPopup, isUsingKeys, popupKeys } from "@/lib/focus";
import { icon, type IconName } from "@/lib/icons";
import "@/components/dropdown/index.css";

interface DropdownOption {
  value: string;
  label: string | (() => HTMLElement);
  disabled?: boolean;
  title?: string;
}

/**
 * Shared Dropdown component used for view selection and tool configuration.
 */
export function renderDropdown(
  options: DropdownOption[],
  currentValue: string,
  onchange: (val: string) => void,
  triggerPrefix?: HTMLElement,
  menuStyle?: string,
  triggerIcon: IconName = "expand_more",
  /** Another class for the menu, which is put on the page's body. */
  menuClass = "",
) {
  const currentOption = options.find((o) => o.value === currentValue);
  const currentLabelNode = currentOption 
    ? (typeof currentOption.label === "function" ? currentOption.label() : currentOption.label)
    : currentValue;
    
  let dropdownNode: HTMLElement;

  const triggerNode = el(
    "div",
    {
      class: "dropdown-trigger",
      "aria-haspopup": "listbox",
      "aria-expanded": "false",
      role: "button",
      tabindex: "0",
      onkeydown: (e: KeyboardEvent) => {
        const isOpen = dropdownNode.classList.contains("open");
        const opens = ["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key);
        if (!opens && !(isOpen && (e.key === "Escape" || e.key === "Tab"))) return;
        if (e.key === "Tab") {
          close();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") close();
        else if (isOpen) focusPopup(menuNode);
        else triggerNode.click();
      },
    },
    [
      ...(triggerPrefix ? [triggerPrefix] : []),
      el("span", { class: "dropdown-label", style: "display: flex; align-items: center; gap: 0.5rem;" }, [currentLabelNode]),
      icon(triggerIcon),
    ]
  );

  const menuNode = el(
    "div",
    { class: `dropdown-menu ${menuClass}`.trim(), style: menuStyle || "", role: "listbox" },
    options.map((o) => {
      const isActive = o.value === currentValue;
      const labelNode = typeof o.label === "function" ? o.label() : o.label;
      return el(
        "div",
        {
          class: `dropdown-item ${isActive ? "active" : ""} ${o.disabled ? "disabled" : ""}`,
          style: "display: flex; align-items: center; gap: 0.5rem;",
          title: o.title || "",
          role: "option",
          "aria-selected": String(isActive),
          ...(o.disabled ? { "aria-disabled": "true" } : {}),
          // The arrow keys go to it.
          tabindex: "-1",
          onkeydown: (e: KeyboardEvent) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            e.stopPropagation();
            (e.currentTarget as HTMLElement).click();
          },
          onclick: (e: Event) => {
            e.stopPropagation();
            if (o.disabled) return;
            // Back on the trigger first: the change can draw it again.
            const hadFocus = menuNode.contains(document.activeElement);
            close();
            if (hadFocus) triggerNode.focus({ preventScroll: true });
            onchange(o.value);
          },
        },
        [labelNode],
      );
    })
  );

  popupKeys(menuNode, { close: () => close(), opener: () => triggerNode });

  const updatePosition = () => {
    if (!triggerNode.isConnected) {
      cleanup();
      return;
    }
    const rect = triggerNode.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    
    // If there is less than 250px below and more space above, render it upwards
    if (spaceBelow < 250 && spaceAbove > spaceBelow) {
      menuNode.style.top = 'auto';
      menuNode.style.bottom = `${window.innerHeight - rect.top + 4}px`;
      menuNode.style.maxHeight = `${spaceAbove - 16}px`;
    } else {
      menuNode.style.bottom = 'auto';
      menuNode.style.top = `${rect.bottom + 4}px`;
      menuNode.style.maxHeight = `${spaceBelow - 16}px`;
    }
    menuNode.style.overflowY = 'auto';
    
    // Ensure it doesn't clip off the right edge of the screen
    if (rect.left + 200 > window.innerWidth) { // 200 is min-width
       menuNode.style.left = 'auto';
       menuNode.style.right = `${window.innerWidth - rect.right}px`;
    } else {
       menuNode.style.right = 'auto';
       menuNode.style.left = `${rect.left}px`;
    }
  };

  const closeHandler = (e: Event) => {
    if (!triggerNode.contains(e.target as Node) && !menuNode.contains(e.target as Node)) {
      close();
    }
  };

  const scrollHandler = () => {
    updatePosition();
  };

  const cleanup = () => {
    menuNode.remove();
    document.removeEventListener("pointerdown", closeHandler);
    window.removeEventListener("resize", updatePosition);
    window.removeEventListener("scroll", scrollHandler, true);
  };

  const close = () => {
    dropdownNode.classList.remove("open");
    triggerNode.setAttribute("aria-expanded", "false");
    cleanup();
  };

  triggerNode.onclick = (e) => {
    e.stopPropagation();
    if (!dropdownNode.classList.contains("open")) {
      dropdownNode.classList.add("open");
      triggerNode.setAttribute("aria-expanded", "true");
      document.body.appendChild(menuNode);
      updatePosition();
      document.addEventListener("pointerdown", closeHandler);
      window.addEventListener("resize", updatePosition);
      window.addEventListener("scroll", scrollHandler, true);
      if (isUsingKeys()) focusPopup(menuNode);
    } else {
      close();
    }
  };

  dropdownNode = el("div", { class: "custom-dropdown" }, [triggerNode]);

  return dropdownNode;
}
