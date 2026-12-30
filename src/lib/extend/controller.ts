/**
 * Extended mode, the controller's side: opens the projector window, keeps it in step, and works
 * out what this window shows (see protocol.ts).
 *
 * The corners in `Engine.settings.points` are always this window's own: while calibrating, the
 * projector's corners scaled into the projector frame; while projecting, a plain rectangle for
 * the mat (no keystone correction on this screen; its size is this window's zoom). The real
 * corners, in the projector window's pixels, are kept here and are what's sent and saved.
 */
import * as Engine from "@/views/project/engine";
import { getStitchedDimensions } from "@/views/project/rendering";
import { state } from "@/state";
import { transformPointSafe, type Point } from "@/lib/canvas-utils";
import { screenToMatMatrix } from "@/lib/calibration-map";
import type { CalibrationContext } from "@/lib/calibration-context";
import { setCalibrationNudgeScale } from "@/components/movement-pad";
import { exitFullscreen, isFullscreen, isNativeApp, showToast } from "@/lib/dom";
import { setSessionCalibration } from "@/lib/calibration-session";
import { t } from "@/lib/i18n";
import { getLineColour } from "@/lib/theme";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { getConfig, setConfig } from "@/lib/storage";
import {
  calibrationKey, fitFrame, toController, toProjector, samePoints, snapshotSettings, pickStoredCalibration, cursorOnProjector,
  PROJECTOR_PARAM, PROJECTOR_WINDOW_NAME, NATIVE_SESSION_ID, PROJECTOR_SILENCE_MS, PROTOCOL_VERSION,
  type FrameTransform, type Size, type StoredExtendedCalibration, type ToController, type ToProjector,
} from "./protocol";
import { LOCAL_PROJECTOR, openLocalLink, type Link } from "./link";

const SESSION_KEY = STORAGE_KEYS.EXTEND_SESSION;
/** The saved calibrations read so far, by projector. */
const calibrations = new Map<string, StoredExtendedCalibration>();
async function readCalibration(projector: string) {
  const saved = await getConfig<StoredExtendedCalibration>(calibrationKey(projector));
  if (!saved || calibrations.has(projector)) return;
  calibrations.set(projector, saved);
  // Connected before it was read: use it, unless a corner's been moved.
  if (connected && link?.projector === projector && pointsUntouched) {
    pickPoints();
    stateDirty = true;
  }
}
/** How long to wait for the window to stop changing size after leaving full screen. */
const LEAVE_FULL_SCREEN_SETTLE_MS = 150;
/** The most to wait after leaving full screen: the browser forgets the click after a few seconds. */
const LEAVE_FULL_SCREEN_MAX_MS = 1000;
/** How long the projector waits for this window to come back after it reloads. */
const PATTERN_SEND_DELAY_MS = 250;

type Listener = () => void;

let link: Link<ToProjector> | null = null;
let sessionId: string | null = null;
let projectorWindow: Window | null = null;
let connected = false;
let projectorSize: Size | null = null;
let projectorContext: CalibrationContext | null = null;
/** The calibration corners in the projector window's pixels. */
let projectorPoints: Point[] = [];
/** True until a corner is moved: a default (or saved) calibration is re-picked if the projector window changes size. */
let pointsUntouched = true;
/** The one-window calibration, put back when extended mode ends. */
let singleWindowPoints: Point[] | null = null;
/** This window's zoom while projecting (1 = the projected area fits the workspace). */
let controllerZoom = 1;
let leavingFullScreen = false;
/** How far this window's view is moved, in its pixels, so a pinch zooms where the fingers are. */
let controllerOffset: Point = { x: 0, y: 0 };
/** Where the pattern was before this window was zoomed, so "Go back" can put it there again. */
let placeBeforeZoom: { panX: number; panY: number } | null = null;
const MIN_CONTROLLER_ZOOM = 0.5;
const MAX_CONTROLLER_ZOOM = 10;

