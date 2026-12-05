import { getPerspectiveMatrix, type Matrix3x3, type Point } from "./canvas-utils";

/**
 * What takes the mat to the screen: where the corners of the grid are on screen, and how big the
 * grid is. Every view that goes between the mat and the screen does it through this file, so
 * there is one place to change how the mat is mapped.
 */
export interface Calibration {
  points: Point[];
  width: number;
  height: number;
}

/** Takes a place on the mat (in the grid's unit, from its top left) to the screen. */
export function matToScreenMatrix(c: Calibration): Matrix3x3 {
  return getPerspectiveMatrix(c.points, c.width, c.height);
}

/** Takes a place on the screen back to the mat. */
export function screenToMatMatrix(c: Calibration): Matrix3x3 {
  return getPerspectiveMatrix(c.points, c.width, c.height, true);
}
