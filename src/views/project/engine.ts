import { state } from "@/state";
import { STORAGE_KEYS } from "@/lib/storage-keys";
export const PDF_TO_CSS_UNITS = 1; // Kept for backwards compatibility if needed, but set to 1.

export * from "@/lib/canvas-utils";
import { Point, Matrix3x3, getPerspectiveMatrix, matTranslate, matScale, matRotate, mmul, toMatrix3dString, getPointInQuad, getPerspectiveTransform, transformPoint, getNormalizedCoords } from "@/lib/canvas-utils";
import { type CalibrationContext } from "@/lib/calibration-context";

export interface Line {
  points: [Point, Point];
  distance: string;
  angle: string;
  unit: "in" | "cm";
  arrowEndIndex: number;
}

export interface Rectangle {
  x: number;
  y: number;
  w: number;
  h: number;
  unit: "in" | "cm";
}

export interface DraftingLine {
  x1: number; y1: number;
  x2: number; y2: number;
  cx?: number; cy?: number; // Optional control point for quadratic bezier curves
  unit: "in" | "cm";
  lineWeight?: number;
}

/**
 * Length of a drafted line along the line itself, in pattern units: a straight line's length,
 * or for a curved one (a quadratic Bézier through its control point) the length of the curve.
 */
export function draftingLineLength(line: DraftingLine): number {
  const { x1, y1, x2, y2 } = line;
  if (line.cx === undefined || line.cy === undefined) return Math.hypot(x2 - x1, y2 - y1);
  const { cx, cy } = line;
  // Sum of short chords; 256 is far more than enough for the gentle curves people draw.
  const N = 256;
  let len = 0, px = x1, py = y1;
  for (let i = 1; i <= N; i++) {
    const t = i / N, u = 1 - t;
    const x = u * u * x1 + 2 * u * t * cx + t * t * x2;
    const y = u * u * y1 + 2 * u * t * cy + t * t * y2;
    len += Math.hypot(x - px, y - py);
    px = x; py = y;
  }
  return len;
}

/**
 * Makes a drafted line `length` long (pattern units) by scaling it about its start, so a curve
 * keeps its shape. A zero-length line becomes a horizontal one.
 */
export function setDraftingLineLength(line: DraftingLine, length: number): void {
  const current = draftingLineLength(line);
  if (!(current > 0)) {
    line.x2 = line.x1 + length;
    line.y2 = line.y1;
    delete line.cx;
    delete line.cy;
    return;
  }
  const k = length / current;
  line.x2 = line.x1 + (line.x2 - line.x1) * k;
  line.y2 = line.y1 + (line.y2 - line.y1) * k;
  if (line.cx !== undefined && line.cy !== undefined) {
    line.cx = line.x1 + (line.cx - line.x1) * k;
    line.cy = line.y1 + (line.cy - line.y1) * k;
  }
}

export interface DraftingText {
  id: string;
  /** Where the text sits: the middle of its first line, in pattern units. */
  x: number; y: number;
  text: string;
  /** In pattern units (96 per inch). */
  fontSize: number;
  unit: "in" | "cm";
  /** Clockwise, in degrees, around (x, y). */
  rotation?: number;
}

export const DRAFTING_TEXT_FONT = "sans-serif";
export const DRAFTING_TEXT_LINE_HEIGHT = 1.2;

let measureCtx: CanvasRenderingContext2D | null | undefined;

/** Width of one line of drafted text at `fontSize`; an estimate where there's no canvas (tests). */
export function measureDraftingTextLine(text: string, fontSize: number): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    } catch {
      measureCtx = null;
    }
  }
  if (measureCtx) {
    measureCtx.font = `100px ${DRAFTING_TEXT_FONT}`;
    return (measureCtx.measureText(text).width / 100) * fontSize;
  }
  return text.length * fontSize * 0.55;
}

/**
 * The box around a drafted text in its own frame: origin at (x, y), before rotation, in
 * pattern units. Lines are centred; the first line's middle is at y = 0 and each next line
 * is DRAFTING_TEXT_LINE_HEIGHT lower (as the text is drawn and exported).
 */
