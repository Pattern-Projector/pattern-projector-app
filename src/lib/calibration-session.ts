import type { CalibrationContext } from "@/lib/calibration-context";

/**
 * Whether calibration has been checked (and the screen chosen) since the app was opened. The first
 * Project of a session goes through calibration; after that, switching between Edit and Project,
 * or opening another pattern, goes straight to projecting. Recalibrate is on the rail for when
 * the setup's been bumped.
 */
let checked: CalibrationContext | null = null;

/** The window or screen as it was when calibration was last checked, or null if not this session. */
export function getSessionCalibration(): CalibrationContext | null {
  return checked;
}

export function setSessionCalibration(context: CalibrationContext | null) {
  checked = context;
}
