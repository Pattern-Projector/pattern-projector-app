import { el } from "@/lib/dom";

export type AppearanceTab = "layers" | "styles" | "paths";

let lastTab: AppearanceTab = "layers";

/** The sub-tool most recently shown by the grouped appearance button. */
export function getLastAppearanceTab(): AppearanceTab {
  return lastTab;
}

export function setLastAppearanceTab(tab: AppearanceTab) {
  lastTab = tab;
}

/** Segmented control for switching between the appearance sub-tools. */
export function renderAppearanceTabs(
  active: AppearanceTab,
  onSelect: (tab: AppearanceTab) => void
): HTMLElement {
  const tabs: { id: AppearanceTab; icon: string; label: string }[] = [
    { id: "layers", icon: "layers", label: "Layers" },
    { id: "styles", icon: "line_weight", label: "Styles" },
    { id: "paths", icon: "polyline", label: "Paths" },
  ];
  return el(
    "div",
    { class: "mode-toggle-pill appearance-tabs" },
    tabs.map((t) =>
      el(
        "button",
        {
          class: `layer-chip ${t.id === active ? "active" : ""}`,
          title: t.label,
          onclick: () => onSelect(t.id),
        },
        [el("span", { class: "material-symbols-rounded", style: "font-size: 16px;" }, [t.icon]), t.label]
      )
    )
  );
}
