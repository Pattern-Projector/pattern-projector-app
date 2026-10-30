import { state, ViewMode } from "@/state";
import { t, getLanguage } from "@/lib/i18n";
import { renderDropdown, DropdownOption } from "@/components/dropdown";
import * as Engine from "@/views/project/engine";
import { isViewSupported, getSupportedFileTypesList } from "@/lib/file-utils";

function getTooltipForView(view: ViewMode | "calibrate", fileName?: string, mimeType?: string): string {
  if (isViewSupported(view, fileName, mimeType)) return "";
  let types = getSupportedFileTypesList(view);
  types = types.map((type) => (type === "Image" ? t("Core.imageType") : type));
  
  const listFormatter = new Intl.ListFormat(getLanguage(), { type: "disjunction" });
  const formattedTypes = listFormatter.format(types);
  return t("Core.noFileTooltip").replace("{fileTypes}", formattedTypes);
}

export function renderViewSelector(triggerPrefix?: HTMLElement) {
  const fileName = state.currentFileName;

  const mimeType = state.fileData?.type;

  const views: DropdownOption[] = [
    { value: "load", label: t("Core.viewLoad"), disabled: false },
  ];

  views.push({
    value: "project",
    label: t("Header.project"),
    disabled: !isViewSupported("project", fileName, mimeType),
    title: getTooltipForView("project", fileName, mimeType),
  });

  if (state.view === "project") {
    views.push({
      value: "calibrate",
      label: t("Core.viewCalibrate"),
      disabled: !isViewSupported("calibrate", fileName, mimeType),
      title: getTooltipForView("calibrate", fileName, mimeType),
    });
  }

  // Ensure the current view is in the list, if it's special (like info)
  if (!views.find((v) => v.value === state.view)) {
    views.unshift({
      value: state.view,
      label: state.view.charAt(0).toUpperCase() + state.view.slice(1),
      disabled: false,
    });
  }

  const currentVal = state.view === "project"
    ? (Engine.settings.isCalibrating ? "calibrate" : "project")
    : state.view;

  const dropdownNode = renderDropdown(views, currentVal, (val) => {
    if (val === "calibrate" || val === "project") {
      if (state.view === "project") {
        Engine.settings.isCalibrating = val === "calibrate";
        if (val === "calibrate") {
          Engine.settings.isZoomedOut = false;
        }
        state.triggerNotify();
      } else {
        Engine.settings.isCalibrating = true;
        state.view = "project";
      }
    } else if (state.view === val) {
      state.triggerNotify();
    } else {
      state.view = val as any;
    }
  }, triggerPrefix);

  dropdownNode.classList.add("view-selector-dropdown");
  return dropdownNode;
}
