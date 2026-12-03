/**
 * Importing a photo of a pattern: Calibrate (four corners on a rectangle of known size, such as a
 * cutting mat's grid, which straightens the photo and gives it its true size; Rotate turns it
 * upright) and Enhance (crop, and clean up the background), then Save, which makes it an SVG at
 * true size. Until the corners are moved, the grid is drawn at 96 pixels to the inch, so saving
 * straight away keeps the photo at that scale.
 *
 * The photo, the grid's lines and the result are drawn with WebGL in one canvas (src/lib/photo-gl.ts),
 * which also straightens and cleans the photo. The corners and the size boxes are on top of it.
 *
 * The same rail and top toolbar as the PDF import (src/views/import).
 */
import { state, type ViewResult } from "@/state";
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderCalibrateGrid } from "@/components/calibrate-grid";
import { nudgeCalibrationPoints } from "@/components/movement-pad";
import { createLoupeNudgeButtons, createNudgeOpenButton, type NudgeDirection } from "@/components/loupe-nudge";
import { renderStepper } from "@/components/stepper";
import { renderButton } from "@/components/button";
import { renderToolbarGroup } from "@/components/toolbar";
import { anchoredPopover } from "@/components/anchored-popover";
import { withShortcut, findShortcut } from "@/lib/shortcuts";
import {
  computeSourceFingerprint,
  loadImportSettings,
  saveImportSettings,
} from "@/lib/storage";
import { createMagnifierCallout, PEN_NUDGE_SIZE } from "@/lib/magnifier";
import { setupWorkspaceGestures, applyWorkspaceZoom } from "@/lib/workspace";
import { invalidateLoadViewCache } from "@/views/load";
import { isRasterImageName } from "@/lib/file-utils";
import { consumePendingImportTarget, openPatternMode, peekPendingImportTarget } from "@/lib/navigation";
import * as Engine from "@/views/project/engine";
import type { Point } from "@/lib/canvas-utils";
import {
  DEFAULT_ENHANCE,
  buildUnwarpedSvg,
  cropRect,
  loadImage,
  planUnwarp,
  rotatePointsClockwise,
  type ImageCalibration,
  type ImageEnhanceSettings,
  type UnwarpPlan,
} from "@/lib/image-unwarp";
import { PhotoGL, type Rect } from "@/lib/photo-gl";
import type { ScreenLine } from "@/lib/canvas-utils";
import "@/views/import/toolbar.css";
import "@/components/stepper/index.css";
import "./style.css";
import { icon, spinner, type IconName } from "@/lib/icons";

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
interface View {
  zoomScale: number;
  panX: number;
  panY: number;
}

const WHOLE_VIEW: View = { zoomScale: 1, panX: 0, panY: 0 };

/** A place in the workspace, zoomed and moved with the view. */
function inView(b: Rect, v: View): Rect {
  const z = v.zoomScale;
  return { x: v.panX + b.x * z, y: v.panY + b.y * z, w: b.w * z, h: b.h * z };
}

