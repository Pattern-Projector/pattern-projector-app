/**
 * The look of what the edit view draws to work with, over the pattern but not part of it: the
 * selection, points and their handles, the pen's guide, the measure tool and the lasso. They take
 * the app's light colours, in any theme: lines in the key colour, dashed like a stitch, and
 * points as small chips the colour of the cards.
 */
import { paperScope } from "./state";

/**
 * The light theme's colours, whatever the theme: what's drawn sits on the pattern's white paper,
 * so the dark themes' pale colours wouldn't show up on it. The edit view's denim and the cards.
 */
export const INK_KEY = "#2f5d8a";
/**
 * The colour of what's drawn onto the pattern (lines, notches, grainlines), apart from the key
 * colour the selection and points use, so a drawn line never reads as picked.
 */
export const PATH_COLOR = "#7341a8";
const SURFACE = "#fffdf8";

/** The dashes of a guide line, on screen: like the stitch round what's picked elsewhere. */
const STITCH_DASH = [5, 4];

/** The app's own font, for labels drawn on the canvas. */
const INK_FONT = "'Atkinson Hyperlegible Next', system-ui, sans-serif";

/** The key colour, optionally see-through. */
export function inkKey(alpha = 1): paper.Color {
  const c = new paperScope!.Color(INK_KEY);
  c.alpha = alpha;
  return c;
}

/** The colour of the app's cards, for the inside of points and the halo round labels. */
export function inkSurface(): paper.Color {
  return new paperScope!.Color(SURFACE);
}

/** A guide line: the key colour, a stitch's dashes, the same width however far in the view is. */
export function styleGuideLine(path: paper.Path, opts: { dashed?: boolean; width?: number } = {}): paper.Path {
  path.strokeColor = inkKey();
  path.strokeWidth = opts.width ?? 1.5;
  path.strokeCap = "round";
  path.strokeJoin = "round";
  path.dashArray = opts.dashed === false ? [] : STITCH_DASH;
  path.strokeScaling = false;
  path.data = { ...(path.data || {}), isHelper: true };
  return path;
}

/**
 * A point to grab: a chip the colour of the cards, ringed in the key colour, or filled with it
 * when it's picked. `radius` is in screen pixels.
 */
export function inkPoint(
  center: paper.Point,
  radius: number,
  zoom: number,
  opts: { filled?: boolean; square?: boolean } = {},
): paper.Path {
  const scope = paperScope!;
  const r = radius / zoom;
  const shape = opts.square
    ? new scope.Path.Rectangle(
        new scope.Rectangle(center.subtract(new scope.Point(r, r)), new scope.Size(r * 2, r * 2)),
        new scope.Size(r * 0.35, r * 0.35),
      )
    : new scope.Path.Circle(center, r);
  shape.fillColor = opts.filled ? inkKey() : inkSurface();
  shape.strokeColor = opts.filled ? inkSurface() : inkKey();
  shape.strokeWidth = 2;
  shape.strokeScaling = false;
  return shape;
}

/** A label on the canvas: the app's font in the key colour, with a halo so it reads over lines. */
export function inkLabel(point: paper.Point, content: string, zoom: number): paper.Group {
  const scope = paperScope!;
  const text = (color: paper.Color) =>
    new scope.PointText({
      point,
      content,
      fillColor: color,
      fontSize: 16 / zoom,
      fontFamily: INK_FONT,
      fontWeight: "600",
      justification: "center",
    });
  const halo = text(inkSurface());
  halo.strokeColor = inkSurface();
  halo.strokeWidth = 5 / zoom;
  halo.strokeJoin = "round";
  const group = new scope.Group([halo, text(inkKey())]);
  group.data = { isHelper: true };
  return group;
}

let selectionStyled = false;

/**
 * What's picked with the move tool is outlined by paper.js itself, in its own thin blue with a
 * square on every point. This draws it the app's way instead: a soft band of the key colour
 * under a fine line, and no squares (the points tool has its own).
 */
export function styleSelectionOutline(Path: typeof paper.Path): void {
  if (selectionStyled) return;
  selectionStyled = true;
  const proto = Path.prototype as unknown as {
    _drawSelected: (ctx: CanvasRenderingContext2D, matrix: paper.Matrix) => void;
    _closed: boolean;
    _segments: paper.Segment[];
  };
  proto._drawSelected = function (this: typeof proto, ctx, matrix) {
    const segments = this._segments;
    if (!segments.length) return;
    const key = INK_KEY;
    ctx.save();
    ctx.beginPath();
    let prev: { x: number; y: number; out: { x: number; y: number } } | null = null;
    const step = (seg: paper.Segment, first: boolean) => {
      const pt = matrix.transform(seg.point);
      const inPt = matrix.transform(seg.point.add(seg.handleIn));
      if (first || !prev) {
        ctx.moveTo(pt.x, pt.y);
      } else {
        ctx.bezierCurveTo(prev.out.x, prev.out.y, inPt.x, inPt.y, pt.x, pt.y);
      }
      const outPt = matrix.transform(seg.point.add(seg.handleOut));
      prev = { x: pt.x, y: pt.y, out: { x: outPt.x, y: outPt.y } };
    };
    segments.forEach((seg, i) => step(seg, i === 0));
    if (this._closed) step(segments[0], false);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = key;
    ctx.globalAlpha = 0.18;
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  };
}

function drawSelectedBox(ctx: CanvasRenderingContext2D, corners: paper.Point[], lineWidth: number): void {
  ctx.save();
  ctx.beginPath();
  corners.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
  ctx.closePath();
  ctx.fillStyle = INK_KEY;
  ctx.globalAlpha = 0.16;
  ctx.fill();
  ctx.strokeStyle = INK_KEY;
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.restore();
}

let imageStyled = false;

/**
 * A picked photo is tinted all over in the key colour, with its edge in a firm line. Paper.js
 * draws nothing for it, and a frame round the photo is off the screen once the view is zoomed in.
 */
export function styleSelectedImage(Raster: typeof paper.Raster): void {
  if (imageStyled) return;
  imageStyled = true;
  const proto = Raster.prototype as unknown as {
    _drawSelected: (ctx: CanvasRenderingContext2D, matrix: paper.Matrix) => void;
    getSize: () => paper.Size;
  };
  proto._drawSelected = function (this: typeof proto, ctx, matrix) {
    const size = this.getSize();
    const corners = [
      [-size.width / 2, -size.height / 2],
      [size.width / 2, -size.height / 2],
      [size.width / 2, size.height / 2],
      [-size.width / 2, size.height / 2],
    ].map(([x, y]) => matrix.transform(new paperScope!.Point(x, y)));
    drawSelectedBox(ctx, corners, 3);
  };
}

let textStyled = false;

/** A selected text item is tinted in the key colour with a thin border, so it reads as selected. */
export function styleSelectedText(PointText: typeof paper.PointText): void {
  if (textStyled) return;
  textStyled = true;
  const proto = PointText.prototype as unknown as {
    _drawSelected: (ctx: CanvasRenderingContext2D, matrix: paper.Matrix) => void;
    _getBounds: () => paper.Rectangle;
  };
  proto._drawSelected = function (this: typeof proto, ctx, matrix) {
    const rect = this._getBounds();
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    const corners = [
      [rect.left, rect.top],
      [rect.right, rect.top],
      [rect.right, rect.bottom],
      [rect.left, rect.bottom],
    ].map(([x, y]) => matrix.transform(new paperScope!.Point(x, y)));
    drawSelectedBox(ctx, corners, 1.5);
  };
}
