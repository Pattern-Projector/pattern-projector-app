import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createLayerList, Layer } from "@/components/layer-list";
import { renderSegmentedControl } from "@/components/segmented-control";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";

type ShowList = "layers" | "pieces";

/** One list of chips: the pattern's layers, or its pieces. */
interface ShowListActions {
  getItems: () => Layer[];
  onChange: () => void;
  onToggleAll: (targetVisible: boolean) => void;
}

interface LayersToolbarActions {
  layers: ShowListActions;
  pieces: ShowListActions;
  /** Draws the toolbar again, after switching lists. */
  refresh: () => void;
}

// The list last shown, when the pattern has both.
let shown: ShowList = "layers";

/** The project view's Show toolbar: layers or pieces to show or hide (a choice when there are both). */
export function renderLayersToolbar(
  settings: ProjectSettings,
  actions: LayersToolbarActions
): HTMLElement {
  if (!settings.showLayers || settings.isCalibrating) {
    return el("div", { style: "display: none" });
  }

  const hasLayers = actions.layers.getItems().length > 0;
  const hasPieces = actions.pieces.getItems().length > 0;
  const current: ShowList = hasLayers && hasPieces ? shown : hasPieces ? "pieces" : "layers";
  const list = actions[current];
  const listComponent = createLayerList(list.getItems, list.onChange, list.onToggleAll);

  const toolbar = el("div", { class: "line-settings-toolbar layers-toolbar" }, [
    ...(hasLayers && hasPieces
      ? [el("div", { class: "appearance-tabs-slot" }, [
          renderSegmentedControl<ShowList>({
            options: [
              { value: "layers", label: t("Core.layers") },
              { value: "pieces", label: t("Edit.pieces") },
            ],
            value: current,
            onChange: (next) => {
              shown = next;
              actions.refresh();
            },
            ariaLabel: t("Common.show"),
            labels: "always",
          }),
        ])]
      : []),
    listComponent.container,
  ]);

  makeFloatingDraggable(toolbar, { id: "project-toolbar", orientation: "horizontal" });
  attachScrollPersistence(toolbar, "layers-toolbar", "x");
  return toolbar;
}