let rafId: number | null = null;
let heartbeatTimer: number | null = null;
let lastViewPoints: Point[] | null = null;
let lastFrame: FrameTransform | null = null;
let lastWasCalibrating = false;
let stateDirty = true;
let lastSentMeta = "";
let patternDirty = true;

/** Marks extended-mode state as needing re-send on the next frame. */
export function markExtendStateDirty() {
  stateDirty = true;
}
let lastPatternSent = 0;
let observedPatternLayer: Element | null = null;
const patternObserver = typeof MutationObserver !== "undefined"
  ? new MutationObserver((records) => {
      if (records.some((r) => r.target !== observedPatternLayer)) patternDirty = true;
    })
  : null;

/** In the iOS and Android apps: the app opens and closes the projector, and this side just listens. */
let nativeMode = false;
let lastHeardFromProjector = 0;

/** The pointer, in window pixels, while it's over the workspace (null when it's elsewhere). */
let pointer: Point | null = null;
/** Whether the pointer is a finger (touch), which only gets a cursor on the projector with the pen. */
let pointerIsTouch = false;
let lastSentCursor = "";

/** Follows the pointer, so the projector can show where it is (handy with the pen). */
function trackPointer(e: PointerEvent) {
  const ws = getWorkspace();
  pointerIsTouch = e.pointerType === "touch";
  const lifted = (e.type === "pointerup" || e.type === "pointercancel") && e.pointerType === "touch";
  pointer = !lifted && ws && e.target instanceof Node && ws.contains(e.target) ? { x: e.clientX, y: e.clientY } : null;
}
/** Off the window: no cursor on the projector. */
function onPointerOut(e: PointerEvent) {
  if (!e.relatedTarget) pointer = null;
}
const POINTER_EVENTS = ["pointermove", "pointerdown", "pointerup", "pointercancel"] as const;

void readCalibration(LOCAL_PROJECTOR);

const listeners = new Set<Listener>();
let viewListener: Listener | null = null;

export function isExtended(): boolean {
  return connected;
}

/** Whether this browser can open a projector window: any browser or PWA, not the Capacitor apps. */
export function canExtend(): boolean {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return false;
  return !isNativeApp();
}

/** Called when extended mode starts, stops or the projector window changes. */
export function onExtendChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The project view's redraw, for when this window's corners change. */
export function setViewListener(listener: Listener | null) {
  viewListener = listener;
}

/** The projector window's screen, for the calibration warnings. */
export function getProjectorContext(): CalibrationContext | null {
  return connected ? projectorContext : null;
}



/** Whether this window is zoomed or moved away from the fitted view (the projector never is). */
export function isViewZoomed(): boolean {
  return connected && (controllerZoom !== 1 || controllerOffset.x !== 0 || controllerOffset.y !== 0);
}

/**
 * Zooms this window's view while projecting, keeping the point under (x, y) still (workspace
 * pixels). The projector stays true to size. Returns false while calibrating, when there's no
 * view of the mat to zoom.
 */
export function zoomView(zoomDelta: number, x: number, y: number): boolean {
  const ws = getWorkspace();
  if (!connected || !ws || Engine.settings.isCalibrating || !Number.isFinite(zoomDelta) || zoomDelta <= 0) return false;
  const before = getFlatView(ws);
  if (!before) return false;
  const wasZoomed = isViewZoomed();
  if (!wasZoomed) placeBeforeZoom = { panX: Engine.settings.panX, panY: Engine.settings.panY };
  const nextZoom = Math.max(MIN_CONTROLLER_ZOOM, Math.min(MAX_CONTROLLER_ZOOM, controllerZoom * zoomDelta));
  const k = nextZoom / controllerZoom;
  // The offset is what's left after the fitted view at the new zoom.
  controllerZoom = nextZoom;
  controllerOffset = { x: 0, y: 0 };
  const fitted = getFlatView(ws)!;
  controllerOffset = {
    x: x - (x - before.offsetX) * k - fitted.offsetX,
    y: y - (y - before.offsetY) * k - fitted.offsetY,
  };
  // Pinched back to about where it started: snap to the fitted view, so the warning goes.
  if (Math.abs(controllerZoom - 1) < 0.03) resetViewState();
  if (wasZoomed !== isViewZoomed()) notify();
  return true;
}

