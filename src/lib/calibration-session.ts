import type { CalibrationContext } from "@/lib/calibration-context";
import { state } from "@/state";

/**
 * Whether calibration has been checked (and the screen chosen) since the pattern was opened. Each
 * pattern opened goes through calibration the first time it's projected, even if it was open
 * before; after that, switching between Edit and Project goes straight to projecting. Recalibrate
 * is on the rail for when the setup's been bumped.
 */
let checked: CalibrationContext | null = null;

/** The window or screen as it was when calibration was last checked, or null if not since the pattern was opened. */
export function getSessionCalibration(): CalibrationContext | null {
  return checked;
}

export function setSessionCalibration(context: CalibrationContext | null) {
  checked = context;
}

// Only switching between Edit and Project keeps the check: coming from or going to any other view,
// by the browser's Back and Forward too, is opening or closing a pattern. This runs before the new
// view is drawn.
const isOpenPattern = (view: string) => view === "edit" || view === "project";
let lastView: string = state.view;
state.onViewChange((view) => {
  if (!isOpenPattern(lastView) || !isOpenPattern(view)) checked = null;
  lastView = view;
});
