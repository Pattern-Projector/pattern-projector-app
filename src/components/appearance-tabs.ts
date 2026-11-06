import { el } from "@/lib/dom";
import { withShortcut } from "@/lib/shortcuts";

export type AppearanceTab = "layers" | "styles" | "paths";

let lastTab: AppearanceTab = "layers";

/** The sub-tool most recently shown by the grouped show/hide button. */
export function getLastAppearanceTab(): AppearanceTab {
  return lastTab;
}

export function setLastAppearanceTab(tab: AppearanceTab) {
  lastTab = tab;
}

/** The tab to open: the last one used, unless it is Layers and the file has none. */
export function resolveAppearanceTab(hasLayers: boolean): AppearanceTab {
  return !hasLayers && lastTab === "layers" ? "styles" : lastTab;
}

export interface AppearanceTabsOptions {
  /** Omit the Layers segment when the file has no layers. Defaults to true. */
  hasLayers?: boolean;
}

/**
 * Segmented control for the show/hide tool: Layers | Styles | Paths.
 * Icons only, with their names when "Show button labels" is on (see views/import/toolbar.css);
 * the tooltip always has the name.
 */
export function renderAppearanceTabs(
  active: AppearanceTab,
  onSelect: (tab: AppearanceTab) => void,
  options: AppearanceTabsOptions = {}
): HTMLElement {
  const hasLayers = options.hasLayers !== false;
  const tabs: { id: AppearanceTab; icon: string; label: string }[] = [
    ...(hasLayers ? [{ id: "layers" as const, icon: "layers", label: "Layers" }] : []),
    { id: "styles", icon: "line_weight", label: "Styles" },
    { id: "paths", icon: "polyline", label: "Paths" },
  ];
  return el(
    "div",
    { class: "mode-toggle-pill appearance-tabs", role: "group", "aria-label": "Show or hide" },
    tabs.map((t) =>
      el(
        "button",
        {
          class: `layer-chip ${t.id === active ? "active" : ""}`,
          title: withShortcut(t.label, t.id),
          "aria-label": t.label,
          "aria-pressed": String(t.id === active),
          onclick: () => onSelect(t.id),
        },
        [
          el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, [t.icon]),
          el("span", { class: "appearance-tab-label" }, [t.label]),
        ]
      )
    )
  );
}
