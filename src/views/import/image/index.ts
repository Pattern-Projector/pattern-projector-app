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
import { afterPaint } from "@/lib/opening";
import { renderStepper } from "@/components/stepper";
import { renderButton } from "@/components/button";
import { renderToolbarGroup } from "@/components/toolbar";
import { anchoredPopover } from "@/components/anchored-popover";
import { withShortcut, findShortcut } from "@/lib/shortcuts";
import { setupWorkspaceGestures, applyWorkspaceZoom } from "@/lib/workspace";
import { invalidateLoadViewCache } from "@/views/load";
import { isRasterImageName } from "@/lib/file-utils";
import { consumePendingImportTarget, openPatternMode, peekPendingImportTarget } from "@/lib/navigation";
import {
  buildUnwarpedSvg,
  cropRect,
  rotatePointsClockwise,
  type ImageEnhanceSettings,
} from "@/lib/image-unwarp";
import "@/views/import/toolbar.css";
import "@/components/stepper/index.css";
import "./style.css";
import { icon, spinner, type IconName } from "@/lib/icons";
import {
  WHOLE_VIEW,
  ensureGl,
  ensureResult,
  getSession,
  isCurrentSession,
  saveStored,
  setDefaultCalibration,
  type View,
} from "./session";
import { renderCalibrateStep } from "./calibrate-step";
import { renderCalibrateUnitDropdown, setCalibrationUnit } from "@/components/calibrate-grid/unit";
import { renderResultStep } from "./result-step";
import type { StepEnv } from "./step-env";

/** The one key handler for this view, so drawing it again doesn't pile them up. */
let activeKeyHandler: ((e: KeyboardEvent) => void) | null = null;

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
    if (isCurrentSession(s) && (state.view !== "import" || state.currentFileName !== s.fileName)) {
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

  const env: StepEnv = { s, element, body, gl, cleanups, setUpZoom, getFitBox, setStatus };
  if (s.step === "calibrate") {
    const step = renderCalibrateStep(env);
    redrawCalibrate = step.redraw;
    dismissLoupe = step.dismissLoupe;
  } else {
    renderResultStep(env);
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
      await afterPaint();
      const plan = await ensureResult(s, setStatus);
      setStatus(t("Common.saving"));
      await afterPaint();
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

  const changeUnit = (unit: "in" | "cm") => {
    setCalibrationUnit(s.calibration, unit);
    saveStored(s);
    refresh();
  };

  const resetGroup = renderToolbarGroup([
    ...(s.step === "calibrate" ? [renderCalibrateUnitDropdown(s.calibration.unit, changeUnit)] : []),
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
