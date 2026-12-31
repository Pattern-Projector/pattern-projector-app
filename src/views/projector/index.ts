/**
 * The projector window in extended mode (see src/lib/extend): shows exactly what the controller
 * window says, true to size, on the projector's display. It has no controls of its own and
 * ignores pointer input; keys pressed here are passed on to the controller.
 */
import { setSeamBaseWidths } from "@/lib/seam-strokes";
import * as Engine from "@/views/project/engine";
import { updateTransform, setStitchedDimensionsOverride } from "@/views/project/rendering";
import { forgetPieceBounds } from "@/views/project/piece-moves";
import { WebGLPatternRenderer } from "@/views/project/webgl-renderer";
import { renderCalibrateGrid } from "@/components/calibrate-grid";
import { renderButton } from "@/components/button";
import { el, isWindowFullscreen, BROWSER_FULLSCREEN_QUERY } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { state } from "@/state";
import { getCalibrationContext } from "@/lib/calibration-context";
import { PROJECTOR_HEARTBEAT_MS, PROJECTOR_SILENCE_MS, PROTOCOL_VERSION, type CursorKind, type ToController, type ToProjector } from "@/lib/extend/protocol";
import { openLocalLink, type Link } from "@/lib/extend/link";
import { safeDrawing } from "@/lib/svg-safe";
import type { Point } from "@/lib/canvas-utils";
import type { ProjectContext, ProjectViewState, ProjectDOM } from "@/views/project/types";
import "@/views/project/style.css";
import "./style.css";
import { icon } from "@/lib/icons";
import { applyTheme } from "@/lib/theme";

/** An arrow with its tip at 0,0, outlined so it shows on dark and light. */
const ARROW_CURSOR = `<g><path d="M0 0V30L8 22.5L13.5 34L18.5 31.5L13 20.5H23.5Z" fill="#fff" stroke="#000" stroke-width="2" stroke-linejoin="round"/></g>`;
/** The pen's crosshair (as on the controller, src/views/project/style.css), bigger, centred on 0,0. */
const PEN_CURSOR = `<g><g fill="none" stroke-linecap="round"><path d="M0 -27V-7M0 7V27M-27 0H-7M7 0H27" stroke="#fff" stroke-width="7"/><path d="M0 -27V-7M0 7V27M-27 0H-7M7 0H27" stroke="#000" stroke-width="3"/><circle r="3" fill="#000" stroke="#fff" stroke-width="2"/></g></g>`;

/** After the controller says it's going (closing or reloading), how long to wait for it to come back. */
const CLOSE_GRACE_MS = 3000;
/** Without an opener to watch, how long without a word from the controller before closing. */
const SILENCE_LIMIT_MS = 60_000;

/** Another window or display on this device, opened by the website or (`native`) by the app. */
export function startProjectorWindow(sessionId: string, { native = false }: { native?: boolean } = {}) {
  startProjector((onMessage) => openLocalLink(sessionId, onMessage), native ? "native" : "window");
}

/**
 * `kind`: a "window" the website opened, or "native", which the iOS or Android app opened in a
 * second web view on the external display, or "cast", the page a Chromecast shows (src/cast).
 * Those last two are already full screen, and are opened and closed from outside, so there's no
 * display picker and they never close themselves.
 */
