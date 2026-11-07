/**
 * Where paper.js's type definitions are narrower than paper.js itself (the edit view,
 * src/views/edit): optional arguments it declares as required, and the `data` every segment carries.
 */
declare namespace paper {
  interface Point {
    /** The centre is optional: about the origin without it. */
    rotate(angle: number, center?: PointLike): Point;
  }
  interface Segment {
    /** Free-form data, as on items. */
    data: any;
  }
  interface Item {
    /** Set by the edit view on items it has removed. */
    isDestroyed?: boolean;
  }
}