/**
 * Back to the view that fits the projected area. With `goBack`, the pattern also goes back to
 * where it was before zooming (it may have been moved while zoomed in). Returns whether it moved.
 */
export function resetView(goBack = false): boolean {
  const wasZoomed = isViewZoomed();
  const place = placeBeforeZoom;
  resetViewState();
  const moved = goBack && !!place && (place.panX !== Engine.settings.panX || place.panY !== Engine.settings.panY);
  if (moved) {
    Engine.settings.panX = place!.panX;
    Engine.settings.panY = place!.panY;
  }
  if (wasZoomed) notify();
  return moved;
}

function resetViewState() {
  controllerZoom = 1;
  controllerOffset = { x: 0, y: 0 };
  placeBeforeZoom = null;
}

/** Brings the projector window to the front (so its full screen button is a click away). */
export function focusProjector() {
  try {
    projectorWindow?.focus();
  } catch {}
}

/**
 * Opens the projector window. Call it from the click on "Extend": browsers only open windows
 * in answer to one. In full screen, it leaves full screen first: a window opened from there
 * opens behind it, or on top of this one, instead of beside it.
 */
export async function startExtend(): Promise<boolean> {
  if (!canExtend()) return false;
  if (connected) {
    focusProjector();
    return true;
  }
  if (isFullscreen()) {
    // A second click while leaving full screen: the first one opens the window.
    if (leavingFullScreen) return false;
    leavingFullScreen = true;
    try {
      await leaveFullScreen();
    } finally {
      leavingFullScreen = false;
    }
  }
  sessionId = sessionId || randomId();
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(PROJECTOR_PARAM, sessionId);
  const features = `popup,width=${Math.round(window.outerWidth * 0.6)},height=${Math.round(window.outerHeight * 0.6)},left=${Math.round(window.screenX + 40)},top=${Math.round(window.screenY + 40)}`;
  const win = window.open(url.toString(), PROJECTOR_WINDOW_NAME, features);
  if (!win) {
    // Blocked: leaving full screen took too long for the browser to count it as the click.
    showToast(t("Extend.tryAgain"));
    return false;
  }
  projectorWindow = win;
  try {
    sessionStorage.setItem(SESSION_KEY, sessionId);
  } catch {}
  openChannel(sessionId);
  return true;
}

/** Leaves full screen and waits for the window to settle (on a Mac, it animates back). */
async function leaveFullScreen() {
  const settled = new Promise<void>((resolve) => {
    let timer = window.setTimeout(done, LEAVE_FULL_SCREEN_MAX_MS);
    function done() {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      resolve();
    }
    // Done once the window stops changing size.
    function onResize() {
      window.clearTimeout(timer);
      timer = window.setTimeout(done, LEAVE_FULL_SCREEN_SETTLE_MS);
    }
    window.addEventListener("resize", onResize);
  });
  await exitFullscreen();
  await settled;
}

/** Ends extended mode: closes the projector window and puts the one-window calibration back. */
export function stopExtend() {
  post({ type: "close" });
  try {
    projectorWindow?.close();
  } catch {}
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {}
  teardown();
}

/** After a reload: reconnects to a projector window that's still open. */
export function resumeExtend() {
  if (!canExtend() || link) return;
  let saved: string | null = null;
  try {
    saved = sessionStorage.getItem(SESSION_KEY);
  } catch {}
  if (!saved) return;
  sessionId = saved;
  openChannel(saved);
  post({ type: "controller-hello" });
}

/**
 * In the iOS and Android apps: when an external display is plugged in, the app opens the
 * projector in a second web view there by itself; extended mode starts when it says hello and
 * ends when it goes quiet (unplugged), so there's no Extend button.
 */