export function draftingTextBox(t: DraftingText): { x0: number; y0: number; x1: number; y1: number; lines: string[] } {
  const lines = (t.text || "").split("\n");
  const fs = t.fontSize;
  const w = Math.max(fs * 0.6, ...lines.map((l) => measureDraftingTextLine(l, fs)));
  const pad = fs * 0.15;
  const half = (DRAFTING_TEXT_LINE_HEIGHT * fs) / 2;
  return {
    x0: -w / 2 - pad,
    x1: w / 2 + pad,
    y0: -half - pad,
    y1: (lines.length - 1) * DRAFTING_TEXT_LINE_HEIGHT * fs + half + pad,
    lines,
  };
}

/** Maps a point in a text's own frame (see draftingTextBox) to pattern units. */
export function draftingTextToPattern(t: DraftingText, p: { x: number; y: number }): { x: number; y: number } {
  const r = ((t.rotation || 0) * Math.PI) / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return { x: t.x + p.x * c - p.y * s, y: t.y + p.x * s + p.y * c };
}

/** The middle of a text's box, in pattern units: what it rotates and scales around. */
export function draftingTextCenter(t: DraftingText): { x: number; y: number } {
  const b = draftingTextBox(t);
  return draftingTextToPattern(t, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
}

/** Sets a text's rotation or font size while keeping its box's middle where it is. */
export function transformDraftingTextAboutCenter(t: DraftingText, change: { rotation?: number; fontSize?: number }) {
  const c = draftingTextCenter(t);
  if (change.rotation !== undefined) t.rotation = ((change.rotation % 360) + 360) % 360;
  if (change.fontSize !== undefined) t.fontSize = change.fontSize;
  const b = draftingTextBox(t);
  const off = draftingTextToPattern({ ...t, x: 0, y: 0 }, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
  t.x = c.x - off.x;
  t.y = c.y - off.y;
}

export interface CalibrateSettings {
  points: Point[];
  width: number;
  height: number;
  unit: "in" | "cm";
  calibrationMode: "2in" | "5cm" | "custom_marker" | "custom_grid";
  handleUnitsX: number;
  handleUnitsY: number;
  showMovement?: boolean;
  moveAmount?: string;
  moveUnit?: "in" | "cm";
}

export interface ProjectSettings extends CalibrateSettings {
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  zoom: number;
  panX: number;
  panY: number;
  lineWeight: number;
  isCalibrating: boolean;
  isMagnifying: boolean;
  showLineSettings: boolean;
  showLayers: boolean;
  activePointIndex: number | null;
  showGrid: boolean;
  showBorder: boolean;
  showPaper: boolean;
  showFlipLines: boolean;
  showWrongSide: boolean;
  isZoomedOut: boolean;

  // Saved view for zoom-out mode
  savedZoom: number;
  savedPanX: number;
  savedPanY: number;

  // Guidelines properties
  showGuideline: boolean;
  lines: Line[];
  selectedLineIndex: number;
  isDrawing: boolean;
  isWaitingToDrawNewLine: boolean;
  isMirroring?: boolean;
  mirrorSide?: "left" | "right";
  mirroredLineIndex?: number;

  patternScale: number;
  savedCalibrationContext: CalibrationContext | null;
  showScaleMenu: boolean;

  // Drafting properties
  showDraftingToolbar: boolean;
  draftingMode: "none" | "rectangle" | "line" | "text";
  rectangles: Rectangle[];
  selectedRectangleIndex: number;
  isWaitingToDrawNewRectangle: boolean;
  draftingLines: DraftingLine[];
  draftingTexts: DraftingText[];
  selectedDraftingLineIndex: number;
  selectedDraftingTextIndex: number;
  textModalState: {
    isOpen: boolean;
    text: string;
    x: number;
    y: number;
    textId?: string;
  };
}

export const session = {
  isScaleWarningDismissed: false
};

export function isTouchScreenDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "ontouchstart" in window ||
    (navigator.maxTouchPoints != null && navigator.maxTouchPoints > 0) ||
    (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches)
  );
}

