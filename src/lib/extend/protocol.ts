/**
 * Extended mode: the pattern projected from a second window, on the projector's display, while
 * this one stays on the main display as the controller. How they're connected is in link.ts.
 *
 * Calibration belongs to the projector window: its corners are stored in the projector window's
 * pixels. The controller shows that window as a rectangle scaled to fit its own workspace (the
 * "projector frame"), and works with the corners mapped into it, so everything it draws and every
 * tap on it is in its own pixels as usual. Only the corners are in screen pixels; everything else
 * (pan, zoom, guidelines, drafting) is in pattern units and is the same in both windows.
 */
import { transformPointSafe, type Point } from "@/lib/canvas-utils";
import { matToScreenMatrix } from "@/lib/calibration-map";
import type { CalibrationContext } from "@/lib/calibration-context";
import type { LineColour } from "@/lib/theme";

/**
 * The version of these messages. A Chromecast gets its page from the website and the phone's app
 * carries its own, so they can be different versions. The page has to keep understanding apps
 * people already have: only raise this when it can't.
 */
export const PROTOCOL_VERSION = 1;

export const PROJECTOR_PARAM = "projector";
export const PROJECTOR_WINDOW_NAME = "pattern-projector-projector";

/**
 * The iOS and Android apps open the projector themselves, in a second web view on the external
 * display, as `index.html?display=extended`: no session in the address, so both sides use this one.
 */
const NATIVE_DISPLAY_PARAM = "display";
const NATIVE_DISPLAY_VALUE = "extended";
export const NATIVE_SESSION_ID = "native-display";

/** How often the projector says it's still there, and how long the controller waits before deciding it's gone. */
export const PROJECTOR_HEARTBEAT_MS = 2000;
export const PROJECTOR_SILENCE_MS = 6000;

/** Whether this page is a projector, and how it was opened: by the website (a window) or by the app. */
export function getProjectorLaunch(search: string): { sessionId: string; native: boolean } | null {
  const params = new URLSearchParams(search);
  if (params.get(NATIVE_DISPLAY_PARAM) === NATIVE_DISPLAY_VALUE) return { sessionId: NATIVE_SESSION_ID, native: true };
  const sessionId = params.get(PROJECTOR_PARAM);
  return sessionId ? { sessionId, native: false } : null;
}

export function channelName(sessionId: string): string {
  return `pattern-projector-extend-${sessionId}`;
}

export interface Size {
  width: number;
  height: number;
}

/** Controller → projector. */
export type ToProjector =
  | { type: "controller-hello" }
  /** `active`: the controller is on the project view (the projector shows nothing otherwise). */
  | { type: "state"; active: boolean; settings: Record<string, unknown>; theme: string; projectionColour?: LineColour; fileName: string; calibrationFocus: number[] }
  | { type: "pattern"; svg: string; totalW: number; totalH: number; isSVG: boolean; fileName: string }
  /** Where the pointer is, in the projector window's pixels (null: not over the pattern). */
  | { type: "cursor"; at: Point | null; kind: CursorKind }
  | { type: "heartbeat" }
  | { type: "close" };

/** The cursor the projector shows: an arrow, or the pen's crosshair while drawing with it. */
export type CursorKind = "arrow" | "pen";

/** Projector → controller. */
export type ToController =
  /** `protocol` is missing from versions before it was added, which are 1. */
  | { type: "hello"; size: Size; context: CalibrationContext; protocol?: number }
  | { type: "size"; size: Size; context: CalibrationContext }
  | { type: "need-pattern" }
  /** A key pressed while the projector window had focus, to act on in the controller. */
  | { type: "key"; key: string; code: string; shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean; repeat: boolean }
  | { type: "bye" };

/**
 * Settings that stay with one window. The projector never zooms out (the overview is for finding
 * your place on the controller while the projection stays true to size) or magnifies; the nudge
 * pad, open text box and the screen the calibration was made on are the controller's own.
 */
