import { renderSegmentedControl } from "@/components/segmented-control";
import { withShortcut } from "@/lib/shortcuts";
import { t } from "@/lib/i18n";
import type { IconName } from "@/lib/icons";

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

interface AppearanceTabsOptions {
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
  const tabs: { id: AppearanceTab; icon: IconName; label: string }[] = [
    ...(hasLayers ? [{ id: "layers" as const, icon: "layers" as const, label: t("Core.layers") }] : []),
    { id: "styles", icon: "format_align_justify", label: t("Core.styles") },
    { id: "paths", icon: "horizontal_rule", label: t("Core.paths") },
  ];
  return renderSegmentedControl<AppearanceTab>({
    options: tabs.map((tab) => ({ value: tab.id, icon: tab.icon, label: tab.label, title: withShortcut(tab.label, tab.id) })),
    value: active,
    onChange: onSelect,
    onReselect: onSelect,
    ariaLabel: t("Core.showOrHide"),
    className: "appearance-tabs",
  });
}