export function startProjector(openLink: (onMessage: (msg: ToProjector) => void) => Link<ToController>, kind: "window" | "native" | "cast") {
  const native = kind !== "window";
  const appRoot = document.getElementById("app");
  if (!appRoot) return;
  document.title = `${t("Extend.projectorTitle")} – Pattern Projector`;
  document.documentElement.classList.add("projector-window");
  // The app's theme from the start, before the controller has said anything.
  applyTheme();

  const link = openLink((msg) => handleMessage(msg));
  const post = (msg: ToController) => {
    try {
      link.send(msg);
    } catch {}
  };

  // ---- The picture: the project view's layers, without its controls. ----
  const vs: ProjectViewState = {
    renderingFile: "", isPanning: false, startPan: { x: 0, y: 0 },
    invCal: [1, 0, 0, 0, 1, 0, 0, 0, 1], resizeObserver: null, currentUpdateTransform: null,
    lastObservedRect: { w: 0, h: 0 }, resizeDebounceTimer: null, panRequestRef: null, drawRequestRef: null,
    cachedPages: [], dragLineIndex: -1, dragHandleIndex: -1, dragRectIndex: -1, dragRectHandleIndex: -1,
    isShiftKey: false, isDrawingNewLine: false, pendingProjection: false,
  };
  const filtersSvg = el("svg", { style: "visibility: hidden; position: absolute; width: 0; height: 0;", "aria-hidden": "true" }) as SVGElement;
  filtersSvg.innerHTML = `
    <filter id="image-erode" color-interpolation-filters="sRGB"><feMorphology operator="erode" radius="0"/></filter>
    <filter id="recolor" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"/></filter>`;
  const calWrapper = el("div", { class: "calibration-offset", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0;" });
  const patternLayer = el("div", { class: "pattern-layer", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0; display: none;" });
  const mirroredLayer = el("div", { class: "pattern-layer mirrored-layer", style: "position: absolute; top: 0; left: 0; transform-origin: 0 0; display: none; pointer-events: none;" });
  const viewportRect = el("div", { class: "viewport-rect", style: "display: none;" });
  const guidelinesSvg = el("svg", { class: "guidelines-overlay" }) as SVGElement;
  const draftingSvg = el("svg", { class: "drafting-overlay", style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; z-index: 14;" }) as SVGElement;
  const gridOverlay = el("div", { class: "project-grid-overlay", style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none;" });
  const workspace = el("div", { class: "project-workspace" });
  const webglRenderer = new WebGLPatternRenderer(workspace, patternLayer, () => {
    workspace.classList.toggle("webgl-ready", webglRenderer.hasTexture());
  }, { minMipmaps: true });
  workspace.append(calWrapper, patternLayer, mirroredLayer, webglRenderer.canvas, viewportRect, guidelinesSvg, draftingSvg);
  const waiting = el("div", { class: "projector-waiting" }, [t(native ? "Extend.waitingApp" : "Extend.waiting")]);
  const picker = el("div", { class: "projector-picker", style: "display: none;" });
  const fullscreenBtn = renderButton({
    variant: "primary",
    className: "projector-fullscreen-btn",
    icon: "fullscreen",
    text: t("Header.fullscreen"),
    onclick: () => void goFullscreenOn(),
  });
  fullscreenBtn.style.display = "none";
  const mainArea = el("div", { class: "project-main-area" }, [filtersSvg, workspace, gridOverlay]);
  // The controller's pointer, so you can see on the mat where it is.
  const cursor = el("svg", { class: "projector-cursor", "aria-hidden": "true" }) as SVGSVGElement;
  const container = el("div", { class: "view-project view-projector" }, [mainArea, cursor, waiting, picker, fullscreenBtn]);
  appRoot.replaceChildren(container);

  const unused = el("div");
  const dom: ProjectDOM = {
    container, workspace, calWrapper, patternLayer, mirroredLayer, webglRenderer,
    magContent: el("div"), crosshair: unused, magnifier: unused, viewportRect, guidelinesSvg, draftingSvg, gridOverlay,
    movementPad: undefined as unknown as HTMLElement, calibrateGridNode: unused, toolbar: unused,
    guidelineToolbarElement: unused, draftingToolbarElement: unused,
    recolorMatrixEl: filtersSvg.querySelector("#recolor feColorMatrix") as SVGFEColorMatrixElement,
    erodeMorphologyEl: filtersSvg.querySelector("#image-erode feMorphology") as SVGFEMorphologyElement,
    mainArea,
  };
  const ctx: ProjectContext = {
    vs, dom,
    refreshView: () => {},
    updateTransform: () => updateTransform(ctx),
    updateWarningBanner: () => {},
  };

  // The projection never zooms or shows the overview: those are the controller's.
  Engine.settings.isZoomedOut = false;
  Engine.settings.isMagnifying = false;
  Engine.settings.zoom = 1;
  Engine.settings.points = [];

  const calibrateGrid = renderCalibrateGrid(Engine.settings, {
    onUpdate: () => {},
    isOverlay: () => !Engine.settings.isCalibrating,
    getTheme: () => (container.dataset.projectionColour as any) || "light",
    isLoaded: () => false, // never makes corners of its own
    hideWarning: true,
  });
  dom.calibrateGridNode = calibrateGrid;
  calWrapper.appendChild(calibrateGrid);

  // ---- Applying what the controller sends, once a frame. ----
  let hasState = false;
  let hasPattern = false;
  let active = false;
  let pendingState: Extract<ToProjector, { type: "state" }> | null = null;
  let pendingPattern: Extract<ToProjector, { type: "pattern" }> | null = null;
  let frameRequested = false;

  const requestFrame = () => {
    if (frameRequested) return;
    frameRequested = true;
    requestAnimationFrame(applyPending);
  };

  function applyPending() {
    frameRequested = false;
    if (pendingPattern) {
      const p = pendingPattern;
      pendingPattern = null;
      state.currentFileName = p.fileName;
      setStitchedDimensionsOverride({ totalW: p.totalW, totalH: p.totalH, isSVG: p.isSVG });
      // From another device: only the drawing.
      if (kind === "cast") patternLayer.replaceChildren(...safeDrawing(p.svg));
      else patternLayer.innerHTML = p.svg;
      setSeamBaseWidths(patternLayer);
      mirroredLayer.innerHTML = "";
      // Pieces may have moved: how far the page reaches is measured again.
      forgetPieceBounds();
      webglRenderer.invalidateTexture();
      hasPattern = true;
    }
    if (pendingState) {
      const m = pendingState;
      pendingState = null;
      active = m.active;
      Object.assign(Engine.settings, m.settings);
      Engine.settings.isZoomedOut = false;
      Engine.settings.isMagnifying = false;
      Engine.settings.zoom = 1;
      state.currentFileName = m.fileName;
      if (document.documentElement.dataset.theme !== m.theme) document.documentElement.dataset.theme = m.theme;
      container.dataset.projectionColour = m.projectionColour ?? (m.theme === "dark" || m.theme === "green" ? m.theme : "light");
      calibrateGrid.setFocusIndices(m.calibrationFocus);
      calibrateGrid.updateHandlesVisibility();
      hasState = true;
    }
    container.classList.toggle("is-active", hasState && active);
    waiting.style.display = hasState && active ? "none" : "flex";
    updateTransform(ctx);
    updatePicker();
    if (!hasPattern && hasState) post({ type: "need-pattern" });
  }

  // ---- The controller's pointer. ----
  let cursorKind: CursorKind | null = null;
  function drawCursor(at: Point | null, kind: CursorKind) {
    if (!at) {
      cursor.style.display = "none";
      return;
    }
    if (kind !== cursorKind) {
      cursorKind = kind;
      cursor.innerHTML = kind === "pen" ? PEN_CURSOR : ARROW_CURSOR;
    }
    const g = cursor.firstElementChild as SVGGElement | null;
    g?.setAttribute("transform", `translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})`);
    cursor.style.display = "block";
  }

  // ---- Staying in touch, and closing when the controller is gone. ----
  let closeTimer: number | null = null;
  let lastHeard = Date.now();
  const heard = () => {
    lastHeard = Date.now();
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  };

  function handleMessage(msg: ToProjector) {
    if (!msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "controller-hello":
        heard();
        sendSize("hello");
        break;
      case "state":
        heard();
        pendingState = msg;
        requestFrame();
        break;
      case "pattern":
        heard();
        pendingPattern = msg;
        requestFrame();
        break;
      case "cursor":
        heard();
        drawCursor(msg.at, msg.kind);
        break;
      case "heartbeat":
        heard();
        break;
      case "close":
        // The phone's app closed or was put away. You may be cutting, so the picture stays.
        if (kind === "cast") break;
        if (native) {
          // The app's own page reloading or going: wait for it, with nothing stale on the display.
          hasState = false;
          requestFrame();
        } else if (closeTimer === null) {
          // Closed, or reloading (a reloaded controller says hello again within a moment).
          closeTimer = window.setTimeout(() => window.close(), CLOSE_GRACE_MS);
        }
        break;
    }
  }

  // The controller's tab: closed (Chromium then drops the opener, others mark it closed), so close
  // too. Reloading keeps it. Without an opener from the start, go by how long it's been silent.
  const hadOpener = !!window.opener;
  const watchdog = native ? 0 : window.setInterval(() => {
    const opener = window.opener as Window | null;
    let openerGone = hadOpener && !opener;
    try {
      openerGone = openerGone || (!!opener && opener.closed);
    } catch {}
    if (openerGone) window.close();
    else if (!hadOpener && Date.now() - lastHeard > SILENCE_LIMIT_MS) window.close();
  }, 1000);

  window.addEventListener("pagehide", () => {
    if (watchdog) clearInterval(watchdog);
    post({ type: "bye" });
  });

  // ---- Size and screen, for the controller's frame and calibration warnings. ----
  const sendSize = (type: "hello" | "size") => {
    post({
      type,
      size: { width: workspace.clientWidth || window.innerWidth, height: workspace.clientHeight || window.innerHeight },
      context: getCalibrationContext(isWindowFullscreen()),
      ...(type === "hello" ? { protocol: PROTOCOL_VERSION } : {}),
    } as ToController);
  };
  let sizeTimer: number | null = null;
  const onResize = () => {
    if (sizeTimer !== null) clearTimeout(sizeTimer);
    // Settle first: going full screen fires several resizes.
    sizeTimer = window.setTimeout(() => {
      sizeTimer = null;
      sendSize("size");
      updateTransform(ctx);
      updatePicker();
    }, 100);
  };
  window.addEventListener("resize", onResize);
  document.addEventListener("fullscreenchange", onResize);
  // The browser's own full screen doesn't fire fullscreenchange, and can settle after the last resize.
  window.matchMedia?.(BROWSER_FULLSCREEN_QUERY).addEventListener?.("change", onResize);

  // ---- Keys go to the controller; pointer input does nothing here. ----
  window.addEventListener("keydown", (e) => {
    // On a Chromecast the keys are the TV remote's, which has its own use for them.
    if (e.target instanceof HTMLInputElement || kind === "cast") return;
    post({ type: "key", key: e.key, code: e.code, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, repeat: e.repeat });
    // Leave the browser's own keys alone (Escape leaves full screen, F11, reload...).
    if (e.key !== "Escape" && !/^F\d+$/.test(e.key) && !e.metaKey && !e.ctrlKey) e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "contextmenu"]) {
    workspace.addEventListener(type, (e) => {
      e.stopImmediatePropagation();
      if (type === "contextmenu" || type === "wheel") e.preventDefault();
    }, { capture: true, passive: false });
  }

  // ---- Choosing the display, and full screen there. ----
  let screenDetails: any = null;

  async function goFullscreenOn(screen?: any) {
    try {
      await document.documentElement.requestFullscreen(screen ? ({ screen } as any) : undefined);
    } catch (err) {
      console.warn("Couldn't go full screen", err);
      renderPicker(t("Extend.fullscreenFailed"));
    }
  }

  function screenButton(label: string, detail: string, onClick: () => void) {
    return el("button", { type: "button", class: "projector-screen-btn", onclick: onClick }, [
      icon("desktop_windows"),
      el("span", { class: "projector-screen-text" }, [
        el("span", { class: "projector-screen-name" }, [label]),
        detail ? el("span", { class: "projector-screen-detail" }, [detail]) : null,
      ]),
    ]);
  }

  function renderPicker(error?: string) {
    const supportsScreens = "getScreenDetails" in window;
    const buttons: HTMLElement[] = [];
    if (screenDetails) {
      const screens: any[] = [...screenDetails.screens].sort((a: any, b: any) => (a === screenDetails.currentScreen ? 1 : 0) - (b === screenDetails.currentScreen ? 1 : 0));
      for (const sc of screens) {
        const isCurrent = sc === screenDetails.currentScreen;
        const name = sc.label || (sc.isPrimary ? t("Extend.mainDisplay") : t("Extend.display"));
        const detail = `${sc.width} × ${sc.height}${isCurrent ? ` · ${t("Extend.thisDisplay")}` : ""}`;
        buttons.push(screenButton(name, detail, () => goFullscreenOn(sc)));
      }
    } else {
      buttons.push(screenButton(t("Extend.thisDisplay"), "", () => goFullscreenOn()));
      if (supportsScreens) {
        buttons.push(screenButton(t("Extend.otherDisplays"), t("Extend.otherDisplaysDetail"), async () => {
          try {
            screenDetails = await (window as any).getScreenDetails();
            screenDetails.addEventListener?.("screenschange", () => renderPicker());
          } catch {
            renderPicker(t("Extend.screensDenied"));
            return;
          }
          renderPicker();
        }));
      }
    }
    picker.replaceChildren(
      el("div", { class: "projector-picker-card" }, [
        el("h1", {}, [t("Extend.pickTitle")]),
        el("p", {}, [supportsScreens ? t("Extend.pickBody") : t("Extend.pickBodyManual")]),
        el("div", { class: "projector-screens" }, buttons),
        error ? el("p", { class: "projector-picker-error" }, [error]) : null,
      ]),
    );
  }

  function updatePicker() {
    const needFullscreen = !native && !isWindowFullscreen();
    const patternShowing = hasState && active;
    picker.style.display = needFullscreen && !patternShowing ? "flex" : "none";
    fullscreenBtn.style.display = needFullscreen && patternShowing ? "inline-flex" : "none";
    container.classList.toggle("is-fullscreen", !needFullscreen);
  }

  // Already allowed to see the displays (from an earlier session): list them straight away.
  (async () => {
    try {
      if (!("getScreenDetails" in window)) return;
      const status = await (navigator.permissions as any).query({ name: "window-management" });
      if (status.state === "granted") {
        screenDetails = await (window as any).getScreenDetails();
        screenDetails.addEventListener?.("screenschange", () => renderPicker());
        renderPicker();
      }
    } catch {}
  })();
  renderPicker();
  updatePicker();

  sendSize("hello");
  requestFrame();
  // "Still here", with the size: the controller ends extended mode when this stops (in the apps,
  // an unplugged display's web view is just freed, without saying bye), and starts it if it was
  // listening before this was.
  window.setInterval(() => {
    sendSize("size");
    // The phone's asleep or out of reach: the pattern stays, but not its pointer.
    if (kind === "cast" && Date.now() - lastHeard > PROJECTOR_SILENCE_MS) drawCursor(null, "arrow");
  }, PROJECTOR_HEARTBEAT_MS);
}
