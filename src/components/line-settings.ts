import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { ProjectSettings } from "@/views/project/engine";

export interface LineSettingsActions {
  onUpdateTransform: () => void;
  onSaveSettings: () => void;
}

export function renderLineSettings(
  settings: ProjectSettings,
  actions: LineSettingsActions
) {
  if (!settings.showLineSettings || settings.isCalibrating) return el("div", { style: "display: none" });
  return el("div", { class: "line-settings-toolbar" }, [
    el("div", { class: "control-group" }, [
      el("label", {}, ["Stroke"]),
      renderStepper(settings.lineWeight, 1, 10, (val) => {
        settings.lineWeight = val;
        actions.onUpdateTransform();
        actions.onSaveSettings();
      })
    ])
  ]);
}
