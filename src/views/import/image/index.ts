/**
 * Importing a photo of a pattern: Calibrate (four corners on a rectangle of known size, such as a
 * cutting mat's grid, which straightens the photo and gives it its true size; Rotate turns it
 * upright) and Enhance (crop, and clean up the background), then Save, which makes it an SVG at
 * true size. "Use without a size" projects the photo as it is, as before.
 *
 * The same rail and top toolbar as the PDF import (src/views/import).
 */
import { state, type ViewResult } from "@/state";
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { renderCalibrateGrid } from "@/components/calibrate-grid";
import { nudgeCalibrationPoints, heldNudgePixels } from "@/components/movement-pad";
import { renderStepper } from "@/components/stepper";
import { createScrollFade } from "@/components/toolbar/scroll-fade";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { attachScrollPersistence } from "@/lib/scroll-persistence";
import { withShortcut, findShortcut } from "@/lib/shortcuts";
import { saveFileToIDB } from "@/lib/storage";
import { createMagnifierCallout } from "@/lib/magnifier";
import { setupWorkspaceGestures, applyWorkspaceZoom } from "@/lib/workspace";
import { invalidateLoadViewCache } from "@/views/load";
import { isRasterImageName } from "@/lib/file-utils";
import { createModal } from "@/components/modal";
import * as Engine from "@/views/project/engine";
import type { Point } from "@/lib/canvas-utils";
import {
  DEFAULT_ENHANCE,
  buildUnwarpedSvg,
  loadImage,
  rotateImageBlob,
  rotatePointsClockwise,
  unwarpImage,
  type ImageCalibration,
  type ImageEnhanceSettings,
  type UnwarpedImageData,
} from "@/lib/image-unwarp";
import "@/views/import/toolbar.css";
import "@/components/stepper/index.css";
import "./style.css";
import { icon, type IconName } from "@/lib/icons";

type Step = "calibrate" | "enhance";

interface StoredImageImport {
  calibration: ImageCalibration;
  enhance: ImageEnhanceSettings;
}

/** One photo's import, kept while its view is redrawn (the app redraws views on every change). */
interface Session {
  fileName: string;
  step: Step;
  calibration: ImageCalibration;
  enhance: ImageEnhanceSettings;
  withoutSize: boolean;
  zoomScale: number;
  panX: number;
  panY: number;
  imageUrl: string;
  natural: { width: number; height: number } | null;
  unwarped: UnwarpedImageData | null;
  unwarpKey: string;
  previewUrl: string | null;
}

let session: Session | null = null;
let activeKeyHandler: ((e: KeyboardEvent) => void) | null = null;
let rotating = false;

const storageKey = (fileName: string) => `image-import:${fileName}`;

