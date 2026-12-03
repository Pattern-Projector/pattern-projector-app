import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { renderButton } from "@/components/button";
import { icon } from "@/lib/icons";
import "@/components/shared-list.css";

interface SharedListItem {
  id: string | number;
  visible?: boolean;
  bookmarked?: boolean;
}

interface SharedListCallbacks<T extends SharedListItem> {
  getItems: () => T[];
  onItemChange: () => void;
  onHighlightItem?: (id: string | null) => void;
  onToggleAll?: (targetVisible: boolean) => void;
  renderItem: (item: T, list: HTMLElement, updateList: () => void) => void;
  /** Show all / Hide all at the start of the list. Off where it's already beside the list's heading. */
  showToggleAll?: boolean;
}

export function createSharedList<T extends SharedListItem>(
  callbacks: SharedListCallbacks<T>
) {
  const container = el("div", { class: "shared-tab-container" });
  const list = el("div", { class: "layer-list toolbar-menu-content shared-list-scrollable" });

  function render() {
    const savedScrollLeft = list.scrollLeft;
    container.className = "shared-tab-container";
    list.className = "layer-list toolbar-menu-content shared-list-scrollable";
    container.innerHTML = "";
    list.innerHTML = "";
    const items = callbacks.getItems();
    
    if (items.length === 0) {
      container.appendChild(el("div", { 
        style: "padding: 0.5rem; color: var(--text-muted); font-style: italic; font-size: 0.85rem;" 
      }, [t("LayerMenu.noLayers")])); // fallback message
      return;
    }

    const anyVisible = items.some((item) => item.visible !== false);
    
    const toggleAllBtn = renderButton({
      variant: "ghost",
      iconOnly: true,
      icon: anyVisible ? "visibility_off" : "visibility",
      title: anyVisible ? t("Common.hideAll") : t("Common.showAll"),
      onclick: () => {
        if (callbacks.onHighlightItem) callbacks.onHighlightItem(null);

        const target = !anyVisible;
        if (callbacks.onToggleAll) {
          callbacks.onToggleAll(target);
        } else {
          items.forEach((item) => (item.visible = target));
        }
        render(); callbacks.onItemChange();
      },
    });

    const stickyControls = el("div", { class: "shared-sticky-controls" }, [
      toggleAllBtn
    ]);

    if (callbacks.showToggleAll !== false) container.appendChild(stickyControls);
    container.appendChild(list);
    
    items.forEach((item) => {
      callbacks.renderItem(item, list, render);
    });

    list.scrollLeft = savedScrollLeft;
    if (typeof requestAnimationFrame !== "undefined") {
      requestAnimationFrame(() => {
        list.scrollLeft = savedScrollLeft;
      });
    }
  }

  attachScrollPersistence(list, "shared-list", "x");
  // Initial render
  render();

  return {
    container,
    list,
    update: render
  };
}
