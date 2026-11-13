import type { CalibrationContext } from "@/lib/calibration-context";
import type { WarningPart } from "@/components/warning-banner";
import { t } from "@/lib/i18n";

/** Why the screen no longer matches the calibration, most fixable first. */
export type CalibrationMismatch =
  | { kind: "enterFullScreen" }
  | { kind: "exitFullScreen" }
  | { kind: "orientation"; calibratedIn: "portrait" | "landscape" }
  | { kind: "window" };

const isPortrait = (w: number, h: number) => h > w;

/**
 * What changed since calibrating. Full screen first: going back to it puts the window where it
 * was, which usually fixes everything else. Then a turned screen. Otherwise the window was
 * resized or moved (or the zoom changed), which only recalibrating fixes.
 */
export function getCalibrationMismatch(saved: CalibrationContext, current: CalibrationContext): CalibrationMismatch {
  if (saved.fullScreen && !current.fullScreen) return { kind: "enterFullScreen" };
  if (!saved.fullScreen && current.fullScreen) return { kind: "exitFullScreen" };
  const was = isPortrait(saved.windowInnerWidth, saved.windowInnerHeight);
  const now = isPortrait(current.windowInnerWidth, current.windowInnerHeight);
  if (was !== now) return { kind: "orientation", calibratedIn: was ? "portrait" : "landscape" };
  return { kind: "window" };
}

export interface WarningActions {
  enterFullScreen: () => void;
  exitFullScreen: () => void;
  recalibrate: () => void;
  resetScale: () => void;
  editScale: () => void;
  goBackFromZoom: () => void;
}

export type ProjectWarning =
  | { kind: "calibration"; mismatch: CalibrationMismatch }
  | { kind: "image" }
  | { kind: "scale"; percent: number }
  | { kind: "zoomed" };

/**
 * The banner's message, with the fix as a link in it ("Enter full screen", "recalibrate",
 * "Reset to 100%"), so the warning is also the way out.
 */
export function getWarningParts(warning: ProjectWarning, actions: WarningActions): WarningPart[] {
  const recalibrate: WarningPart = { text: t("Warning.recalibrate"), onClick: actions.recalibrate };
  const or = ` ${t("Common.or")} `;
  if (warning.kind === "calibration") {
    const m = warning.mismatch;
    switch (m.kind) {
      case "enterFullScreen":
        return [
          `${t("Warning.calibratedFullScreen")}: `,
          { text: t("Header.fullscreen"), onClick: actions.enterFullScreen },
          or,
          recalibrate,
        ];
      case "exitFullScreen":
        return [
          `${t("Warning.calibratedWindow")}: `,
          { text: t("Header.fullscreenExit"), onClick: actions.exitFullScreen },
          or,
          recalibrate,
        ];
      case "orientation":
        return m.calibratedIn === "portrait"
          ? [`${t("Warning.calibratedPortrait")}`, or, recalibrate]
          : [`${t("Warning.calibratedLandscape")}`, or, recalibrate];
      case "window":
        return [
          `${t("Warning.windowChanged")}: `,
          { text: t("Warning.recalibrateCapital"), onClick: actions.recalibrate },
        ];
    }
  }
  if (warning.kind === "zoomed") {
    // Extended mode: this screen is zoomed but the projector isn't. Someone showing this screen
    // on the projector too (mirroring it) would be cutting at the wrong size.
    return [
      `${t("Warning.zoomedHere")}: `,
      { text: t("Warning.goBackFromZoom"), onClick: actions.goBackFromZoom },
    ];
  }
  if (warning.kind === "image") {
    // An image has no size of its own (unlike a PDF or SVG), so it may not come out the right
    // size: say why, and offer the scale menu in case it needs changing.
    return [
      `${t("Warning.imageNoSize")}: `,
      { text: t("Warning.adjustScale"), onClick: actions.editScale },
    ];
  }
  return [
    `${t("Warning.scaleIs")} ${warning.percent}%: `,
    { text: t("Common.resetScale"), onClick: actions.resetScale },
  ];
}
