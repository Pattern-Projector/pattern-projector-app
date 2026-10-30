import { el } from "@/lib/dom";
import { createLayerList, Layer } from "@/components/layer-list";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";

export interface LayersToolbarActions {
  getLayers: () => Layer[];
  onLayerChange: () => void;
  onToggleAll?: (targetVisible: boolean) => void;
}

export function renderLayersToolbar(
  settings: ProjectSettings,
  actions: LayersToolbarActions
): HTMLElement {
  if (!settings.showLayers || settings.isCalibrating) {
    return el("div", { style: "display: none" });
  }

  const layerListComponent = createLayerList(
    actions.getLayers,
    actions.onLayerChange,
    actions.onToggleAll
  );

  const toolbar = el(
    "div",
    { class: "line-settings-toolbar layers-toolbar" },
    [layerListComponent.container]
  );

  attachScrollPersistence(toolbar, "layers-toolbar", "x");
  return toolbar;
}