export const settings: ProjectSettings = {
  // Calibration Defaults
  width: 24,
  height: 18,
  points: [],
  unit: "in",
  calibrationMode: "custom_grid",
  handleUnitsX: 2,
  handleUnitsY: 2,
  showMovement: isTouchScreenDevice(),
  moveAmount: "1/8",

  // Projection Defaults
  rotation: 0,
  flipH: false,
  flipV: false,
  zoom: 1,
  panX: 0,
  panY: 0,
  lineWeight: 1,
  isCalibrating: true,
  isMagnifying: false,
  showLineSettings: false,
  showLayers: false,
  activePointIndex: null,
  showGrid: false,
  showBorder: false,
  showPaper: false,
  showFlipLines: false,
  showWrongSide: true,
  isZoomedOut: false,

  savedZoom: 1,
  savedPanX: 0,
  savedPanY: 0,

  // Guidelines Defaults
  showGuideline: false,
  lines: [],
  selectedLineIndex: -1,
  isDrawing: false,
  isWaitingToDrawNewLine: false,
  isMirroring: false,
  mirrorSide: "left",
  mirroredLineIndex: -1,

  patternScale: 100,
  savedCalibrationContext: null,
  showScaleMenu: false,

  showDraftingToolbar: false,
  draftingMode: "none",
  rectangles: [],
  selectedRectangleIndex: -1,
  isWaitingToDrawNewRectangle: false,
  draftingLines: [],
  draftingTexts: [],
  selectedDraftingLineIndex: -1,
  selectedDraftingTextIndex: -1,
  textModalState: { isOpen: false, text: "", x: 0, y: 0 },
};

function stripPatternSpecificFields(obj: any) {
  if (!obj || typeof obj !== "object") return;
  delete obj.isCalibrating;
  delete obj.patternScale;
  delete obj.savedCalibrationContext;
  delete obj.isZoomedOut;
  delete obj.lineWeight;
  delete obj.lines;
  delete obj.rectangles;
  delete obj.draftingLines;
  delete obj.draftingTexts;
  delete obj.rotation;
  delete obj.flipH;
  delete obj.flipV;
  delete obj.zoom;
  delete obj.panX;
  delete obj.panY;
  delete obj.selectedLineIndex;
  delete obj.selectedRectangleIndex;
  delete obj.selectedDraftingLineIndex;
  delete obj.selectedDraftingTextIndex;
  delete obj.showDraftingToolbar;
  delete obj.draftingMode;
  delete obj.isWaitingToDrawNewRectangle;
  delete obj.isWaitingToDrawNewLine;
  delete obj.isDrawing;
  delete obj.textModalState;
}

const initialLocal = localStorage.getItem(STORAGE_KEYS.PROJECT_SETTINGS);
if (initialLocal) {
  try { 
    const parsed = JSON.parse(initialLocal);
    stripPatternSpecificFields(parsed);
    if (parsed.showMovement === undefined) {
      parsed.showMovement = isTouchScreenDevice();
    }
    Object.assign(settings, parsed);
  } catch (e) {}
}

/**
 * Persists the current projection and calibration settings to localStorage and IndexedDB.
 */
export async function saveSettings() {
  // Create a copy to avoid side effects on the live settings object
  const toSave = JSON.parse(JSON.stringify(settings));
  // Remove ephemeral and pattern-specific states we don't want to persist globally
  delete toSave.showLineSettings;
  delete toSave.showGuideline;
  delete toSave.isMagnifying;
  delete toSave.showScaleMenu;
  stripPatternSpecificFields(toSave);

  localStorage.setItem(STORAGE_KEYS.PROJECT_SETTINGS, JSON.stringify(toSave));
  try {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("pattern-projector", 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("config")) req.result.createObjectStore("config");
      };
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction("config", "readwrite");
    tx.objectStore("config").put(toSave, "projector-settings");
    tx.oncomplete = () => db.close();
    tx.onerror = () => db.close();
  } catch (e) {
    console.error("Failed to save settings to IndexedDB", e);
  }

  if (state.currentFileName) {
    import("@/lib/storage").then(({ updateFileMetadata }) => {
      updateFileMetadata(state.currentFileName, {
        projectSettings: {
          rotation: settings.rotation,
          flipH: settings.flipH,
          flipV: settings.flipV,
          zoom: settings.zoom,
          panX: settings.panX,
          panY: settings.panY,
          lines: settings.lines,
          rectangles: settings.rectangles,
          draftingLines: settings.draftingLines,
          draftingTexts: settings.draftingTexts,
          lineWeight: settings.lineWeight,
        }
      });
    });
  }
}