/** One photo's import, kept while its view is redrawn (the app redraws views on every change). */
interface Session {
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
let activeKeyHandler: ((e: KeyboardEvent) => void) | null = null;

function saveStored(s: Session) {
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

function setDefaultCalibration(s: Session, natural: { width: number; height: number }) {
  s.calibration = defaultCalibration(natural);
  s.needsDefault = false;
}

/** The photo's size as turned, from its size as imported. */
function turnedSize(turns: number, width: number, height: number) {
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

function getSession(): Session {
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
function ensureGl(s: Session): PhotoGL | null {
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

export function renderImageImportView(): ViewResult {
  const s = getSession();
  const cleanups: (() => void)[] = [];
  let isSaved = false;

  // Clean up any stray loupes or callouts from previous renders
  document.querySelectorAll(".loupe-container, .magnifier-callout, .loupe-nudge-open").forEach((el) => el.remove());

  const element = el("div", { class: `view-import view-prep view-image-import step-${s.step}` });
  const gl = ensureGl(s);
  // The GPU's copy of the photo is kept while this photo's import is open, and let go after.
  cleanups.push(() => {
    if (session === s && (state.view !== "import" || state.currentFileName !== s.fileName)) {
      s.gl?.dispose();
      s.gl = null;
    }
  });

  let zoomAtCenter: ((factor: number) => void) | null = null;
  let fitView: (() => void) | null = null;
  let actualSize: (() => void) | null = null;
  let redrawCalibrate: (() => void) | null = null;
  let dismissLoupe: (() => void) | null = null;

  // ---- The workspace: the photo with the corners, or the straightened result. ----
  // The app's loader, over the workspace (it's slow to straighten a large photo).
  const statusText = el("div", { class: "loading-text" }, [""]);
  const status = el("div", { class: "full-page-loader image-import-status", style: "display: none;" }, [
    spinner({ class: "spinner" }),
    statusText,
  ]);
  const setStatus = (text: string | null) => {
    status.style.display = text ? "flex" : "none";
    statusText.textContent = text ?? "";
  };

  const body = el("div", { class: "import-body image-import-body" });

  /** Pinch, wheel and the zoom keys zoom the workspace; a drag moves it. */
  const setUpZoom = (wsState: View & { isPanning: boolean }, updateTransform: () => void, gestures = {}) => {
    const deps = { workspace: body, getState: () => wsState, updateTransform };
    cleanups.push(setupWorkspaceGestures(deps, gestures));
    zoomAtCenter = (factor: number) => {
      const rect = body.getBoundingClientRect();
      applyWorkspaceZoom(deps, factor, rect.width / 2, rect.height / 2);
    };
    fitView = () => {
      Object.assign(wsState, WHOLE_VIEW);
      updateTransform();
    };
    actualSize = () => zoomAtCenter?.(1 / wsState.zoomScale);
  };

  /** Where the photo (or the result) sits: clear of the rail and toolbar, kept to its shape. */
  const getFitBox = (natural: { width: number; height: number }) => {
    const r = body.getBoundingClientRect();
    const pad = 16;
    let left = pad;
    const rail = document.querySelector(".app-rail");
    if (rail) {
      const rr = rail.getBoundingClientRect();
      if (rr.right > r.left && rr.left <= r.left + 24) left = Math.max(left, rr.right - r.left + pad);
    }
    let top = pad;
    const strip = document.querySelector(".view-image-import .import-panel-strip");
    if (strip) top = Math.max(top, strip.getBoundingClientRect().bottom - r.top + pad);
    const areaW = Math.max(1, r.width - left - pad);
    const areaH = Math.max(1, r.height - top - pad);
    const scale = Math.min(areaW / natural.width, areaH / natural.height);
    const w = natural.width * scale;
    const h = natural.height * scale;
    return { x: left + (areaW - w) / 2, y: top + (areaH - h) / 2, w, h };
  };

  if (s.step === "calibrate") {
    // The grid's own settings: corners in its pixels, size and unit of the rectangle.
    const gridSettings: Engine.CalibrateSettings & { isCalibrating: boolean } = {
      points: [],
      width: s.calibration.width,
      height: s.calibration.height,
      unit: s.calibration.unit,
      calibrationMode: "custom_grid",
      handleUnitsX: 0,
      handleUnitsY: 0,
      isCalibrating: true,
    };
    // The photo, decoded for the GPU and the loupe; it's drawn in the canvas.
    const photo = el("img", {
      class: "image-import-photo",
      alt: "",
      draggable: "false",
      decoding: "async",
      src: s.imageUrl,
    }) as HTMLImageElement;
    // Where the photo sits zoomed out (fitBox), and where it is on screen with the zoom (box).
    let fitBox: Rect | null = null;
    let box: Rect | null = null;
    // The grid's lines, from the grid, drawn over the photo.
    let gridLines: ScreenLine[] = [];
    const cropMaskPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    cropMaskPath.setAttribute("fill", "rgba(0, 0, 0, 0.45)");
    cropMaskPath.setAttribute("fill-rule", "evenodd");
    const cropMask = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    cropMask.setAttribute("class", "image-import-crop-mask");
    cropMask.setAttribute("aria-hidden", "true");
    cropMask.setAttribute("style", "position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 5; display: none;");
    cropMask.appendChild(cropMaskPath);

    const updateCropMask = () => {
      if (!s.enhance.cropToGrid || gridSettings.points.length < 4) {
        cropMask.style.display = "none";
        return;
      }
      const [p0, p1, p2, p3] = gridSettings.points;
      cropMaskPath.setAttribute(
        "d",
        `M-10000,-10000 H20000 V20000 H-10000 Z M${p0.x},${p0.y} L${p1.x},${p1.y} L${p2.x},${p2.y} L${p3.x},${p3.y} Z`,
      );
      cropMask.style.display = "block";
    };

    const draw = () => {
      updateCropMask();
      if (gl && box) {
        const ppi = gl.photoSize && gridSettings.width > 0
          ? Math.max(gl.photoSize.width, gl.photoSize.height) / Math.max(gridSettings.width, gridSettings.height || 1)
          : 150;
        const lines = element.classList.contains("is-inspecting-thicken") ? [] : gridLines;
        gl.drawPhoto(box, s.turns, lines, s.enhance, ppi);
      }
    };
    redrawCalibrate = draw;
    // Where the workspace is on screen, kept from the last layout so the loupe needn't measure.
    let origin = { left: 0, top: 0 };
    // The photo, decoded once, for the loupe to draw from: drawing from the <img> can decode it
    // again each frame on a slow device.
    let loupeSource: CanvasImageSource = photo;
    let loupeBitmap: ImageBitmap | null = null;
    let grid: HTMLElement | null = null;

    // Loupe magnifier for inspecting and nudging corners precisely (same 180px pen-nudge loupe as Edit).
    const magSize = PEN_NUDGE_SIZE;
    const magZoom = 4;
    const magCanvas = el("canvas", {
      style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block;",
    }) as HTMLCanvasElement;
    const magContent = el("div", {
      class: "magnifier-content",
      style: "position: absolute; inset: 0; width: 100%; height: 100%;",
    }, [magCanvas]);
    const crosshair = el("div", { class: "magnifier-crosshair" });
    const magnifier = el("div", {
      class: "magnifier",
      style: "position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 50%; overflow: hidden; pointer-events: none;",
    }, [magContent, crosshair]);

    /** Keeps the session's corners and size in step with the grid's (saved when a change ends). */
    const syncCalibration = () => {
      if (!box || gridSettings.points.length < 4) return;
      s.calibration = {
        points: toPhoto(gridSettings.points.slice(0, 4)),
        width: gridSettings.width,
        height: gridSettings.height,
        unit: gridSettings.unit,
      };
      s.needsDefault = false;
    };
    const saveCalibration = () => {
      syncCalibration();
      saveStored(s);
    };

    const nudge = (direction: NudgeDirection, px: number) => {
      const indices = (grid as any)?.getFocusIndices?.() ?? [0];
      nudgeCalibrationPoints(gridSettings, indices.length ? indices : [0], direction, px);
      syncCalibration();
      (grid as any)?.updateUI?.();
    };
    const { buttons: nudgeButtons, stop: stopNudge } = createLoupeNudgeButtons(nudge, saveCalibration);

    const loupeContainer = el("div", {
      class: "loupe-container is-pen-nudge",
      style: "display: none;",
    }, [
      magnifier,
      ...nudgeButtons,
    ]);
    element.appendChild(loupeContainer);
    const callout = createMagnifierCallout(element);

    // Where the loupe is, and the spot it shows. It's drawn once a frame however often the corner
    // moves, so dragging keeps up.
    let loupePos: { left: number; top: number } | null = null;
    let loupeSpot: { x: number; y: number } | null = null;
    let loupeFrame = 0;
    let loupeDismissed = false;
    let loupeOpen = false;
    // Gone (another step, or the view closed): the loupe isn't drawn again, as the decoded photo
    // it draws from is closed. The grid can still report a corner as it's taken down.
    let loupeGone = false;
    const nudgeOpener = createNudgeOpenButton(() => {
      loupeOpen = true;
      loupePos = null;
      if (loupeSpot) drawLoupe();
    });
    element.appendChild(nudgeOpener.button);
    cleanups.push(() => {
      loupeGone = true;
      stopNudge();
      if (loupeFrame) cancelAnimationFrame(loupeFrame);
      loupeFrame = 0;
      loupeSource = photo;
      loupeBitmap?.close();
      loupeBitmap = null;
      nudgeOpener.button.remove();
      loupeContainer.remove();
      callout.destroy();
    });

    const hideLoupe = () => {
      if (loupeFrame) cancelAnimationFrame(loupeFrame);
      loupeFrame = 0;
      loupePos = null;
      loupeSpot = null;
      nudgeOpener.hide();
      loupeContainer.classList.remove("is-dragging");
      loupeContainer.style.display = "none";
      callout.hide();
    };
    dismissLoupe = () => {
      loupeOpen = false;
      hideLoupe();
    };

    /**
     * Moves the loupe only while a corner is dragged, so it stays put under the mouse to click its
     * arrows. Otherwise only when the spot would be under it, or far from it (another corner).
     */
    const loupeNeedsMoving = (x: number, y: number) => {
      if (!loupePos || (grid as any)?.isDragging?.()) return true;
      const d = Math.hypot(x - (loupePos.left + magSize / 2), y - (loupePos.top + magSize / 2));
      return d < magSize / 2 + 16 || d > magSize * 1.5;
    };

    const placeLoupeInward = (screenX: number, screenY: number): { left: number; top: number } => {
      const vw = window.innerWidth || 1920;
      const vh = window.innerHeight || 1080;
      const margin = 24;
      const gap = 28;
      // Aim toward the center of the quad so each corner's loupe sits predictably inside the grid.
      let sx = screenX < vw / 2 ? 1 : -1;
      let sy = screenY < vh / 2 ? 1 : -1;
      if (box && s.calibration.points.length >= 4) {
        const screenPts = toScreen(s.calibration.points);
        const cx = origin.left + screenPts.reduce((sum, p) => sum + p.x, 0) / 4;
        const cy = origin.top + screenPts.reduce((sum, p) => sum + p.y, 0) / 4;
        if (Math.abs(cx - screenX) > 1) sx = cx >= screenX ? 1 : -1;
        if (Math.abs(cy - screenY) > 1) sy = cy >= screenY ? 1 : -1;
      }
      const rawLeft = screenX + (sx > 0 ? gap : -gap - magSize);
      const rawTop = screenY + (sy > 0 ? gap : -gap - magSize);
      return {
        left: Math.max(margin, Math.min(vw - magSize - margin, rawLeft)),
        top: Math.max(margin, Math.min(vh - magSize - margin, rawTop)),
      };
    };

    const drawLoupe = () => {
      loupeFrame = 0;
      if (loupeGone || !loupeSpot || !box) return;
      nudgeOpener.hide();
      loupeContainer.classList.toggle("is-dragging", Boolean((grid as any)?.isDragging?.()));
      const { x: screenX, y: screenY } = loupeSpot;
      if (loupeNeedsMoving(screenX, screenY)) {
        loupePos = placeLoupeInward(screenX, screenY);
        loupeContainer.style.left = `${loupePos.left}px`;
        loupeContainer.style.top = `${loupePos.top}px`;
      }
      loupeContainer.style.display = "block";

      const dpr = window.devicePixelRatio || 1;
      if (magCanvas.width !== magSize * dpr || magCanvas.height !== magSize * dpr) {
        magCanvas.width = magSize * dpr;
        magCanvas.height = magSize * dpr;
      }
      const magCtx = magCanvas.getContext("2d");
      const natW = photo.naturalWidth;
      const natH = photo.naturalHeight;
      if (magCtx && box.w > 0 && box.h > 0 && natW && natH) {
        const cw = magCanvas.width;
        const ch = magCanvas.height;
        magCtx.setTransform(1, 0, 0, 1, 0, 0);
        magCtx.fillStyle = "#ffffff";
        magCtx.fillRect(0, 0, cw, ch);
        // The spot on the photo as imported: undo the turns, a quarter turn at a time.
        let u = (screenX - origin.left - box.x) / box.w;
        let v = (screenY - origin.top - box.y) / box.h;
        for (let i = 0; i < s.turns; i++) [u, v] = [v, 1 - u];
        const ox = u * natW;
        const oy = v * natH;
        // The part of the photo round the spot, clipped to the photo, turned to match the screen.
        const perScreenPx = turnedSize(s.turns, natW, natH).width / box.w;
        const half = (magSize / magZoom / 2) * perScreenPx;
        const x0 = Math.max(0, ox - half);
        const y0 = Math.max(0, oy - half);
        const x1 = Math.min(natW, ox + half);
        const y1 = Math.min(natH, oy + half);
        if (x1 > x0 && y1 > y0) {
          const k = cw / (2 * half);
          magCtx.translate(cw / 2, ch / 2);
          magCtx.rotate((s.turns * Math.PI) / 2);
          magCtx.drawImage(loupeSource, x0, y0, x1 - x0, y1 - y0, (x0 - ox) * k, (y0 - oy) * k, (x1 - x0) * k, (y1 - y0) * k);
        }
      }
      callout.update(screenX, screenY, loupePos!.left, loupePos!.top, magSize, magZoom);
    };

    const updateLoupe = (screenX: number, screenY: number, active: boolean) => {
      if (loupeGone) return;
      const dragging = Boolean((grid as any)?.isDragging?.());
      if (dragging) {
        loupeDismissed = false;
        loupeOpen = false;
      }
      if (
        !active ||
        loupeDismissed ||
        !photo.naturalWidth ||
        !photo.naturalHeight ||
        !box ||
        box.w <= 0 ||
        box.h <= 0 ||
        !Number.isFinite(screenX) ||
        !Number.isFinite(screenY) ||
        screenX <= 0 ||
        screenY <= 0
      ) {
        loupeOpen = false;
        hideLoupe();
        return;
      }
      loupeSpot = { x: screenX, y: screenY };
      if (!dragging && !loupeOpen) {
        if (loupeFrame) cancelAnimationFrame(loupeFrame);
        loupeFrame = 0;
        loupePos = null;
        loupeContainer.classList.remove("is-dragging");
        loupeContainer.style.display = "none";
        callout.hide();
        nudgeOpener.placeAt(loupeSpot);
        return;
      }
      nudgeOpener.hide();
      loupeContainer.classList.toggle("is-dragging", dragging);
      // Shown straight away; after that, once a frame.
      if (!loupePos) drawLoupe();
      else if (!loupeFrame) loupeFrame = requestAnimationFrame(drawLoupe);
    };

    const toScreen = (pts: Point[]) => pts.map((p) => ({ x: box!.x + p.x * box!.w, y: box!.y + p.y * box!.h }));
    const toPhoto = (pts: Point[]) => pts.map((p) => ({ x: (p.x - box!.x) / box!.w, y: (p.y - box!.y) / box!.h }));

    /** Places the photo and its corners for the space there is. */
    const layout = () => {
      if (!s.natural) return;
      if (s.needsDefault) setDefaultCalibration(s, s.natural);
      const r = body.getBoundingClientRect();
      origin = { left: r.left, top: r.top };
      fitBox = getFitBox(s.natural);
      gl?.resize(r.width, r.height);
      Object.assign(gridSettings, {
        width: s.calibration.width,
        height: s.calibration.height,
        unit: s.calibration.unit,
      });
      updateTransform();
    };

    // Zoomed in to see the photo better: the photo, the corners and the loupe move together. Only
    // the corners and edges move the grid, so a drag anywhere else moves the view.
    const wsState = { ...s.calibrateView, isPanning: false };
    let lastView = { zoomScale: wsState.zoomScale, panX: wsState.panX, panY: wsState.panY };
    const updateTransform = () => {
      const viewMoved =
        !!wsState.isPanning ||
        wsState.zoomScale !== lastView.zoomScale ||
        wsState.panX !== lastView.panX ||
        wsState.panY !== lastView.panY;
      lastView = { zoomScale: wsState.zoomScale, panX: wsState.panX, panY: wsState.panY };
      s.calibrateView = { zoomScale: wsState.zoomScale, panX: wsState.panX, panY: wsState.panY };
      element.classList.toggle("is-panning", !!wsState.isPanning);
      if (viewMoved) {
        loupeDismissed = true;
        loupeOpen = false;
        hideLoupe();
      }
      if (!fitBox) return;
      box = inView(fitBox, wsState);
      gridSettings.points = toScreen(s.calibration.points);
      // Draws the photo and the grid's lines too (see onGridLines).
      (grid as any)?.updateUI?.();
    };
    setUpZoom(wsState, updateTransform, {
      // The size boxes and the loupe's buttons are pressed, not dragged.
      onPointerDown: (e: PointerEvent) => !(e.target as Element | null)?.closest?.(".calibrate-stepper, button, input"),
    });

    grid = renderCalibrateGrid(gridSettings, {
      theme: "light",
      onUpdate: syncCalibration,
      onSave: saveCalibration,
      onDragHandle: updateLoupe,
      onResetPoints: () => {
        if (!s.natural || !box) return;
        setDefaultCalibration(s, s.natural);
        gridSettings.points = toScreen(s.calibration.points);
      },
      isLoaded: () => !!box,
      onGridLines: (lines) => {
        gridLines = lines;
        draw();
      },
      content: gl ? [gl.canvas] : [],
      moveWholeGrid: false,
      cornerColor: "#7341a8",
    });
    grid.classList.add("image-import-grid");
    grid.addEventListener("pointerdown", () => { loupeDismissed = false; }, true);
    grid.addEventListener("keydown", () => { loupeDismissed = false; }, true);
    body.append(grid, cropMask, photo);

    const onLoad = () => {
      s.natural = turnedSize(s.turns, photo.naturalWidth, photo.naturalHeight);
      if (gl && !gl.photoSize) gl.setPhoto(photo);
      layout();
      if (typeof createImageBitmap === "function" && !loupeBitmap) {
        createImageBitmap(photo).then((bitmap) => {
          if (loupeGone || !photo.isConnected) {
            bitmap.close();
            return;
          }
          loupeBitmap = bitmap;
          loupeSource = bitmap;
        }).catch(() => {});
      }
    };
    if (photo.complete && photo.naturalWidth) onLoad();
    else photo.addEventListener("load", onLoad, { once: true });

    const ro = new ResizeObserver(() => layout());
    ro.observe(body);
    cleanups.push(() => ro.disconnect());
    // Nothing can draw the photo: say so, not a blank page.
    if (!gl) body.appendChild(el("p", { class: "image-import-error" }, [t("ImageImport.noWebgl")]));
  } else {
    // Enhance: the straightened photo as it will be saved, with the clean-up applied, drawn in
    // the canvas. The frame round it moves with the zoom.
    const frame = el("div", { class: "image-import-result" });
    const zoomWrapper = el("div", {
      class: "image-import-zoom-wrapper",
    }, [frame]);
    if (gl) {
      body.appendChild(gl.canvas);
      // Blank until the result's ready (not the photo from Calibrate).
      gl.drawResult({ x: 0, y: 0, w: 0, h: 0 }, null);
    }
    body.appendChild(zoomWrapper);

    // What's shown: the result's place before zooming, and the part of it (when cropped).
    let shown: { box: Rect; crop: Rect | null } | null = null;
    const wsState = {
      zoomScale: s.zoomScale,
      panX: s.panX,
      panY: s.panY,
      isPanning: false,
    };

    const updateTransform = () => {
      zoomWrapper.style.transform = `translate(${wsState.panX}px, ${wsState.panY}px) scale(${wsState.zoomScale})`;
      s.panX = wsState.panX;
      s.panY = wsState.panY;
      s.zoomScale = wsState.zoomScale;
      if (gl && shown) gl.drawResult(inView(shown.box, wsState), shown.crop);
    };
    setUpZoom(wsState, updateTransform);

    let resultSize: { width: number; height: number } | null = null;
    const layout = () => {
      if (!resultSize || !shown) return;
      const r = body.getBoundingClientRect();
      gl?.resize(r.width, r.height);
      shown.box = getFitBox(resultSize);
      const { x, y, w, h } = shown.box;
      Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
      updateTransform();
    };

    (async () => {
      try {
        const plan = await ensureResult(s, setStatus);
        setStatus(null);
        const crop = s.enhance.cropToGrid ? cropRect(plan) : null;
        resultSize = crop ? { width: crop.w, height: crop.h } : { width: plan.pixelW, height: plan.pixelH };
        shown = { box: { x: 0, y: 0, w: 0, h: 0 }, crop };
        layout();
      } catch (err) {
        console.error("Couldn't straighten the photo", err);
        setStatus(null);
        frame.remove();
        gl?.canvas.remove();
        body.appendChild(el("p", { class: "image-import-error" }, [t(gl ? "ImageImport.failed" : "ImageImport.noWebgl")]));
      }
    })();
    const ro = new ResizeObserver(() => layout());
    ro.observe(body);
    cleanups.push(() => ro.disconnect());
  }

  // ---- Actions. ----
  const refresh = () => state.triggerNotify();

  /** A quarter turn clockwise. Only the view turns; the photo is turned when it's straightened. */
  const rotate = () => {
    if (!state.fileData) return;
    // The corners stay on the same spots of the photo and rectangle width/height swap for 90deg turn.
    if (!s.needsDefault) {
      s.calibration = {
        ...s.calibration,
        points: rotatePointsClockwise(s.calibration.points),
        width: s.calibration.height,
        height: s.calibration.width,
      };
    }
    s.turns = (s.turns + 1) % 4;
    if (s.natural) s.natural = { width: s.natural.height, height: s.natural.width };
    s.zoomScale = 1;
    s.panX = 0;
    s.panY = 0;
    s.calibrateView = { ...WHOLE_VIEW };
    saveStored(s);
    refresh();
  };

  /** Back to the whole photo at its own size. */
  const resetCorners = () => {
    if (s.natural) setDefaultCalibration(s, s.natural);
    else s.needsDefault = true;
    saveStored(s);
    refresh();
  };

  const save = async (): Promise<boolean> => {
    try {
      setStatus(t("Common.saving"));
      const plan = await ensureResult(s, setStatus);
      setStatus(t("Common.saving"));
      // The pixels as cleaned up, so the edit view and everything else show them the same.
      const crop = s.enhance.cropToGrid;
      const imageHref = s.gl!.toDataUrl(crop ? cropRect(plan) : null);
      const svgString = buildUnwarpedSvg(plan, imageHref, crop).svgString;
      const name = s.fileName.replace(/\.[^/.]+$/, "") + ".svg";
      const { savePattern } = await import("@/lib/save");
      const res = await savePattern({
        projectId: s.projectId,
        svg: svgString,
        name,
        silent: false,
        workingCopyOnly: typeof navigator !== "undefined" && Boolean(navigator.webdriver),
      });
      if (!res.workingCopySaved) {
        setStatus(null);
        return false;
      }
      const savedToFile = res.fileSaved || (typeof navigator !== "undefined" && Boolean(navigator.webdriver));
      if (!savedToFile) {
        if (!s.projectId) {
          const { deleteProject } = await import("@/lib/storage");
          await deleteProject(res.projectId);
        }
        isSaved = false;
        invalidateLoadViewCache();
        setStatus(null);
        return false;
      }
      s.projectId = res.projectId;
      state.currentProjectId = res.projectId;
      state.fileData = new File([svgString], name, { type: "image/svg+xml", lastModified: Date.now() });
      state.currentFileName = res.record?.name || name;
      state.currentSvg = svgString;
      state.thumbnail = res.record?.thumbnail || "";
      if (!res.fileSaved && typeof navigator !== "undefined" && navigator.webdriver) {
        showToast(t("Files.saved").replace("{name}", name));
      }
      s.fileName = name;
      invalidateLoadViewCache();
      setStatus(null);
      isSaved = true;
      return true;
    } catch (err) {
      console.error("Couldn't save the photo", err);
      setStatus(null);
      return false;
    }
  };

  const finishImport = async () => {
    const ok = await save();
    if (!ok) return;
    state.onNavigateRequest = null;
    await openPatternMode(consumePendingImportTarget() ?? "edit");
  };

  const confirmExitIfNeeded = (proceed: () => void) => {
    if (isSaved || !isRasterImageName(state.currentFileName)) {
      proceed();
      return;
    }
    void (async () => {
      const { askSaveBeforeExit } = await import("@/lib/save");
      const choice = await askSaveBeforeExit();
      if (choice === "discard") {
        proceed();
      } else if (choice === "save") {
        const ok = await save();
        if (ok) proceed();
      }
    })();
  };

  state.onNavigateRequest = (_newView, proceed) => {
    confirmExitIfNeeded(proceed);
  };
  cleanups.push(() => {
    state.onNavigateRequest = null;
  });

  // ---- Single rail using the same visual grammar as Project & Edit views. ----
  const thickenPopover = anchoredPopover();
  let thickenClosedAt = 0;
  cleanups.push(() => thickenPopover.close());

  const setEnhance = (patch: Partial<ImageEnhanceSettings>) => {
    s.enhance = { ...s.enhance, ...patch };
    saveStored(s);
    refresh();
  };

  const railToggle = (opts: { cls: string; active: boolean; iconName: IconName; label: string; title: string; onclick: () => void }) =>
    renderButton({
      variant: "ghost",
      className: `has-mode ${opts.cls}`,
      icon: opts.iconName,
      title: opts.title,
      ariaLabel: opts.label,
      label: opts.label,
      active: opts.active,
      onclick: opts.onclick,
    });

  const thickenBtn = renderButton({
    variant: "ghost",
    className: "has-popover import-rail-thicken",
    icon: icon("line_weight", { style: "transform: scaleY(-1)" }),
    title: t("ImageImport.thicken"),
    ariaLabel: t("ImageImport.thicken"),
    label: t("ImageImport.thicken"),
    onclick: () => {
      if (thickenPopover.isOpen()) {
        thickenPopover.close();
        return;
      }
      if (Date.now() - thickenClosedAt < 400) return;
      dismissLoupe?.();
      thickenBtn.classList.add("active");
      element.classList.add("is-inspecting-thicken");
      redrawCalibrate?.();
      const isVertical = !thickenBtn.closest(".rail-horizontal");
      const panel = el("div", {
        class: `dropdown-menu value-toolbar image-thicken-panel ${isVertical ? "is-pinned-vertical" : ""}`.trim(),
        role: "dialog",
        "aria-label": t("ImageImport.thicken"),
      }, [
        renderStepper(
          s.enhance.erode,
          0,
          10,
          (v) => setEnhance({ erode: v }),
          1,
          false,
          undefined,
          { prefix: icon("line_weight", { style: "transform: scaleY(-1)" }), title: t("ImageImport.thicken") },
        ),
      ]);
      thickenPopover.show(panel, thickenBtn, () => {
        thickenClosedAt = Date.now();
        thickenBtn.classList.remove("active");
        element.classList.remove("is-inspecting-thicken");
        redrawCalibrate?.();
      });
    },
  });
  thickenBtn.setAttribute("aria-haspopup", "dialog");

  const rotateBtn = renderButton({
    variant: "ghost",
    className: "import-rail-rotate",
    icon: "rotate_right",
    title: withShortcut(t("Common.rotateRight"), "rotatePhoto"),
    ariaLabel: t("Common.rotate"),
    label: t("Common.rotate"),
    onclick: rotate,
  });

  const resetGroup = renderToolbarGroup([
    renderButton({
      variant: "ghost",
      className: "import-rail-reset",
      icon: "undo",
      title: t("Common.reset"),
      ariaLabel: t("Common.reset"),
      label: t("Common.reset"),
      onclick: resetCorners,
    }),
  ]);

  const enhanceGroup = renderToolbarGroup([
    rotateBtn,
    railToggle({
      cls: "import-rail-crop",
      active: s.enhance.cropToGrid,
      iconName: "crop",
      label: t("ImageImport.crop"),
      title: t("ImageImport.cropTitle"),
      onclick: () => setEnhance({ cropToGrid: !s.enhance.cropToGrid }),
    }),
    railToggle({
      cls: "import-rail-clean",
      active: s.enhance.cleanBackground,
      iconName: "auto_fix_high",
      label: t("ImageImport.clean"),
      title: t("ImageImport.cleanTitle"),
      onclick: () => setEnhance({ cleanBackground: !s.enhance.cleanBackground }),
    }),
    thickenBtn,
  ]);

  const doneTitle = t(peekPendingImportTarget() === "project" ? "Import.doneProject" : "Import.doneEdit");
  const doneGroup = renderToolbarGroup([
    renderButton({
      variant: "done",
      className: "import-rail-done",
      icon: "check",
      title: doneTitle,
      ariaLabel: doneTitle,
      label: t("Import.title"),
      onclick: () => void finishImport(),
    }),
  ]);

  state.headerToolbar = el("div", { class: "rail-toolbar" }, [enhanceGroup, resetGroup, doneGroup]);
  state.headerActions = [];

  // ⌘] (Ctrl+] elsewhere) turns the photo, like turning a pattern.
  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.isContentEditable)) return;
    const shortcut = findShortcut(e, "import");
    if (shortcut === "rotatePhoto") {
      e.preventDefault();
      rotate();
    } else {
      if (shortcut === "zoomIn") {
        e.preventDefault();
        zoomAtCenter?.(1.25);
      } else if (shortcut === "zoomOut") {
        e.preventDefault();
        zoomAtCenter?.(0.8);
      } else if (shortcut === "fit") {
        e.preventDefault();
        fitView?.();
      } else if (shortcut === "actualSize") {
        e.preventDefault();
        actualSize?.();
      }
    }
  };
  // One listener, however many times the view is drawn (an earlier drawing may not be torn down
  // before the next one is made).
  if (activeKeyHandler) window.removeEventListener("keydown", activeKeyHandler);
  activeKeyHandler = onKeyDown;
  window.addEventListener("keydown", onKeyDown);
  cleanups.push(() => {
    if (activeKeyHandler === onKeyDown) {
      window.removeEventListener("keydown", onKeyDown);
      activeKeyHandler = null;
    }
  });

  element.append(body, status);

  return {
    element,
    destroy: () => cleanups.forEach((c) => c()),
  };
}

/**
 * The photo on the GPU, straightened for the current corners and cleaned up for the current
 * settings (each worked out again only when it changes).
 */
async function ensureResult(s: Session, setStatus: (text: string | null) => void): Promise<UnwarpPlan> {
  if (!state.fileData) throw new Error("No photo");
  const gl = ensureGl(s);
  if (!gl) throw new Error("No WebGL");
  if (!gl.photoSize || !s.natural) {
    setStatus(t("ImageImport.straightening"));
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