export function listenForNativeDisplay() {
  if (nativeMode || typeof BroadcastChannel === "undefined" || !isNativeApp()) return;
  nativeMode = true;
  sessionId = NATIVE_SESSION_ID;
  openChannel(NATIVE_SESSION_ID);
  // In case the projector loaded first.
  post({ type: "controller-hello" });
  window.setInterval(() => {
    // While the app's in the background its timers stop, and so may the projector's: no verdict then.
    if (!connected || document.visibilityState !== "visible") return;
    if (Date.now() - lastHeardFromProjector > PROJECTOR_SILENCE_MS) teardown();
  }, 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      lastHeardFromProjector = Date.now();
      post({ type: "controller-hello" });
    }
  });
}

/** Reset while calibrating: the default corners for the projector window. */
export function resetCalibrationPoints(s: Engine.CalibrateSettings) {
  if (!projectorSize) return;
  projectorPoints = defaultPoints(projectorSize);
  pointsUntouched = true;
  saveStoredCalibration();
  lastViewPoints = null;
  const frame = currentFrame();
  if (frame) s.points = toController(projectorPoints, frame);
  lastViewPoints = s.points.map((p) => ({ ...p }));
  lastFrame = frame;
}

function openChannel(id: string) {
  link = openLocalLink<ToProjector, ToController>(id, handleMessage);
  window.addEventListener("pagehide", onPageHide);
}

function onPageHide() {
  // Reloading comes back to the same session (see resumeExtend); the projector window waits a
  // moment for that before closing.
  post({ type: "close" });
}

function handleMessage(msg: ToController) {
  if (!msg || typeof msg !== "object") return;
  lastHeardFromProjector = Date.now();
  switch (msg.type) {
    case "hello":
    case "size": {
      // "size" is also the projector's regular "still here": only act on what changed.
      const firstContact = !connected;
      const contextChanged = JSON.stringify(projectorContext) !== JSON.stringify(msg.context);
      projectorContext = msg.context;
      const sizeChanged = !projectorSize || projectorSize.width !== msg.size.width || projectorSize.height !== msg.size.height;
      projectorSize = msg.size;
      if (firstContact) begin();
      else if (sizeChanged && pointsUntouched) pickPoints();
      if (msg.type === "hello") {
        if ((msg.protocol ?? 1) !== PROTOCOL_VERSION) showToast(t("Extend.differentVersions"));
        patternDirty = true;
        stateDirty = true;
        lastSentMeta = "";
        lastSentCursor = "";
      }
      if (firstContact || sizeChanged || contextChanged || msg.type === "hello") notify();
      break;
    }
    case "need-pattern":
      patternDirty = true;
      stateDirty = true;
      lastSentMeta = "";
      break;
    case "key":
      // Keys pressed while the projector window has focus work here, as if typed in this one.
      document.dispatchEvent(new KeyboardEvent("keydown", { key: msg.key, code: msg.code, shiftKey: msg.shiftKey, altKey: msg.altKey, metaKey: msg.metaKey, ctrlKey: msg.ctrlKey, repeat: msg.repeat, bubbles: true, cancelable: true }));
      break;
    case "bye":
      // The projector window was closed (or, in the apps, its display unplugged).
      if (!nativeMode) {
        try {
          sessionStorage.removeItem(SESSION_KEY);
        } catch {}
      }
      teardown();
      break;
  }
}

function begin() {
  connected = true;
  singleWindowPoints = Engine.settings.points.map((p) => ({ ...p }));
  Engine.setPersistPointsOverride(() => singleWindowPoints ?? Engine.settings.points);
  pickPoints();
  // A new screen to project on: check the calibration there before projecting.
  setSessionCalibration(null);
  Engine.settings.isCalibrating = true;
  Engine.settings.savedCalibrationContext = null;
  lastViewPoints = null;
  lastFrame = null;
  lastWasCalibrating = true;
  stateDirty = true;
  lastSentMeta = "";
  if (rafId === null) rafId = requestAnimationFrame(tick);
  if (heartbeatTimer === null) heartbeatTimer = window.setInterval(() => post({ type: "heartbeat" }), 1000);
  for (const type of POINTER_EVENTS) window.addEventListener(type, trackPointer, true);
  document.addEventListener("pointerout", onPointerOut);
  state.triggerNotify();
}