export const LOCAL_KEYS = new Set([
  "isMagnifying",
  "isZoomedOut",
  "savedCalibrationContext",
  "showMovement",
  "moveAmount",
  "moveUnit",
  "textModalState",
  "showScaleMenu",
  "showRotateMenu",
  "showLineWeightMenu",
  "activePointIndex",
  // The handles for moving pieces are for the controller; the projection shows them moved.
  "piecesUnlocked",
  "selectedPiece",
]);

/** The settings to send: everything but the local ones, with the corners in projector pixels. */
export function snapshotSettings(settings: Record<string, any>, projectorPoints: Point[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(settings)) {
    if (LOCAL_KEYS.has(key)) continue;
    out[key] = settings[key];
  }
  out.points = projectorPoints;
  return out;
}

/** Where the projector window sits on the controller: scaled to fit, and centred. */
export interface FrameTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
}

/**
 * The projector window fitted into an area of the controller's workspace (the workspace minus
 * whatever covers its edge), kept to its own shape.
 */
export function fitFrame(
  projector: Size,
  area: { left: number; top: number; width: number; height: number },
): FrameTransform {
  if (projector.width <= 0 || projector.height <= 0 || area.width <= 0 || area.height <= 0) {
    return { scale: 1, offsetX: area.left, offsetY: area.top };
  }
  const scale = Math.min(area.width / projector.width, area.height / projector.height);
  return {
    scale,
    offsetX: area.left + (area.width - projector.width * scale) / 2,
    offsetY: area.top + (area.height - projector.height * scale) / 2,
  };
}

export function toController(points: Point[], f: FrameTransform): Point[] {
  return points.map((p) => ({ x: f.offsetX + p.x * f.scale, y: f.offsetY + p.y * f.scale }));
}

export function toProjector(points: Point[], f: FrameTransform): Point[] {
  return points.map((p) => ({ x: (p.x - f.offsetX) / f.scale, y: (p.y - f.offsetY) / f.scale }));
}

export function samePoints(a: Point[], b: Point[], epsilon = 1e-6): boolean {
  return a.length === b.length && a.every((p, i) => Math.abs(p.x - b[i].x) < epsilon && Math.abs(p.y - b[i].y) < epsilon);
}

/** The calibration corners for extended mode, kept apart from the one-window calibration. */
export interface StoredExtendedCalibration {
  points: Point[];
  width: number;
  height: number;
}

/** Where a projector's calibration is saved. The first one is for a window or a plugged-in display. */
export function calibrationKey(projector: string): string {
  return projector === "display" ? "extended-calibration" : `extended-calibration:${projector}`;
}

/** A saved calibration fits a projector window of the same size (the same display, full screen). */
export function pickStoredCalibration(stored: StoredExtendedCalibration | null, size: Size): Point[] | null {
  if (!stored || !Array.isArray(stored.points) || stored.points.length < 4) return null;
  if (Math.round(stored.width) !== Math.round(size.width) || Math.round(stored.height) !== Math.round(size.height)) return null;
  return stored.points.map((p) => ({ x: p.x, y: p.y }));
}

/**
 * Where a point on the controller's workspace is on the projector, in its window's pixels. While
 * calibrating the controller shows the projector's window scaled into a frame; while projecting
 * it shows the mat flat (`flat` maps mat units to its pixels), and the calibration corners take
 * the mat to the projector. Null when it can't be placed (beyond the horizon).
 */
export function cursorOnProjector(
  p: Point,
  frame: FrameTransform | null,
  flat: { unitScale: number; offsetX: number; offsetY: number } | null,
  projectorPoints: Point[],
  mat: { width: number; height: number },
): Point | null {
  if (frame) return toProjector([p], frame)[0];
  if (!flat || projectorPoints.length < 4 || flat.unitScale <= 0) return null;
  const onMat = { x: (p.x - flat.offsetX) / flat.unitScale, y: (p.y - flat.offsetY) / flat.unitScale };
  const at = transformPointSafe(onMat, matToScreenMatrix({ points: projectorPoints, width: mat.width, height: mat.height }));
  return at && Number.isFinite(at.x) && Number.isFinite(at.y) ? at : null;
}
