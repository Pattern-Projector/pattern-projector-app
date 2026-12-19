/**
 * One photo's import kept between drawings of the view: its corners, turns and clean-up settings,
 * the canvas on the GPU, and the straightened result.
 */
import { state } from "@/state";
import { t } from "@/lib/i18n";
import { afterPaint } from "@/lib/opening";
import * as Engine from "@/views/project/engine";
import {
  computeSourceFingerprint,
  loadImportSettings,
  saveImportSettings,
} from "@/lib/storage";
import {
  DEFAULT_ENHANCE,
  loadImage,
  planUnwarp,
  type ImageCalibration,
  type ImageEnhanceSettings,
  type UnwarpPlan,
} from "@/lib/image-unwarp";
import { PhotoGL, type Rect } from "@/lib/photo-gl";

type Step = "calibrate" | "enhance";

interface StoredImageImport {
  /** Left out until the photo's own size is known (see Session.needsDefault). */
  calibration?: ImageCalibration;
  enhance: ImageEnhanceSettings;
  /** Quarter turns clockwise from the photo as it was imported. */
  turns?: number;
  /**
   * The photo's size in bytes, to tell it from a turned copy (earlier versions saved the photo
   * turned, so its turns are already in it).
   */
  sourceSize?: number;
}

/** How far in the workspace is zoomed, and where it's moved to. */
export interface View {
  zoomScale: number;
  panX: number;
  panY: number;
}

export const WHOLE_VIEW: View = { zoomScale: 1, panX: 0, panY: 0 };

/** A place in the workspace, zoomed and moved with the view. */
export function inView(b: Rect, v: View): Rect {
  const z = v.zoomScale;
  return { x: v.panX + b.x * z, y: v.panY + b.y * z, w: b.w * z, h: b.h * z };
}

/** One photo's import, kept while its view is redrawn (the app redraws views on every change). */
export interface Session {
  fileName: string;
  projectId?: string;
  fingerprint?: string;
  step: Step;
  calibration: ImageCalibration;
  /** No corners yet: they go on the photo's edges once its size is known. */
  needsDefault: boolean;
  enhance: ImageEnhanceSettings;
  /**
   * Quarter turns clockwise. The photo is turned on screen and when it's straightened, never
   * re-saved turned: that's slow on a phone. The corners and `natural` are for the photo as turned.
   */
  turns: number;
  sourceSize: number;
  zoomScale: number;
  panX: number;
  panY: number;
  /** Calibrate's zoom, apart from Enhance's: the photo and the result aren't the same size. */
  calibrateView: View;
  imageUrl: string;
  natural: { width: number; height: number } | null;
  /** The canvas and what's on the GPU (the photo, the result), kept while the view is redrawn. */
  gl: PhotoGL | null;
  /** How many times the canvas was made again after the GPU stopped drawing it. */
  glRetries: number;
  plan: UnwarpPlan | null;
  planKey: string;
}

let session: Session | null = null;

/** Whether this is still the photo being imported (not another one opened since). */
export const isCurrentSession = (s: Session) => session === s;

export function saveStored(s: Session) {
  const stored: StoredImageImport = {
    calibration: s.needsDefault ? undefined : s.calibration,
    enhance: s.enhance,
    turns: s.turns,
    sourceSize: s.sourceSize,
  };
  const key = s.fingerprint || s.fileName;
  void saveImportSettings(key, stored as unknown as Record<string, unknown>);
}

// Default grid: about 80% of the photo, centred, in whole inches (or centimetres), drawn at
// exactly 96 pixels to the inch. Saving without moving the corners keeps the photo at 96 PPI.
const PHOTO_PPI = 96;
const DEFAULT_SPAN = 0.8;

export function defaultCalibration(natural: { width: number; height: number }): ImageCalibration {
  const unit = Engine.settings.unit;
  const unitScale = unit === "cm" ? 2.54 : 1;
  const w = Math.max(1, natural.width);
  const h = Math.max(1, natural.height);
  const width = Math.max(1, Math.ceil((DEFAULT_SPAN * w / PHOTO_PPI) * unitScale));
  const height = Math.max(1, Math.ceil((DEFAULT_SPAN * h / PHOTO_PPI) * unitScale));

  // The grid's share of the photo at 96 PPI. Rounding up can make it wider than a small photo;
  // then both sides shrink alike, so the scale is still the same across and down.
  let fx = (width / unitScale) * PHOTO_PPI / w;
  let fy = (height / unitScale) * PHOTO_PPI / h;
  const over = Math.max(fx, fy, 1);
  fx /= over;
  fy /= over;
  const left = 0.5 - fx / 2;
  const right = 0.5 + fx / 2;
  const top = 0.5 - fy / 2;
  const bottom = 0.5 + fy / 2;

  return {
    points: [
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: bottom },
      { x: left, y: bottom },
    ],
    width,
    height,
    unit,
  };
}

