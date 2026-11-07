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

export function logCalibrationContextDifferences(
  context: CalibrationContext,
  fullScreen: boolean,
): void {
  if (import.meta.env.DEV) {
    const current = getCalibrationContext(fullScreen);
    console.log("CalibrationContext differences:");
    if (context.windowInnerWidth !== current.windowInnerWidth) {
      console.log("windowInnerWidth:", context.windowInnerWidth, current.windowInnerWidth);
    }
    if (context.windowInnerHeight !== current.windowInnerHeight) {
      console.log("windowInnerHeight:", context.windowInnerHeight, current.windowInnerHeight);
    }
    if (context.windowScreenTop !== current.windowScreenTop) {
      console.log("windowScreenTop:", context.windowScreenTop, current.windowScreenTop);
    }
    if (context.windowScreenLeft !== current.windowScreenLeft) {
      console.log("windowScreenLeft:", context.windowScreenLeft, current.windowScreenLeft);
    }
    if (context.devicePixelRatio !== current.devicePixelRatio) {
      console.log("devicePixelRatio:", context.devicePixelRatio, current.devicePixelRatio);
    }
    if (context.fullScreen !== current.fullScreen) {
      console.log("fullScreen:", context.fullScreen, current.fullScreen);
    }
  }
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

export function getCalibrationContextUpdatedWithEvent(
  e: PointerEvent | MouseEvent,
  fullScreen: boolean,
): CalibrationContext {
  return {
    ...getCalibrationContext(fullScreen),
    clientScreenTop: e.screenY - e.clientY,
    clientScreenLeft: e.screenX - e.clientX,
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

export function getIsInvalidatedCalibrationContextWithPointerEvent(
  context: CalibrationContext | null | undefined,
  e: PointerEvent | MouseEvent,
  fullScreen: boolean,
  allowMissingClientScreen = false,
): boolean {
  if (!context) return true;
  const current = getCalibrationContextUpdatedWithEvent(e, fullScreen);
  if (getIsInvalidatedCalibrationContext(context, fullScreen)) {
    return true;
  }
  if (allowMissingClientScreen) {
    if (
      context.clientScreenTop === null ||
      context.clientScreenTop === undefined ||
      current.clientScreenLeft === null ||
      current.clientScreenLeft === undefined
    ) {
      return false;
    }
  }
  
  const topDiff =
    context.clientScreenTop === null || current.clientScreenTop === null
      ? false
      : Math.abs(context.clientScreenTop - current.clientScreenTop) > 3;
  const leftDiff =
    context.clientScreenLeft === null || current.clientScreenLeft === null
      ? false
      : Math.abs(context.clientScreenLeft - current.clientScreenLeft) > 3;
      
  return (topDiff || leftDiff) && !context.fullScreen;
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
