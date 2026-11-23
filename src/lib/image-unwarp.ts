/**
 * Photos of a pattern, made true to size: four corners of a rectangle of known size in the photo
 * (a cutting mat's grid, say) are taken back to that rectangle, which straightens the photo and
 * gives it a scale. This works out where everything goes; the pixels are drawn on the GPU
 * (src/lib/photo-gl.ts).
 */
import { getPerspectiveTransform, mmul, transformPoint, type Matrix3x3, type Point } from "./canvas-utils";

export interface ImageEnhanceSettings {
  /** Keep only the calibrated rectangle. */
  cropToGrid: boolean;
  /** Evens out shadows and paper colour, leaving the lines. */
  cleanBackground: boolean;
  /** How large the shading that's evened out is (in the photo's own pixels at 150 ppi). */
  blurRadius: number;
  contrast: number;
  /** Thickens dark lines by this many pixels. */
  erode: number;
}

export const DEFAULT_ENHANCE: ImageEnhanceSettings = {
  cropToGrid: false,
  cleanBackground: false,
  blurRadius: 16,
  contrast: 3.25,
  erode: 0,
};

/** The calibration of a photo: corners as fractions of the photo's width and height (0–1). */
export interface ImageCalibration {
  /** Top left, top right, bottom right, bottom left of the rectangle. */
  points: Point[];
  width: number;
  height: number;
  unit: "in" | "cm";
}

/** Where the straightened photo goes, worked out from the corners. */
export interface UnwarpPlan {
  /** The straightened photo's extent, in output pixels (the rectangle is at 0,0 to physW,physH). */
  minX: number;
  minY: number;
  outW: number;
  outH: number;
  physW: number;
  physH: number;
  ppi: number;
  /** Output pixels are shrunk by this to fit on the GPU and in a canvas. */
  scaleDown: number;
  /** The straightened photo's size in pixels, after scaleDown. */
  pixelW: number;
  pixelH: number;
  /**
   * From a pixel of the straightened photo (its middle at x + 0.5, y + 0.5) to the same spot on
   * the photo as turned, as fractions of its width and height.
   */
  toPhoto: Matrix3x3;
}

/** The clean-up's settings in pixels of the straightened photo. */
interface EnhancePixels {
  /** How wide the blur that finds the background is, or 0 for no clean background. */
  sigma: number;
  /** Contrast after the background is taken out: out = in × slope + intercept. */
  slope: number;
  intercept: number;
  /** How far dark lines spread, or 0. */
  erode: number;
}

const MAX_PPI = 300;
const MIN_PPI = 50;
const MAX_DIM = 8192;
/**
 * The most pixels a canvas can have on iOS (4096 × 4096). A bigger one gets no memory there, and
 * drawing from it fails, so photos and their straightened copies are kept under this everywhere.
 */
export const MAX_CANVAS_AREA = 16_777_216;

/**
 * How much to shrink a w × h canvas so it's at most maxDim a side (8192, or less if the GPU says
 * so) and MAX_CANVAS_AREA in all.
 */
export function canvasScale(w: number, h: number, maxDim = MAX_DIM): number {
  if (w <= 0 || h <= 0) return 1;
  return Math.min(1, maxDim / w, maxDim / h, Math.sqrt(MAX_CANVAS_AREA / (w * h)));
}

/**
 * How many output pixels per inch: as fine as the photo is across the rectangle (more would only
 * make the file bigger), between 50 and 300.
 */
export function chooseOutputPpi(srcPts: Point[], widthIn: number, heightIn: number): number {
  if (widthIn <= 0 || heightIn <= 0 || srcPts.length < 4) return MAX_PPI;
  const d = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const across = Math.max(d(srcPts[0], srcPts[1]), d(srcPts[3], srcPts[2])) / widthIn;
  const down = Math.max(d(srcPts[0], srcPts[3]), d(srcPts[1], srcPts[2])) / heightIn;
  const ppi = Math.max(across, down);
  if (!Number.isFinite(ppi)) return MAX_PPI;
  return Math.round(Math.min(MAX_PPI, Math.max(MIN_PPI, ppi)));
}

/** The clean-up in pixels: the settings are in the photo's pixels at 150 ppi. */
export function enhanceInPixels(enhance: Partial<ImageEnhanceSettings>, plan: UnwarpPlan): EnhancePixels {
  const perPixel = (plan.ppi / 150) * plan.scaleDown;
  const clean = enhance.cleanBackground ?? false;
  const blurRadius = enhance.blurRadius ?? DEFAULT_ENHANCE.blurRadius;
  const contrast = enhance.contrast ?? DEFAULT_ENHANCE.contrast;
  // Anything at least 98% as bright as the paper around it turns white.
  const slope = clean ? contrast : 1;
  return {
    sigma: clean ? Math.max(1, blurRadius * (plan.ppi / 150)) * plan.scaleDown : 0,
    slope,
    intercept: slope === 1 ? 0 : 1 - contrast * 0.98,
    erode: Math.max(0, (enhance.erode ?? 0) * perPixel),
  };
}

