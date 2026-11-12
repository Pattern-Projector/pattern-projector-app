/**
 * Photos of a pattern, made true to size: four corners of a rectangle of known size in the photo
 * (a cutting mat's grid, say) are taken back to that rectangle, which straightens the photo and
 * gives it a scale. Then optional clean-up of the background (see buildEnhanceFilterDefs).
 */
import { getPerspectiveTransform, transformPoint, type Point } from "./canvas-utils";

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

export interface UnwarpedImageData {
  dataUrl: string;
  croppedDataUrl?: string;
  /** The straightened photo's extent, in output pixels (the rectangle is at 0,0 to physW,physH). */
  minX: number;
  minY: number;
  outW: number;
  outH: number;
  physW: number;
  physH: number;
  ppi: number;
  scaleDown: number;
  outCanvas: HTMLCanvasElement;
}

const MAX_PPI = 300;
const MIN_PPI = 50;
const MAX_DIM = 8192;
/**
 * The most pixels a canvas can have on iOS (4096 × 4096). A bigger one gets no memory there, and
 * drawing from it fails, so photos and their straightened copies are kept under this everywhere.
 */
export const MAX_CANVAS_AREA = 16_777_216;

/** How much to shrink a w × h canvas so it's at most MAX_DIM a side and MAX_CANVAS_AREA in all. */
export function canvasScale(w: number, h: number): number {
  if (w <= 0 || h <= 0) return 1;
  return Math.min(1, MAX_DIM / w, MAX_DIM / h, Math.sqrt(MAX_CANVAS_AREA / (w * h)));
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

function getCroppedDataUrl(unwarped: UnwarpedImageData): string {
  if (unwarped.croppedDataUrl) return unwarped.croppedDataUrl;
  const { outCanvas, minX, minY, physW, physH, scaleDown } = unwarped;
  const cropX = Math.round((0 - minX) * scaleDown);
  const cropY = Math.round((0 - minY) * scaleDown);
  const cropW = Math.max(1, Math.round(physW * scaleDown));
  const cropH = Math.max(1, Math.round(physH * scaleDown));
  const cropCanvas = document.createElement("canvas");
  cropCanvas.width = cropW;
  cropCanvas.height = cropH;
  const ctx = cropCanvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, cropW, cropH);
  ctx.drawImage(outCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  unwarped.croppedDataUrl = cropCanvas.toDataURL("image/jpeg", 0.92);
  return unwarped.croppedDataUrl;
}

/**
 * SVG filters for the clean-up: dividing by a blurred copy evens out shading and paper colour
 * (lines are much thinner than the blur, so they stay), then contrast, then thicker lines.
 */
export function buildEnhanceFilterDefs(enhance?: Partial<ImageEnhanceSettings>, ppi: number = MAX_PPI): string {
  const cleanBg = enhance?.cleanBackground ?? false;
  const erode = enhance?.erode ?? 0;
  if (!cleanBg && erode <= 0) return "";

  const blurRadius = enhance?.blurRadius ?? DEFAULT_ENHANCE.blurRadius;
  const contrast = enhance?.contrast ?? DEFAULT_ENHANCE.contrast;
  const stdDev = Math.max(1, Number((blurRadius * (ppi / 150)).toFixed(1)));
  const primitives: string[] = [];
  let lastResult = "SourceGraphic";

  if (cleanBg) {
    primitives.push(
      `      <feGaussianBlur in="${lastResult}" stdDeviation="${stdDev}" edgeMode="duplicate" result="blurred" />`,
      `      <feComponentTransfer in="blurred" result="invertedBlur">`,
      `        <feFuncR type="linear" slope="-1" intercept="1" />`,
      `        <feFuncG type="linear" slope="-1" intercept="1" />`,
      `        <feFuncB type="linear" slope="-1" intercept="1" />`,
      `      </feComponentTransfer>`,
      `      <feBlend in="invertedBlur" in2="${lastResult}" mode="color-dodge" result="divided" />`
    );
    lastResult = "divided";

    if (contrast !== 1) {
      const intercept = Number((1 - contrast * 0.98).toFixed(3));
      primitives.push(
        `      <feComponentTransfer in="${lastResult}" result="contrasted">`,
        `        <feFuncR type="linear" slope="${contrast}" intercept="${intercept}" />`,
        `        <feFuncG type="linear" slope="${contrast}" intercept="${intercept}" />`,
        `        <feFuncB type="linear" slope="${contrast}" intercept="${intercept}" />`,
        `      </feComponentTransfer>`
      );
      lastResult = "contrasted";
    }
  }

  if (erode > 0) {
    // In output pixels: the same thickness on the mat whatever the resolution.
    const radius = Number((erode * (ppi / 150)).toFixed(2));
    primitives.push(
      `      <feMorphology in="${lastResult}" operator="erode" radius="${radius}" result="eroded" />`
    );
    lastResult = "eroded";
  }

  return `  <defs>\n    <filter id="enhance-filter" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">\n${primitives.join("\n")}\n    </filter>\n  </defs>\n`;
}

/** The straightened photo as an SVG at its true size (width and height in inches). */
export function buildUnwarpedSvg(
  unwarped: UnwarpedImageData,
  enhance?: Partial<ImageEnhanceSettings>
): { svgString: string; widthIn: number; heightIn: number } {
  const crop = enhance?.cropToGrid ?? false;
  const { minX, minY, outW, outH, physW, physH, ppi } = unwarped;
  const vbX = crop ? 0 : minX;
  const vbY = crop ? 0 : minY;
  const vbW = crop ? Math.max(1, Math.round(physW)) : outW;
  const vbH = crop ? Math.max(1, Math.round(physH)) : outH;
  const imgHref = crop ? getCroppedDataUrl(unwarped) : unwarped.dataUrl;
  const filterDefs = buildEnhanceFilterDefs(enhance, ppi);
  const hasFilter = filterDefs.length > 0;
  const imageTag = `<image href="${imgHref}" xlink:href="${imgHref}" x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" preserveAspectRatio="none" />`;
  const bodyContent = hasFilter
    ? `  <g filter="url(#enhance-filter)">\n    ${imageTag}\n  </g>`
    : `  ${imageTag}`;
  const widthIn = vbW / ppi;
  const heightIn = vbH / ppi;

  const svgString = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="${widthIn}in" height="${heightIn}in">\n${filterDefs}${bodyContent}\n</svg>`;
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
 * Straightens the photo so the calibrated rectangle is its true size. `turns` is quarter turns
 * clockwise: the corners are on the photo as turned.
 */
export async function unwarpImage(file: Blob, calibration: ImageCalibration, turns = 0): Promise<UnwarpedImageData> {
  const img = await loadImage(file);
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  const quarter = turns % 2 === 1;
  // A large photo (48 MP, say) is read at a size that fits in a canvas. The corners are fractions
  // of the photo, so they still land in the same places.
  const srcScale = canvasScale(natW, natH);
  const drawW = Math.max(1, Math.floor(natW * srcScale));
  const drawH = Math.max(1, Math.floor(natH * srcScale));
  const srcW = quarter ? drawH : drawW;
  const srcH = quarter ? drawW : drawH;

  const canvas = document.createElement("canvas");
  canvas.width = srcW;
  canvas.height = srcH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  if (turns % 4) {
    ctx.translate(srcW / 2, srcH / 2);
    ctx.rotate((turns * Math.PI) / 2);
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    ctx.drawImage(img, 0, 0, drawW, drawH);
  }
  const srcData = new Uint32Array(ctx.getImageData(0, 0, srcW, srcH).data.buffer);

  const srcPts = calibration.points.slice(0, 4).map((p) => ({ x: p.x * srcW, y: p.y * srcH }));
  const toIn = calibration.unit === "cm" ? 1 / 2.54 : 1;
  const widthIn = calibration.width * toIn;
  const heightIn = calibration.height * toIn;
  const ppi = chooseOutputPpi(srcPts, widthIn, heightIn);
  const physW = widthIn * ppi;
  const physH = heightIn * ppi;

  const dstPts = [{ x: 0, y: 0 }, { x: physW, y: 0 }, { x: physW, y: physH }, { x: 0, y: physH }];
  const toOut = getPerspectiveTransform(srcPts, dstPts);
  const toSrc = getPerspectiveTransform(dstPts, srcPts);

  // Where the whole photo lands (it's kept, around the rectangle, unless cropped).
  const corners = [{ x: 0, y: 0 }, { x: srcW, y: 0 }, { x: srcW, y: srcH }, { x: 0, y: srcH }].map((p) => transformPoint(p, toOut));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const c of corners) {
    minX = Math.min(minX, c.x);
    minY = Math.min(minY, c.y);
    maxX = Math.max(maxX, c.x);
    maxY = Math.max(maxY, c.y);
  }
  // A photo taken at a steep angle stretches far out: keep to a sensible margin round the rectangle.
  minX = Math.max(minX, -physW);
  minY = Math.max(minY, -physH);
  maxX = Math.min(maxX, physW * 2);
  maxY = Math.min(maxY, physH * 2);

  const outW = Math.ceil(maxX - minX);
  const outH = Math.ceil(maxY - minY);

  // Capped, so it fits in a canvas on every device.
  const scaleDown = canvasScale(outW, outH);
  const finalW = Math.max(1, Math.floor(outW * scaleDown));
  const finalH = Math.max(1, Math.floor(outH * scaleDown));

  const outCanvas = document.createElement("canvas");
  outCanvas.width = finalW;
  outCanvas.height = finalH;
  const outCtx = outCanvas.getContext("2d")!;
  const outImgData = outCtx.createImageData(finalW, finalH);
  const outData = new Uint32Array(outImgData.data.buffer);
  const M = toSrc;

  for (let y = 0; y < finalH; y++) {
    for (let x = 0; x < finalW; x++) {
      const physX = x / scaleDown + minX;
      const physY = y / scaleDown + minY;
      const denominator = M[6] * physX + M[7] * physY + M[8];
      const sx = (M[0] * physX + M[1] * physY + M[2]) / denominator;
      const sy = (M[3] * physX + M[4] * physY + M[5]) / denominator;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 >= 0 && x0 < srcW - 1 && y0 >= 0 && y0 < srcH - 1) {
        // Bilinear: smooth lines rather than jagged ones.
        const dx = sx - x0;
        const dy = sy - y0;
        const w00 = (1 - dx) * (1 - dy);
        const w01 = (1 - dx) * dy;
        const w10 = dx * (1 - dy);
        const w11 = dx * dy;
        const c00 = srcData[y0 * srcW + x0];
        const c10 = srcData[y0 * srcW + x0 + 1];
        const c01 = srcData[(y0 + 1) * srcW + x0];
        const c11 = srcData[(y0 + 1) * srcW + x0 + 1];
        const r = (c00 & 0xff) * w00 + (c10 & 0xff) * w10 + (c01 & 0xff) * w01 + (c11 & 0xff) * w11;
        const g = ((c00 >> 8) & 0xff) * w00 + ((c10 >> 8) & 0xff) * w10 + ((c01 >> 8) & 0xff) * w01 + ((c11 >> 8) & 0xff) * w11;
        const b = ((c00 >> 16) & 0xff) * w00 + ((c10 >> 16) & 0xff) * w10 + ((c01 >> 16) & 0xff) * w01 + ((c11 >> 16) & 0xff) * w11;
        const a = ((c00 >>> 24) & 0xff) * w00 + ((c10 >>> 24) & 0xff) * w10 + ((c01 >>> 24) & 0xff) * w01 + ((c11 >>> 24) & 0xff) * w11;
        outData[y * finalW + x] = (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
      } else {
        // Beyond the photo: white, like paper (JPEG has no transparency).
        outData[y * finalW + x] = 0xffffffff;
      }
    }
  }

  outCtx.putImageData(outImgData, 0, 0);
  const dataUrl = outCanvas.toDataURL("image/jpeg", 0.92);

  return { dataUrl, minX, minY, outW, outH, physW, physH, ppi, scaleDown, outCanvas };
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
