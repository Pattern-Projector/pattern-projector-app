import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { attachScrollPersistence } from "@/lib/scroll-persistence";

export interface SharedListItem {
  id: string | number;
  visible?: boolean;
  bookmarked?: boolean;
}

export interface SharedListCallbacks<T extends SharedListItem> {
  getItems: () => T[];
  onItemChange: () => void;
  onHighlightItem?: (id: string | null) => void;
  onToggleAll?: (targetVisible: boolean) => void;
  renderItem: (item: T, list: HTMLElement, updateList: () => void) => void;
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
    
    const toggleAllBtn = el("button", { 
      class: "btn-ghost icon-only",
      title: anyVisible ? t("LayerMenu.hideAll") : t("LayerMenu.showAll"),
      onclick: () => { 
        if (callbacks.onHighlightItem) callbacks.onHighlightItem(null);

        const target = !anyVisible;
        if (callbacks.onToggleAll) {
          callbacks.onToggleAll(target);
        } else {
          items.forEach((item) => (item.visible = target));
        }
        render(); callbacks.onItemChange();
      } 
    }, [el("span", { class: "material-symbols-rounded" }, [anyVisible ? "visibility_off" : "visibility"])]);

    const stickyControls = el("div", { class: "shared-sticky-controls" }, [
      toggleAllBtn
    ]);

    container.appendChild(stickyControls);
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