/**
 * Where the photo goes when it's straightened. photoW and photoH are the photo's size in pixels as
 * turned (they set how fine the result is); maxSide is the GPU's largest texture.
 */
export function planUnwarp(calibration: ImageCalibration, photoW: number, photoH: number, maxSide = MAX_DIM): UnwarpPlan {
  const fractions = calibration.points.slice(0, 4);
  const srcPts = fractions.map((p) => ({ x: p.x * photoW, y: p.y * photoH }));
  const toIn = calibration.unit === "cm" ? 1 / 2.54 : 1;
  const widthIn = calibration.width * toIn;
  const heightIn = calibration.height * toIn;
  const ppi = chooseOutputPpi(srcPts, widthIn, heightIn);
  const physW = widthIn * ppi;
  const physH = heightIn * ppi;

  const dstPts = [{ x: 0, y: 0 }, { x: physW, y: 0 }, { x: physW, y: physH }, { x: 0, y: physH }];
  const toOut = getPerspectiveTransform(fractions, dstPts);
  const toSrc = getPerspectiveTransform(dstPts, fractions);

  // Where the whole photo lands (it's kept, around the rectangle, unless cropped).
  const corners = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }].map((p) => transformPoint(p, toOut));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x);
    minY = Math.min(minY, c.y);
    maxX = Math.max(maxX, c.x);
    maxY = Math.max(maxY, c.y);
  }
  // A photo taken at a steep angle stretches far out: keep to a sensible margin round the
  // rectangle. The rectangle itself is always in, so cropping to it never goes past the edge.
  minX = Math.min(0, Math.max(minX, -physW));
  minY = Math.min(0, Math.max(minY, -physH));
  maxX = Math.max(physW, Math.min(maxX, physW * 2));
  maxY = Math.max(physH, Math.min(maxY, physH * 2));

  // Rounded up to whole pixels, less a hair, so 800.0000001 from the arithmetic stays 800.
  const outW = Math.ceil(maxX - minX - 1e-6);
  const outH = Math.ceil(maxY - minY - 1e-6);
  // Capped, so it fits on the GPU and in a canvas on every device.
  const scaleDown = canvasScale(outW, outH, maxSide);
  const pixelW = Math.max(1, Math.floor(outW * scaleDown));
  const pixelH = Math.max(1, Math.floor(outH * scaleDown));
  const fromPixel: Matrix3x3 = [1 / scaleDown, 0, minX, 0, 1 / scaleDown, minY, 0, 0, 1];

  return { minX, minY, outW, outH, physW, physH, ppi, scaleDown, pixelW, pixelH, toPhoto: mmul(toSrc, fromPixel) };
}

/** The calibrated rectangle, in pixels of the straightened photo. */
export function cropRect(plan: UnwarpPlan): { x: number; y: number; w: number; h: number } {
  const { minX, minY, physW, physH, scaleDown, pixelW, pixelH } = plan;
  const x = Math.min(pixelW - 1, Math.max(0, Math.round(-minX * scaleDown)));
  const y = Math.min(pixelH - 1, Math.max(0, Math.round(-minY * scaleDown)));
  return {
    x,
    y,
    w: Math.max(1, Math.min(pixelW - x, Math.round(physW * scaleDown))),
    h: Math.max(1, Math.min(pixelH - y, Math.round(physH * scaleDown))),
  };
}

/**
 * The straightened photo as an SVG at its true size (width and height in inches). imageHref is its
 * pixels, already cleaned up and cropped if asked, so it looks the same everywhere it's opened.
 */
export function buildUnwarpedSvg(
  plan: UnwarpPlan,
  imageHref: string,
  crop: boolean
): { svgString: string; widthIn: number; heightIn: number } {
  const { minX, minY, outW, outH, physW, physH, ppi } = plan;
  const vbX = crop ? 0 : minX;
  const vbY = crop ? 0 : minY;
  const vbW = crop ? Math.max(1, Math.round(physW)) : outW;
  const vbH = crop ? Math.max(1, Math.round(physH)) : outH;
  const imageTag = `<image href="${imageHref}" xlink:href="${imageHref}" x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" preserveAspectRatio="none" />`;
  const widthIn = vbW / ppi;
  const heightIn = vbH / ppi;

  const svgString = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="${widthIn}in" height="${heightIn}in">\n  ${imageTag}\n</svg>`;
  return { svgString, widthIn, heightIn };
}

export async function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Corners (fractions of the photo) after turning the photo a quarter turn clockwise, so they stay
 * on the same spots in it.
 */
export function rotatePointsClockwise(points: Point[]): Point[] {
  const rot = points.map((p) => ({ x: 1 - p.y, y: p.x }));
  if (rot.length === 4) {
    return [rot[3], rot[0], rot[1], rot[2]];
  }
  return rot;
}
