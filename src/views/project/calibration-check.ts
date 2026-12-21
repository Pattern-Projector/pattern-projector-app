import { calibrationContextsDiffer, type CalibrationContext } from "@/lib/calibration-context";
import type { Point } from "@/lib/canvas-utils";

/**
 * Whether to ask for the corners to be checked before saving the calibration: the screen isn't
 * the one they were last saved on (another window size, full screen or not, turned, zoomed) and
 * no corner has been moved since, so they were probably saved without a look.
 */
export function shouldCheckCalibration(
  saved: CalibrationContext | null | undefined,
  current: CalibrationContext,
  cornersMoved: boolean,
): boolean {
  if (!saved || cornersMoved) return false;
  return calibrationContextsDiffer(saved, current);
}

/**
 * The corners as they were when calibration opened, to tell if any has been moved since. Taken
 * once there are four (a fresh setup or Reset places them a moment after opening).
 */
export function createCornerTracker() {
  let start: Point[] | null = null;
  return {
    /** Called on each redraw: takes the snapshot while calibrating, drops it after. */
    update(isCalibrating: boolean, points: Point[]) {
      if (!isCalibrating) start = null;
      else if (!start && points.length >= 4) start = points.map((p) => ({ x: p.x, y: p.y }));
    },
    /** Reset puts new corners down, which still have to be placed: they're the new start. */
    forget() {
      start = null;
    },
    moved(points: Point[]): boolean {
      if (!start) return false;
      if (start.length !== points.length) return true;
      return points.some((p, i) => Math.abs(p.x - start![i].x) > 0.5 || Math.abs(p.y - start![i].y) > 0.5);
    },
  };
}