/** The saved calibration for this projector window's size, or the default one. */
function pickPoints() {
  if (!projectorSize) return;
  projectorPoints = pickStoredCalibration(loadStoredCalibration(), projectorSize) ?? defaultPoints(projectorSize);
  pointsUntouched = true;
  lastViewPoints = null;
}

function defaultPoints(size: Size): Point[] {
  const tmp = { ...Engine.settings, points: [] as Point[] } as Engine.ProjectSettings;
  Engine.resetPoints(size.width, size.height, tmp);
  return tmp.points;
}

function teardown() {
  const wasConnected = connected;
  connected = false;
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = null;
  if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
  heartbeatTimer = null;
  for (const type of POINTER_EVENTS) window.removeEventListener(type, trackPointer, true);
  document.removeEventListener("pointerout", onPointerOut);
  pointer = null;
  lastSentCursor = "";
  // In the apps, keep listening: the display may be plugged in again.
  if (!nativeMode) {
    link?.close();
    link = null;
    window.removeEventListener("pagehide", onPageHide);
    sessionId = null;
  }
  patternObserver?.disconnect();
  observedPatternLayer = null;
  projectorWindow = null;
  projectorSize = null;
  projectorContext = null;
  stateDirty = true;
  lastSentMeta = "";
  patternDirty = true;
  setCalibrationNudgeScale(1);
  resetViewState();
  document.querySelector(".projector-frame")?.remove();
  if (wasConnected) {
    Engine.setPersistPointsOverride(null);
    if (singleWindowPoints) Engine.settings.points = singleWindowPoints;
    singleWindowPoints = null;
    setSessionCalibration(null);
    Engine.settings.isCalibrating = true;
    Engine.settings.savedCalibrationContext = null;
    state.triggerNotify();
  }
  notify();
}

function notify() {
  listeners.forEach((l) => l());
}

function post(msg: ToProjector) {
  try {
    link?.send(msg);
  } catch (e) {
    console.warn("Extended mode: couldn't send to the projector window", e);
  }
}

function randomId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function loadStoredCalibration(): StoredExtendedCalibration | null {
  return calibrations.get(link?.projector ?? LOCAL_PROJECTOR) ?? null;
}

function saveStoredCalibration() {
  if (!projectorSize) return;
  const stored: StoredExtendedCalibration = { points: projectorPoints, width: projectorSize.width, height: projectorSize.height };
  const projector = link?.projector ?? LOCAL_PROJECTOR;
  calibrations.set(projector, stored);
  void setConfig(calibrationKey(projector), stored);
}

function getWorkspace(): HTMLElement | null {
  return state.view === "project" ? document.querySelector<HTMLElement>(".view-project .project-workspace") : null;
}

/**
 * The part of the workspace the projector frame fits in: clear of the floating rail, with a
 * little room round it.
 */
function getFitArea(ws: HTMLElement) {
  const r = ws.getBoundingClientRect();
  const pad = 16;
  let left = pad;
  const rail = document.querySelector(".app-rail");
  if (rail) {
    const rr = rail.getBoundingClientRect();
    if (rr.right > r.left && rr.left <= r.left + 1 && rr.width < r.width / 2) left = Math.max(left, rr.right - r.left + pad);
  }
  return { left, top: pad, width: Math.max(1, r.width - left - pad), height: Math.max(1, r.height - 2 * pad) };
}

function currentFrame(): FrameTransform | null {
  const ws = getWorkspace();
  if (!ws || !projectorSize) return null;
  return fitFrame(projectorSize, getFitArea(ws));
}

/**
 * Where the projector's picture lands on the mat, in mat units: its window's corners taken back
 * through the calibration. Null when a corner falls beyond the horizon (a wild calibration).
 */
