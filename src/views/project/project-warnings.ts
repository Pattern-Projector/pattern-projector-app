import * as Engine from "@/views/project/engine";
import * as Extend from "@/lib/extend/controller";
import { isFullscreen, requestFullscreen, exitFullscreen } from "@/lib/dom";
import { renderWarningBanner, warningText } from "@/components/warning-banner";
import { getIsInvalidatedCalibrationContext, getCalibrationContext, isOnScreenKeyboardLikelyOpen } from "@/lib/calibration-context";
import { getCalibrationMismatch, getWarningParts, type ProjectWarning, type WarningActions } from "./warnings";
import { updateTransform } from "./rendering";
import type { ProjectContext } from "./types";

/**
 * The banner over the pattern that says when it may not be true to size (the screen changed
 * since calibrating, or the scale isn't 100%), with the fix as a link in it. Not in extended mode:
 * the projector window is what's true to size there, not this one.
 */
export function createProjectWarnings(mainArea: HTMLElement, getCtx: () => ProjectContext) {
  // In extended mode the calibration is the projector window's, so it's that window's screen
  // that's kept with it (this one can be resized freely).
  const currentCalibrationContext = () => Extend.getProjectorContext() ?? getCalibrationContext(isFullscreen());

  const actions: WarningActions = {
    enterFullScreen: () => { requestFullscreen(); },
    exitFullScreen: () => { exitFullscreen(); },
    recalibrate: () => {
      Engine.settings.isCalibrating = true;
      Engine.settings.isZoomedOut = false;
      getCtx().refreshView();
    },
    resetScale: () => {
      Engine.settings.patternScale = 100;
      Engine.saveSettings();
      updateTransform(getCtx());
      getCtx().refreshView();
    },
  };

  // While typing on a touch screen, the on-screen keyboard shrinks the window, which isn't the
  // window changing since calibrating: keep the verdict from before the keyboard came up.
  let wasInvalidated = false;
  const update = () => {
    const s = Engine.settings;
    const fullScreen = isFullscreen();
    const isInvalidated = isOnScreenKeyboardLikelyOpen()
      ? wasInvalidated
      : s.savedCalibrationContext !== null && getIsInvalidatedCalibrationContext(s.savedCalibrationContext, fullScreen);
    wasInvalidated = isInvalidated;
    const isScaleChanged = s.patternScale !== 100;
    const shouldShowWarning = !Extend.isExtended() && !s.isCalibrating && (isInvalidated || (!Engine.session.isScaleWarningDismissed && isScaleChanged));

    const existingBanner = mainArea.querySelector(".warning-banner-container") as HTMLElement | null;
    if (!shouldShowWarning) {
      existingBanner?.remove();
      return;
    }
    const warning: ProjectWarning = isInvalidated
      ? { kind: "calibration", mismatch: getCalibrationMismatch(s.savedCalibrationContext!, currentCalibrationContext()) }
      : { kind: "scale", percent: s.patternScale };
    const parts = getWarningParts(warning, actions);
    // Rebuilt only when the message changes (it's redrawn on every resize).
    if (existingBanner?.dataset.message === warningText(parts)) return;
    const newBanner = renderWarningBanner(parts);
    if (existingBanner) existingBanner.replaceWith(newBanner);
    else mainArea.append(newBanner);
  };

  return { actions, update, currentCalibrationContext };
}
