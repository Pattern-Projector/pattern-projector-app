import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createLayerList, type Layer } from "@/components/layer-list";
import { createStyleList, type LineStyle, type StyleListCallbacks } from "@/components/style-list";

export interface LayerStyleMenuProps {
  getLayers: () => Layer[];
  onLayerChange: () => void;
  getStyles: () => LineStyle[];
  styleCallbacks: StyleListCallbacks;
}

export function renderLayerStyleMenu(props: LayerStyleMenuProps): HTMLElement {
  let isOpen = false;
  let activeTab: "layers" | "styles" = "layers";

  const triggerBtn = el(
    "button",
    {
      class: "btn-ghost icon-only layer-style-trigger",
      title: t("Core.layersAndStyles") || "Layers & Line Styles",
      onclick: (e: MouseEvent) => {
        e.stopPropagation();
        toggleMenu();
      },
    },
    [el("span", { class: "material-symbols-rounded" }, ["layers"])],
  );

  const panel = el("div", {
    class: "layer-style-dropdown-panel",
    style: "display: none; position: absolute; top: calc(100% + 4px); right: 0; min-width: 280px; max-width: 360px; max-height: 480px; overflow-y: auto; background: var(--bg-panel); border: 1px solid var(--border-color); border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,0.35); z-index: 1000; padding: 0.5rem;",
    onclick: (e: MouseEvent) => e.stopPropagation(),
  });

  const layerListComponent = createLayerList(props.getLayers, props.onLayerChange);
  const styleListComponent = createStyleList(props.getStyles, props.styleCallbacks);

  function renderPanelContent() {
    panel.innerHTML = "";

    const tabsHeader = el("div", {
      style: "display: flex; gap: 0.25rem; border-bottom: 1px solid var(--border-color); padding-bottom: 0.5rem; margin-bottom: 0.5rem;",
    }, [
      el("button", {
        class: `btn-ghost ${activeTab === "layers" ? "btn-primary" : ""}`,
        style: "flex: 1; font-size: 0.85rem; padding: 0.35rem 0.5rem;",
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          activeTab = "layers";
          renderPanelContent();
        }
      }, [t("Core.layers") || "Layers"]),
      el("button", {
        class: `btn-ghost ${activeTab === "styles" ? "btn-primary" : ""}`,
        style: "flex: 1; font-size: 0.85rem; padding: 0.35rem 0.5rem;",
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          activeTab = "styles";
          renderPanelContent();
        }
      }, [t("Core.lineStyles") || "Line Styles"]),
    ]);

    panel.appendChild(tabsHeader);

    if (activeTab === "layers") {
      layerListComponent.update();
      panel.appendChild(layerListComponent.container);
    } else {
      styleListComponent.update();
      panel.appendChild(styleListComponent.container);
    }
  }

  function onOutsideClick(e: MouseEvent) {
    if (isOpen && !wrapper.contains(e.target as Node)) {
      closeMenu();
    }
  }

  function toggleMenu() {
    if (isOpen) {
      closeMenu();
    } else {
      openMenu();
    }
  }

  function openMenu() {
    isOpen = true;
    renderPanelContent();
    panel.style.display = "block";
    document.addEventListener("click", onOutsideClick);
  }

  function closeMenu() {
    isOpen = false;
    panel.style.display = "none";
    document.removeEventListener("click", onOutsideClick);
  }

  const wrapper = el("div", {
    class: "layer-style-menu-wrapper",
    style: "position: relative; display: inline-flex;",
  }, [triggerBtn, panel]);

  return wrapper;
}
