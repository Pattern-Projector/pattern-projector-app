import { state } from "@/state";
import { el, isFullscreen, isFullscreenSupported, exitFullscreen } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { t } from "@/lib/i18n";
import { getCalibrationContext } from "@/lib/calibration-context";
import * as Engine from "@/views/project/engine";
import type { ProjectContext } from "./types";

export const showAutoFullScreenModal = () => {
  if (!isFullscreenSupported()) return;
  if (localStorage.getItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL)) return;
  localStorage.setItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL, "true");

  const { close } = createModal({
    title: t("Core.autoFullScreenModalTitle") || "Calibrate in Full Screen",
    body: t("Core.autoFullScreenModalMessage") || "For the largest projection area, you should calibrate and project in full screen. Remember: you must calibrate in full screen if you want to project in full screen! Auto full screen is on by default and can be toggled in the top toolbar.",
    actions: [
      el("button", { class: "btn-ghost", onclick: () => {
        state.autoFullScreen = false;
        Engine.saveSettings();
        state.triggerNotify();
        if (isFullscreen()) {
          exitFullscreen();
        }
        close();
      } }, [t("Core.autoFullScreenModalTurnOff") || "Turn Off"]),
      el("button", { class: "btn-primary", onclick: () => close() }, [t("Core.autoFullScreenModalKeepOn") || "Keep On"])
    ]
  });
};

export const showOnePageModal = (ctx: ProjectContext, onContinue?: () => void) => {
  const { close } = createModal({
    title: "Only one page can be projected",
    body: "If you'd like to stitch together your pattern and export it as a single page, go to the import view.",
    actions: [
      el("button", { class: "btn-ghost", onclick: () => {
        close();
        state.view = "import";
      } }, ["Go to Import"]),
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
      } }, ["Continue"])
    ]
  });
};