let loadedPatternFileName: string | null = null;

export function resetPatternState() {
  loadedPatternFileName = null;
  settings.rotation = 0;
  settings.flipH = false;
  settings.flipV = false;
  settings.zoom = 1;
  settings.panX = 0;
  settings.panY = 0;
  settings.lineWeight = 1;
  settings.lines = [];
  settings.rectangles = [];
  settings.draftingLines = [];
  settings.draftingTexts = [];
  settings.patternScale = 100;
  settings.savedCalibrationContext = null;
  settings.selectedLineIndex = -1;
  settings.selectedRectangleIndex = -1;
  settings.selectedDraftingLineIndex = -1;
  settings.selectedDraftingTextIndex = -1;
  settings.showDraftingToolbar = false;
  settings.draftingMode = "none";
  settings.isWaitingToDrawNewRectangle = false;
  settings.isWaitingToDrawNewLine = false;
  settings.isDrawing = false;
  settings.textModalState = { isOpen: false, text: "", x: 0, y: 0 };
}

export async function ensurePatternSettingsLoaded(fileName: string) {
  if (loadedPatternFileName === fileName) return;
  await loadPatternSettings(fileName);
}

export async function loadPatternSettings(fileName: string) {
  loadedPatternFileName = fileName;
  session.isScaleWarningDismissed = false;
  
  const defaultLineWeight = 1;

  const { getAllRecentFiles } = await import("@/lib/storage");
  const files = await getAllRecentFiles();
  const file = files.find(f => f.name === fileName);
  
  if (file && file.metadata && (file.metadata as any).projectSettings) {
    const ps = (file.metadata as any).projectSettings;
    settings.rotation = ps.rotation ?? 0;
    settings.flipH = ps.flipH ?? false;
    settings.flipV = ps.flipV ?? false;
    settings.zoom = ps.zoom ?? 1;
    settings.panX = ps.panX ?? 0;
    settings.panY = ps.panY ?? 0;
    settings.lineWeight = ps.lineWeight ?? defaultLineWeight;
    settings.lines = ps.lines ?? [];
    settings.rectangles = ps.rectangles ?? [];
    settings.draftingLines = ps.draftingLines ?? [];
    settings.draftingTexts = ps.draftingTexts ?? [];
    settings.patternScale = 100;
    settings.isCalibrating = true;
    settings.savedCalibrationContext = null;
    settings.selectedLineIndex = -1;
    settings.selectedRectangleIndex = -1;
    settings.selectedDraftingLineIndex = -1;
    settings.selectedDraftingTextIndex = -1;
    settings.showDraftingToolbar = false;
    settings.draftingMode = "none";
    settings.isWaitingToDrawNewRectangle = false;
    settings.textModalState = { isOpen: false, text: "", x: 0, y: 0 };
  } else {
    settings.rotation = 0;
    settings.flipH = false;
    settings.flipV = false;
    settings.zoom = 1;
    settings.panX = 0;
    settings.panY = 0;
    settings.lineWeight = defaultLineWeight;
    settings.lines = [];
    settings.rectangles = [];
    settings.draftingLines = [];
    settings.draftingTexts = [];
    settings.patternScale = 100;
    settings.isCalibrating = true;
    settings.savedCalibrationContext = null;
    settings.selectedLineIndex = -1;
    settings.selectedRectangleIndex = -1;
    settings.selectedDraftingLineIndex = -1;
    settings.selectedDraftingTextIndex = -1;
    settings.showDraftingToolbar = false;
    settings.draftingMode = "none";
    settings.isWaitingToDrawNewRectangle = false;
    settings.textModalState = { isOpen: false, text: "", x: 0, y: 0 };
  }
}

