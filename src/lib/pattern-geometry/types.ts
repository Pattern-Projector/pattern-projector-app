/**
 * Plain geometry types shared by the import view (joining lines across pages) and the edit view
 * (finding the pieces in a pattern). No DOM and no paper.js here, so it can all be unit tested.
 */

export interface Point2D {
  x: number;
  y: number;
}

/** A run of points; `closed` when it ends where it started. */
export interface Polyline {
  points: Point2D[];
  closed: boolean;
}

export interface Rect2D {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * One drawn line (an SVG path, a paper.js path) flattened to polylines, in one shared coordinate space.
 */
export interface Stroke {
  id: string;
  /** Lines with the same style key are the same kind of line (a size's cut line, a stitching line…). */
  styleKey: string;
  polylines: Polyline[];
  /** The pattern layer it's on, when it's on one: often a size. */
  layer?: string;
  /** How long one run of its dash pattern is, in drawing units. Left out or 0 when it's solid. */
  dashPeriod?: number;
  /** The page it was on, when the pattern is still in pages. Joins across pages are more forgiving. */
  pageIndex?: number;
  /** That page's rectangle: closed shapes sliced at its edge can join the next page's. */
  pageRect?: Rect2D;
}

export type Matrix2D = [number, number, number, number, number, number];

export const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];
