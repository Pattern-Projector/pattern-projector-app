import { el } from "@/lib/dom";
import { createLayerList, Layer } from "@/components/layer-list";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { renderAppearanceTabs, setLastAppearanceTab, type AppearanceTab } from "@/components/appearance-tabs";

export interface LayersToolbarActions {
  getLayers: () => Layer[];
  onLayerChange: () => void;
  onToggleAll?: (targetVisible: boolean) => void;
  onSelectTab?: (tab: AppearanceTab) => void;
  hasLayers?: () => boolean;
}

export function renderLayersToolbar(
  settings: ProjectSettings,
  actions: LayersToolbarActions
): HTMLElement {
  if (!settings.showLayers || settings.isCalibrating) {
    return el("div", { style: "display: none" });
  }

  setLastAppearanceTab("layers");
  const layerListComponent = createLayerList(
    actions.getLayers,
    actions.onLayerChange,
    actions.onToggleAll
  );

  const toolbar = el(
    "div",
    { class: "line-settings-toolbar layers-toolbar" },
    [
      ...(actions.onSelectTab ? [renderAppearanceTabs("layers", actions.onSelectTab, { hasLayers: actions.hasLayers ? actions.hasLayers() : true })] : []),
      layerListComponent.container,
    ]
  );

  makeFloatingDraggable(toolbar, { id: "project-toolbar", orientation: "horizontal" });
  attachScrollPersistence(toolbar, "layers-toolbar", "x");
  return toolbar;
}