export let settingsLoaded = false;
let loadSettingsPromise: Promise<void> | null = null;
export async function loadSettings() {
  if (settingsLoaded) return;
  if (loadSettingsPromise) return loadSettingsPromise;

  loadSettingsPromise = (async () => {
    const local = localStorage.getItem(STORAGE_KEYS.PROJECT_SETTINGS);
    if (local) {
      try { 
        const parsed = JSON.parse(local);
        stripPatternSpecificFields(parsed);
        if (parsed.showMovement === undefined) {
          parsed.showMovement = isTouchScreenDevice();
        }
        Object.assign(settings, parsed);
      } catch (e) {}
    }

    await new Promise<void>((resolve) => {
      const req = indexedDB.open("pattern-projector", 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("config")) req.result.createObjectStore("config");
      };
      req.onblocked = () => resolve();
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => db.close();
        if (!db.objectStoreNames.contains("config")) { db.close(); resolve(); return; }
        const tx = db.transaction("config", "readonly");
        const getReq = tx.objectStore("config").get("projector-settings");
        getReq.onsuccess = () => {
          if (getReq.result) {
            const res = getReq.result;
            stripPatternSpecificFields(res);
            delete res.isMirroring;
            delete res.mirrorSide;
            delete res.mirroredLineIndex;
            if (res.showMovement === undefined) {
              res.showMovement = isTouchScreenDevice();
            }
            Object.assign(settings, res);
          }
          settingsLoaded = true;
          db.close();
          resolve();
        };
        getReq.onerror = () => {
          db.close();
          resolve();
        };
      };
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  })();
  return loadSettingsPromise;
}

/**
 * Resets the projection view to default (centered, no rotation).
 */
export function resetSession() {
  session.isScaleWarningDismissed = false;
  settings.rotation = 0;
  settings.flipH = false;
  settings.flipV = false;
  settings.zoom = 1;
  settings.panX = 0;
  settings.panY = 0;
  settings.points = [];
  settings.isMirroring = false;
  settings.mirrorSide = "left";
  settings.mirroredLineIndex = -1;
  saveSettings();
}

/**
 * Nudges the pattern in a given direction by an amount specified in moveUnit/unit.
 * Automatically converts step delta into calibration units.
 */
export function nudgePattern(
  s: ProjectSettings,
  direction: "up" | "down" | "left" | "right",
  amount: number,
  moveUnit: "in" | "cm" = s.moveUnit || s.unit || "in"
) {
  let stepInCalUnits = amount;
  if (moveUnit === "cm" && s.unit === "in") {
    stepInCalUnits = amount / 2.54;
  } else if (moveUnit === "in" && s.unit === "cm") {
    stepInCalUnits = amount * 2.54;
  }

  if (direction === "up") s.panY = (s.panY ?? 0) - stepInCalUnits;
  else if (direction === "down") s.panY = (s.panY ?? 0) + stepInCalUnits;
  else if (direction === "left") s.panX = (s.panX ?? 0) - stepInCalUnits;
  else if (direction === "right") s.panX = (s.panX ?? 0) + stepInCalUnits;
}

/**
 * Pans the pattern by a delta (dx, dy) in moveUnit/unit.
 */
export function panPattern(
  s: ProjectSettings,
  dx: number,
  dy: number,
  moveUnit: "in" | "cm" = s.moveUnit || s.unit || "in"
) {
  let scale = 1;
  if (moveUnit === "cm" && s.unit === "in") {
    scale = 1 / 2.54;
  } else if (moveUnit === "in" && s.unit === "cm") {
    scale = 2.54;
  }
  s.panX = (s.panX ?? 0) + dx * scale;
  s.panY = (s.panY ?? 0) + dy * scale;
}