function getProjectorFootprint(points: Point[], size: Size, s: { width: number; height: number }): Point[] | null {
  if (points.length < 4) return null;
  const inv = screenToMatMatrix({ points, width: s.width, height: s.height });
  const corners = [{ x: 0, y: 0 }, { x: size.width, y: 0 }, { x: size.width, y: size.height }, { x: 0, y: size.height }];
  const out: Point[] = [];
  for (const c of corners) {
    const p = transformPointSafe(c, inv);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    out.push(p);
  }
  return out;
}

/**
 * While projecting, this window shows the mat flat: the mat's corners as a rectangle, sized so
 * that the projected area and the mat both fit (times this window's zoom), centred on them.
 * Returns the corners and how mat units map to this window.
 */
function getFlatView(ws: HTMLElement): { points: Point[]; unitScale: number; offsetX: number; offsetY: number; footprint: Point[] | null } | null {
  if (!projectorSize || projectorPoints.length < 4) return null;
  const s = Engine.settings;
  const footprint = getProjectorFootprint(projectorPoints, projectorSize, s);
  const xs = [0, s.width, ...(footprint ?? []).map((p) => p.x)];
  const ys = [0, s.height, ...(footprint ?? []).map((p) => p.y)];
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const area = getFitArea(ws);
  const boxW = Math.max(1e-6, maxX - minX), boxH = Math.max(1e-6, maxY - minY);
  const unitScale = Math.min(area.width / boxW, area.height / boxH) * controllerZoom;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const offsetX = area.left + area.width / 2 - cx * unitScale + controllerOffset.x;
  const offsetY = area.top + area.height / 2 - cy * unitScale + controllerOffset.y;
  const toView = (u: number, v: number): Point => ({ x: offsetX + u * unitScale, y: offsetY + v * unitScale });
  const points = [toView(0, 0), toView(s.width, 0), toView(s.width, s.height), toView(0, s.height)];
  // The custom-marker handle, when there is one, where it sits on the mat.
  if (projectorPoints.length > 4) points.push(toView(s.handleUnitsX, s.handleUnitsY));
  return { points, unitScale, offsetX, offsetY, footprint };
}

function tick() {
  if (!connected) {
    rafId = null;
    return;
  }
  rafId = requestAnimationFrame(tick);
  const s = Engine.settings;
  const ws = getWorkspace();

  // 1. Corners moved here while calibrating (dragged, nudged): those are the projector's now.
  if (lastWasCalibrating && lastViewPoints && lastFrame && s.points.length >= 4 && !samePoints(s.points, lastViewPoints)) {
    projectorPoints = toProjector(s.points, lastFrame);
    pointsUntouched = false;
    stateDirty = true;
    saveStoredCalibration();
  }

  // 2. This window's corners for what it's showing now.
  let viewPoints: Point[] | null = null;
  let frame: FrameTransform | null = null;
  let flat: ReturnType<typeof getFlatView> = null;
  if (ws && projectorSize) {
    if (projectorPoints.length < 4) projectorPoints = defaultPoints(projectorSize);
    frame = fitFrame(projectorSize, getFitArea(ws));
    if (s.isCalibrating) {
      viewPoints = toController(projectorPoints, frame);
    } else {
      flat = getFlatView(ws);
      viewPoints = flat?.points ?? null;
    }
  }
  if (viewPoints && !samePoints(s.points, viewPoints)) {
    s.points = viewPoints;
    viewListener?.();
  }
  lastViewPoints = viewPoints ? viewPoints.map((p) => ({ ...p })) : null;
  lastFrame = frame;
  lastWasCalibrating = s.isCalibrating;
  setCalibrationNudgeScale(s.isCalibrating && frame ? frame.scale : 1);

  if (ws) drawFrame(ws, s.isCalibrating ? frame : null, flat);

  // 3. Send what changed.
  sendState(ws !== null);
  sendPatternIfChanged(ws);
  sendCursor(ws, s.isCalibrating ? frame : null, flat);
}

/**
 * Where the pointer is, for the projector to draw: hidden off the workspace, in the overview
 * (which isn't true to size) and when the controls hide for being idle.
 */
