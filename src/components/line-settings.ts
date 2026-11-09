import { el } from "@/lib/dom";
import { renderStepper } from "@/components/stepper";
import { ProjectSettings } from "@/views/project/engine";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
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
  getShowHideBar?: () => HTMLElement;
}

export function renderLineSettings(
  settings: ProjectSettings,
  actions: LineSettingsActions
) {
  if (!settings.showLineSettings || settings.isCalibrating) return el("div", { style: "display: none" });

  if (actions.getShowHideBar) {
    const toolbar = el("div", { class: "line-settings-toolbar show-hide-toolbar" }, [
      actions.getShowHideBar()
    ]);
    makeFloatingDraggable(toolbar, { id: "project-toolbar", orientation: "horizontal" });
    attachScrollPersistence(toolbar, "line-settings-toolbar", "x");
    return toolbar;
  }

  // The Styles and Paths sub-tools share this toolbar.
  const tab: AppearanceTab = getLastAppearanceTab() === "paths" ? "paths" : "styles";
  setLastAppearanceTab(tab);
  // Same toolbar as the import view's Styles / Paths modes. The Styles tab also has the
  // projector's line width, first so it's always on screen (the style list stretches to fill
  // the rest). It sets the width of every line in the pattern and erodes (thickens the dark
  // parts of) images to match; nothing else.
  const lineWidth = el("div", { class: "control-group line-weight-group" }, [
    el("label", {}, [t("Header.lineWeight") || "Line Width"]),
    renderStepper(settings.lineWeight, 1, 10, (val) => {
      settings.lineWeight = val;
      actions.onUpdateTransform();
      actions.onSaveSettings();
    }, 1, false, undefined, { prefix: "W" })
  ]);
  const list = tab === "paths" ? actions.getPathList?.() : actions.getStyleList?.();
  const content: HTMLElement[] = tab === "styles" ? [lineWidth, ...(list ? [list] : [])] : list ? [list] : [];
  const toolbar = el("div", { class: `line-settings-toolbar ${tab === "paths" ? "paths-toolbar" : ""}` }, [
    ...(actions.onSelectTab ? [renderAppearanceTabs(tab, actions.onSelectTab, { hasLayers: actions.hasLayers ? actions.hasLayers() : true })] : []),
    ...content,
  ]);
  makeFloatingDraggable(toolbar, { id: "project-toolbar", orientation: "horizontal" });
  attachScrollPersistence(toolbar, "line-settings-toolbar", "x");
  return toolbar;
}