export function getProjectorMatrix3x3(s: ProjectSettings, pdfW: number, pdfH: number, includePerspective = true, extraTransform?: Matrix3x3): Matrix3x3 {
  const unitFactor = s.unit === "in" ? 1 : 2.54, matDPI = 96;
  const mcx = s.width / 2, mcy = s.height / 2;

  const calMatrix: Matrix3x3 = includePerspective ? getPerspectiveMatrix(s.points, s.width, s.height) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  
  const pxToUnits = unitFactor / matDPI;
  const pdfW_units = pdfW * pxToUnits;
  const pdfH_units = pdfH * pxToUnits;

  const T_pan = matTranslate(s.panX, s.panY);
  const T_mat_center = matTranslate(mcx, mcy);
  const S_to_units = matScale(pxToUnits, pxToUnits);
  const scale = (s.patternScale || 100) / 100;
  const S_patternScale = matScale(scale, scale);
  const S_zoom = matScale(s.zoom, s.zoom);
  const R = matRotate(s.rotation);
  const F = matScale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  // Align center of pattern to the mat center
  const T_origin = matTranslate(-pdfW_units / 2, -pdfH_units / 2);

  const patternTransform = extraTransform ? mmul(S_to_units, extraTransform) : S_to_units;

  const userMatrix = mmul(T_pan, mmul(T_mat_center, mmul(S_zoom, mmul(R, mmul(F, mmul(S_patternScale, mmul(T_origin, patternTransform)))))));
  return mmul(calMatrix, userMatrix);
}

export function getProjectorMatrix(s: ProjectSettings, pdfW: number, pdfH: number, includePerspective = true, extraTransform?: Matrix3x3): string {
  return toMatrix3dString(getProjectorMatrix3x3(s, pdfW, pdfH, includePerspective, extraTransform));
}

/**
 * Generates the CSS filter string for image erosion.
 * This now simply points to a single, dynamically updated SVG filter.
 */
export function getQualityFilter(weight: number, isMagnifying: boolean): string {
  if (isMagnifying || weight <= 0) return "none";
  return "url(#image-erode)";
}

/**
 * Generates a CSS filter string for theme-based thickening and coloring.
 */
export function getThemeFilter(recolourHex?: string): string {
  const result = ["url(#push-darks)", "contrast(1.5)"]; // These are always applied for theme
  if (recolourHex) result.push("url(#recolor)");
  return result.join(" ");
}

/**
 * The getLineFilter function is no longer needed as quality and theme filters are applied separately,
 * and line weight is handled by a direct stroke-width CSS property.
 */

/** Calculates feColorMatrix values to map black to target hex and white to black */
export function getRecolourMatrix(hex: string): string {
  const v = hex.replace("#", "");
  const n = v.length === 3 ? `${v[0]}${v[0]}${v[1]}${v[1]}${v[2]}${v[2]}` : v;
  const p = parseInt(n, 16);
  const r = ((p >> 16) & 255) / 255, g = ((p >> 8) & 255) / 255, b = (p & 255) / 255;

  return [
    `${(-r * 0.2126).toFixed(4)} ${(-r * 0.7152).toFixed(4)} ${(-r * 0.0722).toFixed(4)} 0 ${r.toFixed(4)}`,
    `${(-g * 0.2126).toFixed(4)} ${(-g * 0.7152).toFixed(4)} ${(-g * 0.0722).toFixed(4)} 0 ${g.toFixed(4)}`,
    `${(-b * 0.2126).toFixed(4)} ${(-b * 0.7152).toFixed(4)} ${(-b * 0.0722).toFixed(4)} 0 ${b.toFixed(4)}`,
    "0 0 0 1 0",
  ].join("\n");
}

export function getMatrix3d(dst: Point[], w: number, h: number): string {
  return toMatrix3dString(getPerspectiveMatrix(dst, w, h));
}

export function resetPoints(width: number, height: number, customSettings = settings) {
  const tw = customSettings.width;
  const th = customSettings.height;
  const scale = Math.min((width * 0.8) / tw, (height * 0.8) / th);
  const w = tw * scale;
  const h = th * scale;
  const ox = (width - w) / 2, oy = (height - h) / 2;

  customSettings.points = [
    { x: ox, y: oy },
    { x: ox + w, y: oy },
    { x: ox + w, y: oy + h },
    { x: ox, y: oy + h },
  ];
}