function sendCursor(ws: HTMLElement | null, frame: FrameTransform | null, flat: ReturnType<typeof getFlatView>) {
  const s = Engine.settings;
  const kind = !s.isCalibrating && s.showDraftingToolbar && s.draftingMode === "line" ? "pen" : "arrow";
  let at: Point | null = null;
  // A finger isn't a cursor: with touch, the projector only shows it for the pen.
  if (ws && pointer && (kind === "pen" || !pointerIsTouch) && projectorSize && !s.isZoomedOut && !ws.closest(".idle-cursor-none")) {
    const r = ws.getBoundingClientRect();
    at = cursorOnProjector({ x: pointer.x - r.left, y: pointer.y - r.top }, frame, flat, projectorPoints, s);
  }
  const key = at ? `${at.x.toFixed(1)},${at.y.toFixed(1)},${kind}` : "";
  if (key === lastSentCursor) return;
  lastSentCursor = key;
  post({ type: "cursor", at, kind });
}

function sendState(active: boolean) {
  const s = Engine.settings as unknown as Record<string, any>;
  const calibrationNode = document.querySelector(".view-project .calibrate-workspace") as any;
  const theme = document.documentElement.dataset.theme || "light";
  const projectionColour = getLineColour();
  const calibrationFocus: number[] = calibrationNode?.getFocusIndices?.() ?? [];
  const meta = `${active}|${theme}|${projectionColour}|${state.currentFileName}|${calibrationFocus.join(",")}`;
  if (!stateDirty && meta === lastSentMeta) return;
  stateDirty = false;
  lastSentMeta = meta;
  const settings = snapshotSettings(s, projectorPoints);
  // The projection is always true to size: this window's zoom is its own.
  settings.zoom = 1;
  post({
    type: "state",
    active,
    settings,
    theme,
    projectionColour,
    fileName: state.currentFileName,
    calibrationFocus,
  });
}

function sendPatternIfChanged(ws: HTMLElement | null) {
  const layer = ws?.querySelector(".pattern-layer:not(.mirrored-layer)") ?? null;
  if (layer !== observedPatternLayer) {
    patternObserver?.disconnect();
    observedPatternLayer = layer;
    if (layer) patternObserver?.observe(layer, { subtree: true, childList: true, attributes: true, characterData: true });
    patternDirty = true;
  }
  if (!layer || !patternDirty) return;
  const now = performance.now();
  if (now - lastPatternSent < PATTERN_SEND_DELAY_MS) return;
  const svg = layer.innerHTML;
  if (!svg) return;
  patternDirty = false;
  lastPatternSent = now;
  const { totalW, totalH, isSVG } = getStitchedDimensions();
  post({ type: "pattern", svg, totalW, totalH, isSVG, fileName: state.currentFileName });
}

/**
 * Shows what the projector shows: while calibrating, its window (scaled into this one); while
 * projecting, the part of the mat it lights. Everything outside is dimmed.
 */
function drawFrame(ws: HTMLElement, frame: FrameTransform | null, flat: ReturnType<typeof getFlatView>) {
  let svg = ws.querySelector<SVGSVGElement>(":scope > .projector-frame");
  if (!svg) {
    svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "projector-frame");
    svg.setAttribute("aria-hidden", "true");
    ws.appendChild(svg);
  }
  let quad: Point[] | null = null;
  if (frame && projectorSize) {
    quad = toController([{ x: 0, y: 0 }, { x: projectorSize.width, y: 0 }, { x: projectorSize.width, y: projectorSize.height }, { x: 0, y: projectorSize.height }], frame);
  } else if (flat?.footprint) {
    quad = flat.footprint.map((p) => ({ x: flat.offsetX + p.x * flat.unitScale, y: flat.offsetY + p.y * flat.unitScale }));
  }
  const html = quad
    ? (() => {
        const poly = quad.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
        const d = `M-100000,-100000H100000V100000H-100000Z M${quad.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L")}Z`;
        return `<path class="projector-frame-dim" d="${d}" fill-rule="evenodd"/><polygon class="projector-frame-edge" points="${poly}"/>`;
      })()
    : "";
  if (svg.innerHTML !== html) svg.innerHTML = html;
}
