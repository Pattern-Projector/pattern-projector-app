import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { t } from "@/lib/i18n";
import { renderAppearanceTabs, getLastAppearanceTab, setLastAppearanceTab, type AppearanceTab } from "@/components/appearance-tabs";

export interface LineSettingsActions {
  onUpdateTransform: () => void;
  onSaveSettings: () => void;
  onSelectTab?: (tab: AppearanceTab) => void;
  getStyleList?: () => HTMLElement;
  getPathList?: () => HTMLElement;
  /** False hides the Layers segment (the file has no layers). */
  hasLayers?: () => boolean;
}

export function renderLineSettings(
  settings: ProjectSettings,
  actions: LineSettingsActions
) {
  if (!settings.showLineSettings || settings.isCalibrating) return el("div", { style: "display: none" });
  // The Styles and Paths sub-tools share this toolbar.
  const tab: AppearanceTab = getLastAppearanceTab() === "paths" ? "paths" : "styles";
  setLastAppearanceTab(tab);
  // Same toolbar as the import view's Styles / Paths modes, plus the projector's line weight
  // at the end (a display setting, not an action on the selection).
  const lineWeight = el("div", { class: "control-group line-weight-group" }, [
    el("label", {}, [t("Header.lineWeight")]),
    renderStepper(settings.lineWeight, 1, 10, (val) => {
      settings.lineWeight = val;
      actions.onUpdateTransform();
      actions.onSaveSettings();
    })
  ]);
  const list = tab === "paths" ? actions.getPathList?.() : actions.getStyleList?.();
  const content: HTMLElement[] = [...(list ? [list] : []), lineWeight];
  const toolbar = el("div", { class: `line-settings-toolbar ${tab === "paths" ? "paths-toolbar" : ""}` }, [
    ...(actions.onSelectTab ? [renderAppearanceTabs(tab, actions.onSelectTab, { hasLayers: actions.hasLayers ? actions.hasLayers() : true })] : []),
    ...content,
  ]);
  attachScrollPersistence(toolbar, "line-settings-toolbar", "x");
  return toolbar;
}
