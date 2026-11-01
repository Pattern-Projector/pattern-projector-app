import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { renderAppearanceTabs, getLastAppearanceTab, setLastAppearanceTab, type AppearanceTab } from "@/components/appearance-tabs";

export interface LineSettingsActions {
  onUpdateTransform: () => void;
  onSaveSettings: () => void;
  onSelectTab?: (tab: AppearanceTab) => void;
  getStyleList?: () => HTMLElement;
  getPathList?: () => HTMLElement;
}

export function renderLineSettings(
  settings: ProjectSettings,
  actions: LineSettingsActions
) {
  if (!settings.showLineSettings || settings.isCalibrating) return el("div", { style: "display: none" });
  // The Styles and Paths sub-tools share this toolbar.
  const tab: AppearanceTab = getLastAppearanceTab() === "paths" ? "paths" : "styles";
  setLastAppearanceTab(tab);
  const content: HTMLElement[] = tab === "paths"
    ? (actions.getPathList ? [actions.getPathList()] : [])
    : [
        el("div", { class: "control-group" }, [
          el("label", {}, ["Stroke"]),
          renderStepper(settings.lineWeight, 1, 10, (val) => {
            settings.lineWeight = val;
            actions.onUpdateTransform();
            actions.onSaveSettings();
          })
        ]),
        ...(actions.getStyleList ? [actions.getStyleList()] : []),
      ];
  const toolbar = el("div", { class: `line-settings-toolbar ${tab === "paths" ? "paths-toolbar" : ""}` }, [
    ...(actions.onSelectTab ? [renderAppearanceTabs(tab, actions.onSelectTab)] : []),
    ...content,
  ]);
  attachScrollPersistence(toolbar, "line-settings-toolbar", "x");
  return toolbar;
}
