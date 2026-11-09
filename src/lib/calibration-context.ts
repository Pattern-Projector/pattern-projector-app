export interface CalibrationContext {
  windowInnerWidth: number;
  windowInnerHeight: number;
  windowScreenTop: number;
  windowScreenLeft: number;
  devicePixelRatio: number;
  clientScreenTop: number | null;
  clientScreenLeft: number | null;
  fullScreen: boolean;
}


export function getCalibrationContext(fullScreen: boolean): CalibrationContext {
  const top = window.screenTop === undefined ? window.screenY : window.screenTop;
  const left = window.screenLeft === undefined ? window.screenX : window.screenLeft;
  return {
    windowInnerWidth: window.innerWidth,
    windowInnerHeight: window.innerHeight,
    windowScreenTop: top,
    windowScreenLeft: left,
    devicePixelRatio: window.devicePixelRatio,
    clientScreenTop: null,
    clientScreenLeft: null,
    fullScreen,
  };
}


export function getIsInvalidatedCalibrationContext(
  context: CalibrationContext | null | undefined,
  fullScreen: boolean,
): boolean {
  if (!context) return true;
  return calibrationContextsDiffer(context, getCalibrationContext(fullScreen));
}

/** Whether the window has changed since calibrating (in extended mode, the projector window's). */
export function calibrationContextsDiffer(saved: CalibrationContext, current: CalibrationContext): boolean {
  return (
    saved.windowInnerWidth !== current.windowInnerWidth ||
    saved.windowInnerHeight !== current.windowInnerHeight ||
    saved.windowScreenTop !== current.windowScreenTop ||
    saved.windowScreenLeft !== current.windowScreenLeft ||
    saved.devicePixelRatio !== current.devicePixelRatio ||
    saved.fullScreen !== current.fullScreen
  );
}


const NON_TEXT_INPUTS = new Set(["button", "checkbox", "radio", "range", "color", "file", "submit", "reset", "image", "hidden"]);

/**
 * Whether an on-screen keyboard is probably up: a text field has focus on a touch screen. The
 * keyboard shrinks the window (innerHeight), which would otherwise read as the window changing
 * since calibrating.
 */
export function isOnScreenKeyboardLikelyOpen(): boolean {
  if (typeof document === "undefined") return false;
  const a = document.activeElement as HTMLElement | null;
  if (!a) return false;
  const isTextEntry =
    a.isContentEditable ||
    a.tagName === "TEXTAREA" ||
    (a.tagName === "INPUT" && !NON_TEXT_INPUTS.has((a as HTMLInputElement).type));
  if (!isTextEntry) return false;
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(any-pointer: coarse)").matches;
  return coarse || navigator.maxTouchPoints > 0;
}
