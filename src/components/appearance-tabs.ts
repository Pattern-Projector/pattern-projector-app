import { renderSegmentedControl } from "@/components/segmented-control";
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
 * Segmented control for the show/hide tool: Layers | Styles | Paths. Icons, with their names
 * when "Show button labels" is on; the tooltip always has the name.
 */
export function renderAppearanceTabs(
  active: AppearanceTab,
  onSelect: (tab: AppearanceTab) => void,
  options: AppearanceTabsOptions = {}
): HTMLElement {
  const hasLayers = options.hasLayers !== false;
  const tabs: { id: AppearanceTab; icon: string; label: string }[] = [
    ...(hasLayers ? [{ id: "layers" as const, icon: "layers", label: "Layers" }] : []),
    { id: "styles", icon: "format_align_justify", label: "Styles" },
    { id: "paths", icon: "horizontal_rule", label: "Paths" },
  ];
  return renderSegmentedControl<AppearanceTab>({
    options: tabs.map((t) => ({ value: t.id, icon: t.icon, label: t.label, title: withShortcut(t.label, t.id) })),
    value: active,
    onChange: onSelect,
    onReselect: onSelect,
    ariaLabel: "Show or hide",
    className: "appearance-tabs",
  });
}