function loadStored(fileName: string): StoredImageImport | null {
  try {
    const raw = localStorage.getItem(storageKey(fileName));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveStored(s: Session) {
  try {
    const stored: StoredImageImport = { calibration: s.calibration, enhance: s.enhance };
    localStorage.setItem(storageKey(s.fileName), JSON.stringify(stored));
  } catch {}
}

/** Corners a little in from the photo's edges, for a photo not calibrated before. */
function defaultPoints(): Point[] {
  return [{ x: 0.15, y: 0.15 }, { x: 0.85, y: 0.15 }, { x: 0.85, y: 0.85 }, { x: 0.15, y: 0.85 }];
}

function getSession(): Session {
  const fileName = state.currentFileName;
  if (session && session.fileName === fileName) return session;
  if (session?.imageUrl) URL.revokeObjectURL(session.imageUrl);
  if (session?.previewUrl) URL.revokeObjectURL(session.previewUrl);
  const stored = loadStored(fileName);
  session = {
    fileName,
    step: "calibrate",
    withoutSize: false,
    zoomScale: 1,
    panX: 0,
    panY: 0,
    // Unless this photo was calibrated before: the size and unit of the projector's calibration
    // (most often the same cutting mat).
    calibration: stored?.calibration ?? {
      points: defaultPoints(),
      width: Engine.settings.width,
      height: Engine.settings.height,
      unit: Engine.settings.unit,
    },
    enhance: { ...DEFAULT_ENHANCE, ...(stored?.enhance ?? {}) },
    imageUrl: state.fileData ? URL.createObjectURL(state.fileData) : "",
    natural: null,
    unwarped: null,
    unwarpKey: "",
    previewUrl: null,
  };
  return session;
}

function calibrationKey(c: ImageCalibration): string {
  return JSON.stringify(c);
}

export function promptSaveSvgModal(options: {
  onSave: () => void | Promise<void>;
  onDiscard: () => void;
  onCancel?: () => void;
}) {
  let actionTaken = false;
  const modal = createModal({
    title: t("ImageImport.saveModalTitle"),
    body: t("ImageImport.saveModalBody"),
    actions: [
      el("button", {
        type: "button",
        class: "btn-ghost",
        onclick: () => {
          actionTaken = true;
          modal.close();
          options.onCancel?.();
        },
      }, [t("Core.cancel")]),
      el("button", {
        type: "button",
        class: "btn-ghost btn-danger modal-discard-btn",
        onclick: () => {
          actionTaken = true;
          modal.close();
          options.onDiscard();
        },
      }, [t("ImageImport.saveModalDiscard")]),
      el("button", {
        type: "button",
        class: "btn-primary modal-save-btn",
        onclick: async () => {
          actionTaken = true;
          modal.close();
          await options.onSave();
        },
      }, [t("ImageImport.saveModalSave")]),
    ],
    onClose: () => {
      if (!actionTaken) {
        options.onCancel?.();
      }
    },
  });
  return modal;
}

export function renderImageImportView(): ViewResult {
  const s = getSession();
  const cleanups: (() => void)[] = [];
  let isSaved = false;

  // Clean up any stray loupes or callouts from previous renders
  document.querySelectorAll(".loupe-container, .magnifier-callout").forEach((el) => el.remove());

  const element = el("div", { class: `view-import view-prep view-image-import step-${s.step}` });

  let zoomAtCenter: ((factor: number) => void) | null = null;
  let fitEnhance: (() => void) | null = null;

  // ---- The workspace: the photo with the corners, or the straightened result. ----
  // The app's loader, over the workspace (it's slow to straighten a large photo).
  const statusText = el("div", { class: "loading-text" }, [""]);
  const status = el("div", { class: "full-page-loader image-import-status", style: "display: none;" }, [
    icon("progress_activity", { class: "spinning spinner" }),
    statusText,
  ]);
  const setStatus = (text: string | null) => {
    status.style.display = text ? "flex" : "none";
    statusText.textContent = text ?? "";
  };

  const body = el("div", { class: "import-wizard-body image-import-body" });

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
    const photo = el("img", { class: "image-import-photo", alt: "", draggable: "false", src: s.imageUrl }) as HTMLImageElement;
    let box: { x: number; y: number; w: number; h: number } | null = null;
    let grid: HTMLElement | null = null;

    // Loupe magnifier for inspecting and nudging corners precisely. Bigger than the other loupes,
    // to fit its nudge buttons (see .loupe-container).
    const magSize = 180;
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

    const onCalibrationChange = () => {
      if (!box || gridSettings.points.length < 4) return;
      s.calibration = {
        points: toPhoto(gridSettings.points.slice(0, 4)),
        width: gridSettings.width,
        height: gridSettings.height,
        unit: gridSettings.unit,
      };
      saveStored(s);
    };

    let repeatTimer: ReturnType<typeof setTimeout> | null = null;
    let intervalTimer: ReturnType<typeof setInterval> | null = null;
    let repeatCount = 0;

    const stopNudge = () => {
      if (repeatTimer) { clearTimeout(repeatTimer); repeatTimer = null; }
      if (intervalTimer) { clearInterval(intervalTimer); intervalTimer = null; }
      repeatCount = 0;
    };

    const nudge = (direction: "up" | "right" | "down" | "left", mult: number = 1) => {
      const indices = (grid as any)?.getFocusIndices?.() ?? [0];
      nudgeCalibrationPoints(gridSettings, indices.length ? indices : [0], direction, mult);
      onCalibrationChange();
      (grid as any)?.updateUI?.();
    };

    const startNudge = (direction: "up" | "right" | "down" | "left", e: PointerEvent) => {
      stopNudge();
      e.preventDefault();
      e.stopPropagation();
      const mult = e.shiftKey ? 10 : 1;
      nudge(direction, mult);
      repeatCount = 0;
      repeatTimer = setTimeout(() => {
        intervalTimer = setInterval(() => {
          repeatCount++;
          const px = e.shiftKey ? 10 : heldNudgePixels(repeatCount);
          nudge(direction, px);
        }, 100);
      }, 400);
    };

    const createLoupeButton = (direction: "up" | "right" | "down" | "left", iconName: IconName, title: string) => {
      const btn = el("button", {
        type: "button",
        class: `btn-ghost icon-only loupe-nudge-btn loupe-nudge-${direction}`,
        title,
        "aria-label": title,
        onpointerdown: (e: PointerEvent) => {
          (btn as HTMLElement).setPointerCapture?.(e.pointerId);
          startNudge(direction, e);
        },
        onpointerup: stopNudge,
        onpointercancel: stopNudge,
        onpointerleave: stopNudge,
        onclick: (e: MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
        },
      }, [
        icon(iconName),
      ]);
      return btn;
    };

    const loupeContainer = el("div", {
      class: "loupe-container",
      style: "display: none;",
    }, [
      magnifier,
      createLoupeButton("up", "keyboard_arrow_up", t("MovementPad.up")),
      createLoupeButton("right", "keyboard_arrow_right", t("MovementPad.right")),
      createLoupeButton("down", "keyboard_arrow_down", t("MovementPad.down")),
      createLoupeButton("left", "keyboard_arrow_left", t("MovementPad.left")),
    ]);
    element.appendChild(loupeContainer);
    const callout = createMagnifierCallout(element);
    // Where the mouse is: a corner can be grabbed off-centre, and the loupe mustn't cover the cursor.
    let mouse: { x: number; y: number } | undefined;
    const trackMouse = (e: PointerEvent) => {
      mouse = e.pointerType === "mouse" ? { x: e.clientX, y: e.clientY } : undefined;
    };
    element.addEventListener("pointermove", trackMouse, { capture: true });
    element.addEventListener("pointerdown", trackMouse, { capture: true });
    cleanups.push(() => {
      stopNudge();
      loupeContainer.remove();
      callout.destroy();
    });

    const updateLoupe = (screenX: number, screenY: number, active: boolean) => {
      if (
        !active ||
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
        loupeContainer.style.display = "none";
        callout.hide();
        return;
      }
      const magPos = callout.place(screenX, screenY, magSize, { margin: 24, pointer: mouse, pointerType: mouse && "mouse" });
      loupeContainer.style.left = `${magPos.left}px`;
      loupeContainer.style.top = `${magPos.top}px`;
      loupeContainer.style.display = "block";

      const dpr = window.devicePixelRatio || 1;
      if (magCanvas.width !== magSize * dpr || magCanvas.height !== magSize * dpr) {
        magCanvas.width = magSize * dpr;
        magCanvas.height = magSize * dpr;
      }
      const magCtx = magCanvas.getContext("2d");
      const pr = photo.getBoundingClientRect();
      if (magCtx && pr.width > 0 && pr.height > 0) {
        magCtx.save();
        magCtx.fillStyle = "#ffffff";
        magCtx.fillRect(0, 0, magCanvas.width, magCanvas.height);

        const localX = screenX - pr.left;
        const localY = screenY - pr.top;
        const scaleX = (photo.naturalWidth || pr.width) / pr.width;
        const scaleY = (photo.naturalHeight || pr.height) / pr.height;
        const photoX = localX * scaleX;
        const photoY = localY * scaleY;

        const zoom = 4;
        const srcW = (magSize / zoom) * scaleX;
        const srcH = (magSize / zoom) * scaleY;
        let sx = photoX - srcW / 2;
        let sy = photoY - srcH / 2;
        let sw = srcW;
        let sh = srcH;
        let dx = 0;
        let dy = 0;
        let dw = magCanvas.width;
        let dh = magCanvas.height;

        if (sx < 0) {
          const diff = -sx;
          dx += (diff / sw) * dw;
          dw -= (diff / sw) * dw;
          sw -= diff;
          sx = 0;
        }
        if (sy < 0) {
          const diff = -sy;
          dy += (diff / sh) * dh;
          dh -= (diff / sh) * dh;
          sh -= diff;
          sy = 0;
        }
        const natW = photo.naturalWidth || pr.width;
        const natH = photo.naturalHeight || pr.height;
        if (sx + sw > natW) {
          const diff = (sx + sw) - natW;
          dw -= (diff / sw) * dw;
          sw -= diff;
        }
        if (sy + sh > natH) {
          const diff = (sy + sh) - natH;
          dh -= (diff / sh) * dh;
          sh -= diff;
        }
        if (sw > 0 && sh > 0 && dw > 0 && dh > 0) {
          magCtx.drawImage(photo, sx, sy, sw, sh, dx, dy, dw, dh);
        }
        magCtx.restore();
      }

      callout.update(screenX, screenY, magPos.left, magPos.top, magSize, 4);
    };

    const toScreen = (pts: Point[]) => pts.map((p) => ({ x: box!.x + p.x * box!.w, y: box!.y + p.y * box!.h }));
    const toPhoto = (pts: Point[]) => pts.map((p) => ({ x: (p.x - box!.x) / box!.w, y: (p.y - box!.y) / box!.h }));

    /** Places the photo and its corners for the space there is. */
    const layout = () => {
      if (!s.natural) return;
      box = getFitBox(s.natural);
      Object.assign(photo.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
      if (!s.withoutSize && grid) {
        gridSettings.points = toScreen(s.calibration.points);
        (grid as any).updateUI?.();
      }
    };

    if (s.withoutSize) {
      body.appendChild(photo);
    } else {
      grid = renderCalibrateGrid(gridSettings, {
        theme: "light",
        onUpdate: onCalibrationChange,
        onSave: onCalibrationChange,
        onDragHandle: updateLoupe,
        onResetPoints: () => {
          s.calibration = { ...s.calibration, points: defaultPoints() };
          if (box) gridSettings.points = toScreen(s.calibration.points);
        },
        isLoaded: () => !!box,
        content: [photo],
      });
      grid.classList.add("image-import-grid");
      body.appendChild(grid);
    }

    const onLoad = () => {
      s.natural = { width: photo.naturalWidth, height: photo.naturalHeight };
      layout();
    };
    if (photo.complete && photo.naturalWidth) onLoad();
    else photo.addEventListener("load", onLoad, { once: true });

    const ro = new ResizeObserver(() => layout());
    ro.observe(body);
    cleanups.push(() => ro.disconnect());
  } else {
    // Enhance: the straightened photo as it will be saved, with the clean-up applied.
    const preview = el("img", { class: "image-import-result", alt: "", draggable: "false" }) as HTMLImageElement;
    const zoomWrapper = el("div", {
      class: "image-import-zoom-wrapper",
    }, [preview]);
    body.appendChild(zoomWrapper);

    let resultSize: { width: number; height: number } | null = null;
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
    };

    zoomAtCenter = (factor: number) => {
      const rect = body.getBoundingClientRect();
      applyWorkspaceZoom({ workspace: body, getState: () => wsState, updateTransform }, factor, rect.width / 2, rect.height / 2);
    };

    fitEnhance = () => {
      wsState.zoomScale = 1;
      wsState.panX = 0;
      wsState.panY = 0;
      updateTransform();
    };

    const layout = () => {
      if (!resultSize) return;
      const box = getFitBox(resultSize);
      Object.assign(preview.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
      updateTransform();
    };

    const cleanupGestures = setupWorkspaceGestures({
      workspace: body,
      getState: () => wsState,
      updateTransform,
    });
    cleanups.push(cleanupGestures);

    (async () => {
      try {
        // Straightened for these corners already (the toolbar then has its size)?
        const hadSize = !!s.unwarped && s.unwarpKey === calibrationKey(s.calibration);
        const unwarped = await ensureUnwarped(s, setStatus);
        // The toolbar shows the size once it's known.
        if (!hadSize) {
          setStatus(null);
          state.triggerNotify();
          return;
        }
        const { svgString, widthIn, heightIn } = buildUnwarpedSvg(unwarped, s.enhance);
        if (s.previewUrl) URL.revokeObjectURL(s.previewUrl);
        s.previewUrl = URL.createObjectURL(new Blob([svgString], { type: "image/svg+xml" }));
        resultSize = { width: widthIn, height: heightIn };
        preview.src = s.previewUrl;
        layout();
        setStatus(null);
      } catch (err) {
        console.error("Couldn't straighten the photo", err);
        setStatus(null);
        preview.replaceWith(el("p", { class: "image-import-error" }, [t("ImageImport.failed")]));
      }
    })();
    const ro = new ResizeObserver(() => layout());
    ro.observe(body);
    cleanups.push(() => ro.disconnect());
  }

  // ---- Actions. ----
  const refresh = () => state.triggerNotify();

  const rotate = async () => {
    if (!state.fileData || rotating) return;
    rotating = true;
    setStatus(t("ImageImport.rotating"));
    try {
      const rotated = await rotateImageBlob(state.fileData as Blob, 90);
      const file = new File([rotated], s.fileName, { type: rotated.type || "image/jpeg", lastModified: Date.now() });
      // The corners stay on the same spots of the photo and rectangle width/height swap for 90deg turn.
      s.calibration = {
        ...s.calibration,
        points: rotatePointsClockwise(s.calibration.points),
        width: s.calibration.height,
        height: s.calibration.width,
      };
      URL.revokeObjectURL(s.imageUrl);
      s.imageUrl = URL.createObjectURL(file);
      s.natural = null;
      s.unwarped = null;
      s.unwarpKey = "";
      s.zoomScale = 1;
      s.panX = 0;
      s.panY = 0;
      state.fileData = file;
      saveStored(s);
      await saveFileToIDB(file);
    } finally {
      rotating = false;
      setStatus(null);
      refresh();
    }
  };

  const resetCorners = () => {
    s.calibration = { ...s.calibration, points: defaultPoints() };
    saveStored(s);
    refresh();
  };

  const goTo = (step: Step) => {
    if (s.step === step) return;
    if (step === "enhance") s.withoutSize = false;
    s.step = step;
    refresh();
  };

  const save = async (): Promise<boolean> => {
    try {
      setStatus(t("ImageImport.saving"));
      let svgString: string;
      if (s.withoutSize) {
        const img = await loadImage(state.fileData as Blob);
        const w = img.naturalWidth || 1000;
        const h = img.naturalHeight || 1000;
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(state.fileData as Blob);
        });
        const widthIn = (w / 96).toFixed(2);
        const heightIn = (h / 96).toFixed(2);
        svgString = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" width="${widthIn}in" height="${heightIn}in">\n  <image href="${dataUrl}" xlink:href="${dataUrl}" x="0" y="0" width="${w}" height="${h}" />\n</svg>`;
      } else {
        const unwarped = await ensureUnwarped(s, setStatus);
        const res = buildUnwarpedSvg(unwarped, s.enhance);
        svgString = res.svgString;
      }
      const name = s.fileName.replace(/\.[^/.]+$/, "") + ".svg";
      if (state.fileHandle && !(state.fileHandle as any).name?.toLowerCase().endsWith(".svg")) {
        state.fileHandle = null;
      }
      const { saveFileDirectly, isFileSystemAccessSupported } = await import("@/lib/file-system");
      if (isFileSystemAccessSupported() && (typeof navigator === "undefined" || !navigator.webdriver || state.fileHandle)) {
        const saved = await saveFileDirectly(svgString, name);
        if (!saved) {
          setStatus(null);
          return false;
        }
      } else {
        const file = new File([svgString], name, { type: "image/svg+xml", lastModified: Date.now() });
        const saved = await saveFileToIDB(file, svgString);
        state.fileData = saved.data;
        state.currentFileName = saved.name;
        state.currentSvg = svgString;
        state.thumbnail = svgString;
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

  const confirmExitIfNeeded = (proceed: () => void) => {
    if (isSaved || !isRasterImageName(state.currentFileName)) {
      proceed();
      return;
    }
    promptSaveSvgModal({
      onSave: async () => {
        const ok = await save();
        if (ok) {
          proceed();
        }
      },
      onDiscard: () => {
        proceed();
      },
    });
  };

  state.onNavigateRequest = (_newView, proceed) => {
    confirmExitIfNeeded(proceed);
  };
  cleanups.push(() => {
    state.onNavigateRequest = null;
  });

  /** Removes the calibration grid to use the photo without calibration. */
  const useWithoutSize = () => {
    s.withoutSize = true;
    refresh();
  };

  // ---- Rail: the two steps, then Save and Exit. ----
  const railTab = (step: Step, iconName: IconName, label: string, title: string) =>
    el("button", {
      class: `import-step-dot import-rail-tab ${s.step === step ? "active" : ""}`,
      title,
      "aria-label": label,
      "aria-pressed": String(s.step === step),
      onclick: () => goTo(step),
    }, [
      icon(iconName, { class: "import-rail-icon", style: "font-size: 20px;" }),
      el("span", {}, [label]),
    ]);
  const railButton = (cls: string, iconName: IconName, label: string, title: string, onclick: () => void) =>
    el("button", { class: `import-step-dot ${cls}`, title, "aria-label": label, onclick }, [
      icon(iconName, { class: "import-rail-icon", style: "font-size: 20px;" }),
      el("span", {}, [label]),
    ]);
  state.headerToolbar = el("div", { class: "rail-toolbar import-wizard-header" }, [
    el("div", { class: "import-rail-actions" }, [
      railTab("calibrate", "perspective", t("ImageImport.calibrate"), t("ImageImport.calibrateTitle")),
      railTab("enhance", "auto_fix_high", t("ImageImport.enhance"), t("ImageImport.enhanceTitle")),
    ]),
    el("div", { class: "import-rail-actions import-rail-bottom" }, [
      railButton("import-rail-import", "save", t("ImageImport.save"), t("ImageImport.saveTitle"), save),
      railButton("import-rail-exit", "arrow_back", t("ImageImport.exit"), t("ImageImport.exitTitle"), () => { state.view = "load"; }),
    ]),
  ]);
  state.headerActions = [];

  // ---- Top toolbar for the step. ----
  const content: HTMLElement[] = [];
  if (s.step === "calibrate") {
    content.push(
      el("button", {
        class: "btn-ghost icon-only",
        title: withShortcut(t("ImageImport.rotate"), "rotatePhoto"),
        "data-label": t("ImageImport.rotateLabel"),
        onclick: rotate,
      }, [icon("rotate_right")]),
    );
    if (!s.withoutSize) {
      content.push(
        el("button", {
          class: "btn-ghost",
          title: t("ImageImport.resetLabel"),
          onclick: resetCorners,
        }, [t("ImageImport.resetLabel")]),
        el("button", { class: "btn-ghost image-import-skip", title: t("ImageImport.useWithoutSizeTitle"), onclick: useWithoutSize }, [
          t("ImageImport.useWithoutSize"),
        ]),
        el("span", { class: "drafting-hint" }, [t("ImageImport.calibrateHint")]),
      );
    } else {
      content.push(
        el("button", {
          class: "btn-ghost image-import-skip",
          title: t("ImageImport.calibrateSizeTitle"),
          onclick: () => {
            s.withoutSize = false;
            refresh();
          },
        }, [t("ImageImport.calibrateSize")]),
      );
    }
  } else {
    const e = s.enhance;
    const setEnhance = (patch: Partial<ImageEnhanceSettings>) => {
      s.enhance = { ...s.enhance, ...patch };
      saveStored(s);
      refresh();
    };
    const toggle = (on: boolean, iconName: IconName, label: string, title: string, onclick: () => void) =>
      el("button", { class: `btn-ghost ${on ? "active" : ""}`, title, "aria-pressed": String(on), onclick }, [
        icon(iconName),
        el("span", {}, [label]),
      ]);
    const lineWeightPrefix = icon("line_weight");
    content.push(
      el("button", {
        class: "btn-ghost icon-only",
        title: withShortcut(t("ImageImport.rotate"), "rotatePhoto"),
        "data-label": t("ImageImport.rotateLabel"),
        onclick: rotate,
      }, [icon("rotate_right")]),
      toggle(e.cropToGrid, "crop", t("ImageImport.crop"), t("ImageImport.cropTitle"), () => setEnhance({ cropToGrid: !e.cropToGrid })),
      toggle(e.cleanBackground, "auto_fix_high", t("ImageImport.clean"), t("ImageImport.cleanTitle"), () => setEnhance({ cleanBackground: !e.cleanBackground })),
      renderStepper(
        e.erode,
        0,
        10,
        (v) => setEnhance({ erode: v }),
        1,
        false,
        undefined,
        { prefix: lineWeightPrefix, title: t("ImageImport.thicken") }
      ),
    );
    if (s.unwarped) {
      const { physW, physH, ppi } = s.unwarped;
      const f = s.calibration.unit === "cm" ? 2.54 : 1;
      const fmt = (px: number) => (Math.round((px / ppi) * f * 10) / 10).toString();
      content.push(el("span", { class: "drafting-hint" }, [
        `${t("ImageImport.size")} ${fmt(physW)} × ${fmt(physH)} ${s.calibration.unit}`,
      ]));
    }
  }
  const scrollContainer = el("div", { class: "toolbar-menu-content" }, content);
  createScrollFade(scrollContainer, "x");
  attachScrollPersistence(scrollContainer, `image-import-toolbar-${s.step}`, "x");
  const toolbar = el("div", { class: "app-toolbar" }, [el("div", { class: "toolbar-section" }, [scrollContainer])]);

  // ⌘] (Ctrl+] elsewhere) turns the photo, like turning a pattern.
  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.isContentEditable)) return;
    const shortcut = findShortcut(e, "import");
    if (shortcut === "rotatePhoto") {
      e.preventDefault();
      rotate();
    } else if (s.step === "enhance") {
      if (shortcut === "zoomIn") {
        e.preventDefault();
        zoomAtCenter?.(1.25);
      } else if (shortcut === "zoomOut") {
        e.preventDefault();
        zoomAtCenter?.(0.8);
      } else if (shortcut === "fit" || shortcut === "actualSize") {
        e.preventDefault();
        fitEnhance?.();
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

  const importStrip = el("div", { class: "import-panel-strip" }, [toolbar]);
  makeFloatingDraggable(importStrip, { id: "import-toolbar", orientation: "horizontal" });

  element.append(importStrip, body, status);

  return {
    element,
    destroy: () => cleanups.forEach((c) => c()),
  };
}

/** The straightened photo for the current corners, worked out once per calibration. */
async function ensureUnwarped(s: Session, setStatus: (text: string | null) => void): Promise<UnwarpedImageData> {
  const key = calibrationKey(s.calibration);
  if (s.unwarped && s.unwarpKey === key) return s.unwarped;
  if (!state.fileData) throw new Error("No photo");
  setStatus(t("ImageImport.straightening"));
  // Let the status show before the (synchronous, heavy) work starts.
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  s.unwarped = await unwarpImage(state.fileData as Blob, s.calibration);
  s.unwarpKey = key;
  return s.unwarped;
}