/**
 * The zoomed-out overview: the whole pattern fitted to the workspace, rotated and flipped the
 * way it is projected on the mat. `matrix` maps pattern px to workspace px; `center` is where
 * the pattern's centre lands, and offsets from it are in mat-aligned px times `fitScale`.
 */
export function getZoomedOutView(
  s: ProjectSettings,
  rect: { width: number; height: number },
  totalW: number,
  totalH: number
): { matrix: Matrix3x3; fitScale: number; center: Point } {
  const w = totalW * PDF_TO_CSS_UNITS;
  const h = totalH * PDF_TO_CSS_UNITS;
  const rad = (s.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
  // Fit the rotated pattern's bounding box.
  const boxW = cos * w + sin * h;
  const boxH = sin * w + cos * h;
  const fitScale = Math.min((rect.width - 60) / boxW, (rect.height - 160) / boxH);
  const center = { x: rect.width / 2, y: rect.height / 2 + 40 };
  const matrix = mmul(
    matTranslate(center.x, center.y),
    mmul(matScale(fitScale, fitScale),
      mmul(matRotate(s.rotation),
        mmul(matScale(s.flipH ? -1 : 1, s.flipV ? -1 : 1), matTranslate(-w / 2, -h / 2))))
  );
  return { matrix, fitScale, center };
}

export function getPatternToMatMatrix(s: ProjectSettings, pdfW: number, pdfH: number, extraTransform?: Matrix3x3): Matrix3x3 {
  const unitFactor = s.unit === "in" ? 1 : 2.54, matDPI = 96;
  const mcx = s.width / 2, mcy = s.height / 2;
  const pxToUnits = unitFactor / matDPI;
  const pdfW_units = pdfW * pxToUnits;
  const pdfH_units = pdfH * pxToUnits;

  const T_pan = matTranslate(s.panX, s.panY);
  const T_mat_center = matTranslate(mcx, mcy);
  const S_to_units = matScale(pxToUnits, pxToUnits);
  const scale = (s.patternScale || 100) / 100;
  const S_patternScale = matScale(scale, scale);
  const S_zoom = matScale(s.zoom, s.zoom);
  const R = matRotate(s.rotation);
  const F = matScale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  const T_origin = matTranslate(-pdfW_units / 2, -pdfH_units / 2);

  const patternTransform = extraTransform ? mmul(S_to_units, extraTransform) : S_to_units;
  return mmul(T_pan, mmul(T_mat_center, mmul(S_zoom, mmul(R, mmul(F, mmul(S_patternScale, mmul(T_origin, patternTransform)))))));
}

export function getMatToPatternMatrix(s: ProjectSettings, pdfW: number, pdfH: number, extraTransform?: Matrix3x3): Matrix3x3 {
  const unitFactor = s.unit === "in" ? 1 : 2.54, matDPI = 96;
  const mcx = s.width / 2, mcy = s.height / 2;
  const pxToUnits = unitFactor / matDPI;
  const pdfW_units = pdfW * pxToUnits;
  const pdfH_units = pdfH * pxToUnits;

  const invT_pan = matTranslate(-s.panX, -s.panY);
  const invT_mat_center = matTranslate(-mcx, -mcy);
  const invS_zoom = matScale(1 / s.zoom, 1 / s.zoom);
  const invR = matRotate(-s.rotation);
  const invF = matScale(s.flipH ? -1 : 1, s.flipV ? -1 : 1);
  const scale = (s.patternScale || 100) / 100;
  const invS_patternScale = matScale(1 / scale, 1 / scale);
  const invT_origin = matTranslate(pdfW_units / 2, pdfH_units / 2);
  const invS_to_units = matScale(1 / pxToUnits, 1 / pxToUnits);

  let baseMatToPattern = mmul(invS_to_units, mmul(invT_origin, mmul(invS_patternScale, mmul(invF, mmul(invR, mmul(invS_zoom, mmul(invT_mat_center, invT_pan)))))));
  if (extraTransform) {
    baseMatToPattern = mmul(extraTransform, baseMatToPattern);
  }
  return baseMatToPattern;
}

export function decomposeUserMatrix(s: ProjectSettings, U: Matrix3x3, pdfW: number, pdfH: number) {
  const unitFactor = s.unit === "in" ? 1 : 2.54, matDPI = 96;
  const mcx = s.width / 2, mcy = s.height / 2;
  const pxToUnits = unitFactor / matDPI;
  const pdfW_units = pdfW * pxToUnits;
  const pdfH_units = pdfH * pxToUnits;

  const T_origin = matTranslate(-pdfW_units / 2, -pdfH_units / 2);
  const S_to_units = matScale(pxToUnits, pxToUnits);
  const invS_to_units = matScale(1 / pxToUnits, 1 / pxToUnits);
  const invT_origin = matTranslate(pdfW_units / 2, pdfH_units / 2);
  const scale = (s.patternScale || 100) / 100;
  const invS_patternScale = matScale(1 / scale, 1 / scale);
  const invC = mmul(invS_to_units, mmul(invT_origin, invS_patternScale));

  const H = mmul(U, invC);
  const invT_mat_center = matTranslate(-mcx, -mcy);
  const V = mmul(invT_mat_center, H);

  s.panX = V[2];
  s.panY = V[5];

  const L00 = V[0], L01 = V[1];
  const L10 = V[3], L11 = V[4];

  let zoom = Math.sqrt(L00 * L00 + L10 * L10);
  if (zoom < 1e-6) zoom = 1;
  s.zoom = zoom;

  const det = L00 * L11 - L01 * L10;
  const R00 = L00 / zoom;
  const R10 = L10 / zoom;

  let rad = 0;
  if (det >= 0) {
    s.flipH = false;
    s.flipV = false;
    rad = Math.atan2(R10, R00);
  } else {
    s.flipH = true;
    s.flipV = false;
    rad = Math.atan2(-R10, -R00);
  }

  let rotation = (rad * 180) / Math.PI;
  s.rotation = (rotation % 360 + 360) % 360;
}

export function getFlipAlongLineMatrix(line: [Point, Point]): Matrix3x3 {
  const [p0, p1] = line;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const rad = Math.atan2(dy, dx);
  const deg = (rad * 180) / Math.PI;

  const T_p0 = matTranslate(p0.x, p0.y);
  const R_deg = matRotate(deg);
  const S_flip = matScale(1, -1);
  const R_neg_deg = matRotate(-deg);
  const T_neg_p0 = matTranslate(-p0.x, -p0.y);

  return mmul(T_p0, mmul(R_deg, mmul(S_flip, mmul(R_neg_deg, T_neg_p0))));
}

export function calculateLineDistance(line: Line): number {
  const [p0, p1] = line.points;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const distInPixels = Math.sqrt(dx * dx + dy * dy);
  let d = distInPixels / 96;
  if (line.unit === "cm") {
    d *= 2.54;
  }
  return d;
}

export function calculateLineAngle(line: Line, isConstrained = false): number {
  const [p0, p1] = line.points;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  let a = (Math.atan2(-dy, dx) * 180) / Math.PI;
  if (a < 0) a += 360;
  if (isConstrained) {
    a = Math.round(a / 45) * 45;
  }
  if (a === 360) a = 0;
  return a;
}

export function updateLineMeasurements(line: Line, isConstrained = false): Line {
  const distance = calculateLineDistance(line).toFixed(3);
  const angle = calculateLineAngle(line, isConstrained).toFixed(0);
  return { ...line, distance, angle };
}

export function createLine(p0: Point, p1: Point, unit: "in" | "cm"): Line {
  const line: Line = {
    points: [p0, p1],
    distance: "0",
    angle: "0",
    unit,
    arrowEndIndex: 1,
  };
  return updateLineMeasurements(line);
}

export function calculatePointFromMetrics(startPoint: Point, distance: number, angle: number): Point {
  const angleInRadians = (angle * Math.PI) / 180;
  return {
    x: startPoint.x + distance * Math.cos(angleInRadians),
    y: startPoint.y - distance * Math.sin(angleInRadians),
  };
}

