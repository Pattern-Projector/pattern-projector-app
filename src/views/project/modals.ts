import { state } from "@/state";
import { isFullscreen, canUseFullscreen, exitFullscreen } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { renderButton } from "@/components/button";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/project/engine";
import type { CalibrationMismatch } from "./warnings";

export const showAutoFullScreenModal = () => {
  if (!canUseFullscreen()) return;
  if (localStorage.getItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL)) return;
  localStorage.setItem(STORAGE_KEYS.HAS_SEEN_AUTO_FULLSCREEN_MODAL, "true");

  const { close } = createModal({
    title: t("Header.autoFullScreen"),
    body: t("Core.autoFullScreenModalMessage"),
    actions: [
      renderButton({
        variant: "ghost",
        text: t("Core.autoFullScreenModalTurnOff"),
        onclick: () => {
          state.autoFullScreen = false;
          Engine.saveSettings();
          state.notifyChrome();
          if (isFullscreen()) {
            exitFullscreen();
          }
          close();
        },
      }),
      renderButton({
        variant: "primary",
        text: t("Core.autoFullScreenModalKeepOn"),
        onclick: () => close(),
      }),
    ],
  });
};

/** What changed since the corners were saved, said in a sentence for the check before projecting. */
function mismatchSentence(mismatch: CalibrationMismatch): string {
  switch (mismatch.kind) {
    case "enterFullScreen": return t("Project.checkCalibrationFullScreen");
    case "exitFullScreen": return t("Project.checkCalibrationWindow");
    case "orientation":
      return mismatch.calibratedIn === "portrait" ? t("Project.checkCalibrationPortrait") : t("Project.checkCalibrationLandscape");
    case "window": return t("Project.checkCalibrationWindowChanged");
  }
}

/**
 * Asks for the corners to be checked when the screen changed since they were saved and none has
 * been moved. True to project anyway, false to stay and check them.
 */
export function confirmCalibrationUnchecked(mismatch: CalibrationMismatch): Promise<boolean> {
  return new Promise((resolve) => {
    let result = false;
    const { close } = createModal({
      title: t("Project.checkCalibrationTitle"),
      body: [mismatchSentence(mismatch), t("Project.checkCalibrationMessage")],
      actions: [
        renderButton({
          variant: "ghost",
          text: t("Project.checkCalibrationSaveAnyway"),
          onclick: () => { result = true; close(); },
        }),
        renderButton({
          variant: "primary",
          text: t("Project.checkCalibrationCheck"),
          onclick: () => close(),
        }),
      ],
      onClose: () => resolve(result),
    });
  });
}
