import { state } from "@/state";
import { el, isFullscreen, canUseFullscreen, exitFullscreen } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { t } from "@/lib/i18n";
import { getCalibrationContext } from "@/lib/calibration-context";
import * as Engine from "@/views/project/engine";
import type { ProjectContext } from "./types";

export const showAutoFullScreenModal = () => {
  if (!canUseFullscreen()) return;
  if (localStorage.getItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL)) return;
  localStorage.setItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL, "true");

  const { close } = createModal({
    title: t("Core.autoFullScreenModalTitle"),
    body: t("Core.autoFullScreenModalMessage"),
    actions: [
      el("button", { class: "btn-ghost", onclick: () => {
        state.autoFullScreen = false;
        Engine.saveSettings();
        state.triggerNotify();
        if (isFullscreen()) {
          exitFullscreen();
        }
        close();
      } }, [t("Core.autoFullScreenModalTurnOff")]),
      el("button", { class: "btn-primary", onclick: () => close() }, [t("Core.autoFullScreenModalKeepOn")])
    ]
  });
};

export const showOnePageModal = (ctx: ProjectContext, onContinue?: () => void) => {
  const { close } = createModal({
    title: t("Project.onePageTitle"),
    body: t("Project.onePageBody"),
    actions: [
      el("button", { class: "btn-ghost", onclick: () => {
        close();
        state.view = "import";
      } }, [t("Project.goToImport")]),
      el("button", { class: "btn-primary", onclick: () => {
        close();
        if (onContinue) {
          onContinue();
        } else {
          Engine.settings.isCalibrating = false;
          Engine.settings.savedCalibrationContext = getCalibrationContext(isFullscreen());
          Engine.saveSettings();
          ctx.refreshView();
        }
      } }, [t("Project.continue")])
    ]
  });
};