export function setDefaultCalibration(s: Session, natural: { width: number; height: number }) {
  s.calibration = defaultCalibration(natural);
  s.needsDefault = false;
}

/** The photo's size as turned, from its size as imported. */
export function turnedSize(turns: number, width: number, height: number) {
  return turns % 2 ? { width: height, height: width } : { width, height };
}

/** The corners for the photo, put on its edges if it has none yet. */
async function ensureCalibration(s: Session) {
  if (!s.needsDefault) return;
  if (!s.natural) {
    const img = await loadImage(state.fileData as Blob);
    s.natural = turnedSize(s.turns, img.naturalWidth, img.naturalHeight);
  }
  // The corners kept from last time may have been read while the photo loaded (on a slow
  // device, they often are): they win over the default.
  if (!s.needsDefault) return;
  setDefaultCalibration(s, s.natural);
}

export function getSession(): Session {
  const fileName = state.currentFileName;
  if (session && session.fileName === fileName) return session;
  if (session?.imageUrl) URL.revokeObjectURL(session.imageUrl);
  session?.gl?.dispose();
  const size = state.fileData?.size ?? 0;
  const created: Session = {
    fileName,
    step: "calibrate",
    zoomScale: 1,
    panX: 0,
    panY: 0,
    calibrateView: { ...WHOLE_VIEW },
    // Unless this photo was calibrated before, the whole photo, once its size is known.
    calibration: { points: [], width: 1, height: 1, unit: Engine.settings.unit },
    needsDefault: true,
    enhance: { ...DEFAULT_ENHANCE },
    turns: 0,
    sourceSize: size,
    imageUrl: state.fileData ? URL.createObjectURL(state.fileData) : "",
    natural: null,
    gl: null,
    glRetries: 0,
    plan: null,
    planKey: "",
  };
  session = created;
  if (state.fileData) {
    const sourceFile = state.fileData instanceof File
      ? state.fileData
      : new File([state.fileData], fileName, { type: state.fileData.type });
    void computeSourceFingerprint(sourceFile).then(async (fp) => {
      if (session !== created) return;
      created.fingerprint = fp;
      const stored = (await loadImportSettings(fp)) as StoredImageImport | undefined;
      process.stderr.write(`DBG load ${fp} stored=${!!stored}\n`);
      if (!stored || session !== created) return;
      const storedCalibration = stored.calibration?.points?.length === 4 ? stored.calibration : null;
      if (storedCalibration) {
        created.calibration = storedCalibration;
        created.needsDefault = false;
      }
      if (stored.enhance) {
        created.enhance = { ...DEFAULT_ENHANCE, ...stored.enhance };
      }
      if (stored.turns && size === stored.sourceSize) {
        created.turns = stored.turns;
      }
      state.triggerNotify();
    });
  }
  return created;
}

/** How many times a photo's canvas is made again after the GPU stops drawing it, before giving up. */
const GL_RETRIES = 2;

/**
 * The session's canvas, made the first time it's needed, and made again if the GPU stopped
 * drawing it. Null where WebGL doesn't work.
 */
export function ensureGl(s: Session): PhotoGL | null {
  if (s.gl?.broken) {
    console.warn("WebGL stopped drawing the photo; starting it again");
    s.gl.dispose();
    s.gl = null;
    s.glRetries++;
  }
  if (!s.gl && s.glRetries <= GL_RETRIES) {
    s.gl = PhotoGL.create();
    if (s.gl) {
      s.gl.canvas.classList.add("image-import-canvas");
      // The GPU lost everything (another app needed it) or gave it back: draw again.
      s.gl.onReset = () => state.triggerNotify();
    } else {
      s.glRetries = GL_RETRIES + 1;
    }
  }
  return s.gl;
}

/**
 * The photo on the GPU, straightened for the current corners and cleaned up for the current
 * settings (each worked out again only when it changes).
 */
export async function ensureResult(s: Session, setStatus: (text: string | null) => void): Promise<UnwarpPlan> {
  if (!state.fileData) throw new Error("No photo");
  const gl = ensureGl(s);
  if (!gl) throw new Error("No WebGL");
  if (!gl.photoSize || !s.natural) {
    setStatus(t("ImageImport.straightening"));
    await afterPaint();
    const img = await loadImage(state.fileData as Blob);
    s.natural ??= turnedSize(s.turns, img.naturalWidth, img.naturalHeight);
    if (!gl.photoSize) gl.setPhoto(img);
  }
  await ensureCalibration(s);
  const size = turnedSize(s.turns, gl.photoSize!.width, gl.photoSize!.height);
  const key = JSON.stringify({ calibration: s.calibration, size, maxSide: gl.maxSide });
  if (!s.plan || s.planKey !== key) {
    s.plan = planUnwarp(s.calibration, size.width, size.height, gl.maxSide);
    s.planKey = key;
  }
  gl.straighten(s.plan, s.turns);
  gl.clean(s.enhance, s.plan);
  return s.plan;
}
