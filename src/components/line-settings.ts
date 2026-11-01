import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { renderAppearanceTabs, setLastAppearanceTab, type AppearanceTab } from "@/components/appearance-tabs";

export interface LineSettingsActions {
  onUpdateTransform: () => void;
  onSaveSettings: () => void;
  onSelectTab?: (tab: AppearanceTab) => void;
}

export function renderLineSettings(
  settings: ProjectSettings,
  actions: LineSettingsActions
) {
  if (!settings.showLineSettings || settings.isCalibrating) return el("div", { style: "display: none" });
  setLastAppearanceTab("styles");
  const toolbar = el("div", { class: "line-settings-toolbar" }, [
    ...(actions.onSelectTab ? [renderAppearanceTabs("styles", actions.onSelectTab)] : []),
    el("div", { class: "control-group" }, [
      el("label", {}, ["Stroke"]),
      renderStepper(settings.lineWeight, 1, 10, (val) => {
        settings.lineWeight = val;
        actions.onUpdateTransform();
        actions.onSaveSettings();
      })
    ])
  ]);
  attachScrollPersistence(toolbar, "line-settings-toolbar", "x");
  return toolbar;
}
