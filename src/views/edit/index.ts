/**
 * The edit view: changing the pattern itself (paper.js). The tools on the rail and their options
 * along the top, in the project view's style; the pattern's pieces, history and downloads in a
 * drawer floating in the top right below the toolbar. Save puts the edited pattern back in the library.
 */
import { blockPressAndHoldMenu } from "../../lib/gestures";
import { consumePendingEditTool, openPatternMode, setBeforeLeavingEdit } from "@/lib/navigation";
import "./style.css";
import { state, type ViewResult } from "@/state";
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createEditCanvas } from "@/views/edit/canvas";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderEditRail, renderEditToolbar, renderDrawerToggle, type EditActions } from "@/views/edit/toolbar";
import type { ShortcutId } from "@/lib/shortcuts";
import { renderEditDrawer, selectDrawerTab, getPatternDrawerScrollKey, loadPatternDrawerOpen, savePatternDrawerOpen } from "@/views/edit/drawer";
import { placeEditDrawer } from "@/views/edit/drawer-place";
import { autoOpenFindPiecesWizardIfEligible, closeFindPiecesWizard, isFindPiecesWizardActive, resetDiscoveryCache } from "@/views/edit/find-pieces";
import { cancelJoiningPieces } from "@/views/edit/join-pieces";
import { setCuttingOpener, setOpenCuttingPiece } from "@/views/edit/cutting";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { renderToolbarStrip } from "@/components/toolbar";
import { saveScrollPosition, restoreScrollPosition } from "@/lib/scroll-persistence";
import { getProject, getProjectWithContent } from "@/lib/storage";
import {
  acquireProjectLock,
  getRuntimeSaveState,
  handleSaveStatusAction,
  isFileSystemAccessSupported,
  savePattern,
  subscribeSaveState,
} from "@/lib/save";
import { getProjectSaveStatus, isProjectInFile, isSaveProblem } from "@/lib/save-status";
import { renderSaveStatus } from "@/components/save-status";
import { isNativePlatform } from "@/lib/native-file-picker";
import { spinner } from "@/lib/icons";
import { loadSymbolFont } from "@/lib/symbol-font";

/** The pattern the history is for; it starts again for another pattern. */
let historyFile: string | null = null;
let backupNudgeShownThisSession = false;
const NUDGE_CHANGES = 25;
const NUDGE_MS = 15 * 60 * 1000;

export async function renderEditView(): Promise<ViewResult> {
  let destroyed = false;
  const fileName = state.currentFileName || (state.fileData as File | null)?.name || "";
  let drawerOpen = loadPatternDrawerOpen(fileName);

  const strip = renderToolbarStrip([], { className: "edit-panel-strip" });
  const drawerSlot = el("div", { class: "edit-drawer-slot" });
  const unplaceDrawer = placeEditDrawer(drawerSlot);
  const drawerToggleSlot = el("div", { class: "edit-drawer-toggle-slot" });
  const status = el("div", { class: "full-page-loader", style: "display: none;" }, [
    spinner({ class: "spinner" }),
    el("div", { class: "loading-text" }, [t("Common.loading")]),
  ]);
  const container = el("div", { class: "view-edit" });
  blockPressAndHoldMenu(container);

  let actions!: EditActions;
  let isDirty = false;
  let autosaveTimer: number | null = null;
  let nativeHomeTimer: number | null = null;
  let isSaving = false;
  let saveQueued = false;
  let changesSinceFile = 0;
  /** The changes the app's own copy has (changesSinceFile when it was saved): none newer, nothing to save on leaving. */
  let keptChanges = -1;
  let firstUnsavedEditAt: number | null = null;
  /** The pattern's latest changes aren't in a file: the Save button shows its dot. */
  let notInFile = false;
  const releaseProjectLock = acquireProjectLock(state.currentProjectId);
  const statusSlot = el("div", { class: "edit-status-slot" });

  /** The dot on Save: there are changes that aren't in a file yet. */
  const syncSaveDot = () => {
    const show = isDirty || notInFile;
    if (actions) actions.isDirty = show;
    // Save is on the rail and in the drawer.
    [document, container].forEach((root) =>
      root.querySelectorAll(".btn-edit-save").forEach((btn) => btn.classList.toggle("is-dirty", show)),
    );
  };

  /** Keeps the Undo and Redo buttons enabled/disabled without rebuilding the drawer or toggle bar. */
  const syncUndoRedoButtons = () => {
    const undoDisabled = !Engine.canUndo();
    const redoDisabled = !Engine.canRedo();
    [document, container].forEach((root) => {
      root.querySelectorAll<HTMLButtonElement>(".btn-edit-undo").forEach((btn) => {
        btn.disabled = undoDisabled;
      });
      root.querySelectorAll<HTMLButtonElement>(".btn-edit-redo").forEach((btn) => {
        btn.disabled = redoDisabled;
      });
    });
  };

  /** Shown only when saving has gone wrong. Otherwise the dot on Save says enough. */
  const refreshSaveStatusChip = async () => {
    if (destroyed) return;
    const projectId = state.currentProjectId;
    const record = projectId ? await getProject(projectId) : undefined;
    if (destroyed) return;
    notInFile = !isProjectInFile(record);
    syncSaveDot();
    const rt = getRuntimeSaveState(projectId);
    const status = getProjectSaveStatus({
      record: record ?? { name: state.currentFileName || "pattern.svg", revision: 1 },
      permission: rt.permission,
      isSaving: rt.isSaving,
      workingCopyFailed: rt.workingCopyFailed,
      homeWriteFailed: rt.homeWriteFailed,
      fileChangedOutside: rt.fileChangedOutside,
      supportsFilePicker: isFileSystemAccessSupported() && (typeof navigator === "undefined" || !navigator.webdriver),
    });
    if (!isSaveProblem(status.kind)) {
      statusSlot.replaceChildren();
      return;
    }
    statusSlot.replaceChildren(
      renderSaveStatus({
        status,
        variant: "chip",
        onAction: async (action) => {
          if (!state.currentProjectId) return;
          const svg = Engine.exportSVG();
          const saved = await handleSaveStatusAction(state.currentProjectId, action, svg || undefined);
          if (saved) markClean();
          void refreshSaveStatusChip();
        },
      }),
    );
  };

  const unsubscribeSaveState = subscribeSaveState(() => {
    void refreshSaveStatusChip();
  });

  const updateDirtyIndicator = () => {
    syncSaveDot();
    void refreshSaveStatusChip();
  };

  const markClean = () => {
    isDirty = false;
    changesSinceFile = 0;
    keptChanges = -1;
    firstUnsavedEditAt = null;
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    updateDirtyIndicator();
  };

  const scheduleAutosave = () => {
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
    }
    autosaveTimer = window.setTimeout(() => {
      autosaveTimer = null;
      void triggerAutosave();
    }, 2000);

    if (isNativePlatform()) {
      if (nativeHomeTimer) {
        window.clearTimeout(nativeHomeTimer);
      }
      nativeHomeTimer = window.setTimeout(() => {
        nativeHomeTimer = null;
        if (!destroyed && isDirty) {
          void save({ silent: true });
        }
      }, 10000);
    }
  };

  const triggerAutosave = async () => {
    if (destroyed || !isDirty) return;
    if (isSaving) {
      saveQueued = true;
      return;
    }
    isSaving = true;
    try {
      await save({ silent: true, workingCopyOnly: isNativePlatform() });
    } finally {
      isSaving = false;
      if (saveQueued) {
        saveQueued = false;
        scheduleAutosave();
      }
    }
  };

  const markDirty = () => {
    if (!isDirty) {
      isDirty = true;
      updateDirtyIndicator();
    }
    changesSinceFile++;
    if (firstUnsavedEditAt === null) {
      firstUnsavedEditAt = Date.now();
    }
    // One reminder a session, after a good stretch of work that isn't in a file.
    if (
      !backupNudgeShownThisSession &&
      notInFile &&
      (changesSinceFile >= NUDGE_CHANGES || Date.now() - firstUnsavedEditAt >= NUDGE_MS)
    ) {
      backupNudgeShownThisSession = true;
      showToast(t("Files.backupNudge"));
    }
    scheduleAutosave();
  };

  Engine.setHistoryHooks({
    onChange: () => {
      markDirty();
      syncUndoRedoButtons();
    },
  });

  const canvas = createEditCanvas({
    onUIUpdate: () => refreshUI(),
    onSave: () => void handleManualSave(),
    onShortcut: (id) => handleShortcut(id),
    onFabricPicked: () => {
      if (!drawerOpen) {
        drawerOpen = true;
        savePatternDrawerOpen(drawerOpen, fileName);
      }
      selectDrawerTab("fabrics");
      requestAnimationFrame(() => drawerSlot.querySelector(".edit-fabric-open")?.scrollIntoView({ block: "nearest" }));
    },
  });

  /** As on the rail: a tool's key turns it on, or goes back to Select if it's already on. */
  const pickTool = (tool: Engine.EditSettings["activeTool"]) => {
    const inMode =
      (Engine.settings.activeTool === "alter" && AlterEngine.alterState.mode !== "none") ||
      isFindPiecesWizardActive();
    if (inMode) return;
    setTool(Engine.settings.activeTool === tool && tool !== "select" ? "select" : tool);
  };

  /** Zooms in or out about the middle of the canvas, as far as the scroll wheel goes. */
  // Stamps are text in a font that loads late: draw them again once it's there.
  void loadSymbolFont().then(() => {
    if (!destroyed) canvas.renderDrawings();
  });

  const zoomBy = (factor: number) => {
    const s = Engine.settings;
    const zoom = Math.max(0.1, Math.min(s.zoom * factor, 10));
    const ratio = zoom / s.zoom;
    s.panX *= ratio;
    s.panY *= ratio;
    s.zoom = zoom;
    Engine.saveSettings();
    canvas.updateTransform();
    canvas.renderDrawings();
  };

  /** Keys from the shortcut registry the canvas passes on: the tools, turn, flip and zoom. */
  const handleShortcut = (id: ShortcutId): boolean => {
    switch (id) {
      case "editSelect": pickTool("select"); return true;
      case "line": pickTool("trace"); return true;
      case "editPoints": pickTool("node"); return true;
      case "rectangle": pickTool("rectangle"); return true;
      case "text": pickTool("text"); return true;
      case "editNotch": pickTool("notch"); return true;
      case "editStamps": pickTool("stamp"); return true;
      case "editSeamAllowance": pickTool("seam_allowance"); return true;
      case "editMeasure": pickTool("guideline"); return true;
      case "rotateCW": actions.rotate(); return true;
      case "flipH": actions.flipH(); return true;
      case "editFlipV": actions.flipV(); return true;
      case "zoomIn": zoomBy(1.25); return true;
      case "zoomOut": zoomBy(1 / 1.25); return true;
      case "fit": fitToScreen(); return true;
      default: return false;
    }
  };

  if (fileName) await Engine.loadSettings(fileName);
  const requestedTool = consumePendingEditTool();
  if (requestedTool === "trace") {
    Engine.settings.activeTool = "trace";
  }

  /** The whole pattern and the fabrics beside it in view, or just `target`. */
  const fitToScreen = (target?: paper.Rectangle) => {
    const ws = canvas.workspace;
    const vw = ws.clientWidth || 800;
    const vh = ws.clientHeight || 600;
    // The pattern and the fabrics beside it.
    let bounds: paper.Rectangle | null = target?.clone() ?? null;
    if (!target) for (const { rect } of Engine.fabricPages()) bounds = bounds ? bounds.unite(rect) : rect.clone();
    if (!target) Engine.paperScope?.project?.layers.forEach((layer) => {
      if (layer.name === "Background" || !layer.visible) return;
      const lb = Engine.getLayerContentBounds(layer);
      if (lb && lb.width > 0 && lb.height > 0) bounds = bounds ? bounds.unite(lb) : lb.clone();
    });
    if ((!bounds || bounds.width <= 0 || bounds.height <= 0) && Engine.settings.svgBounds) {
      const sb = Engine.settings.svgBounds;
      if (sb.width > 0 && sb.height > 0) {
        bounds = new Engine.paperScope!.Rectangle(sb.x, sb.y, sb.width, sb.height);
      }
    }
    const b = bounds as paper.Rectangle | null;
    // Clear of the rail, the top toolbar and the drawer.
    const insetLeft = railInset();
    const insetTop = strip.getBoundingClientRect().height || 0;
    const insetRight = drawerOpen ? drawerSlot.getBoundingClientRect().width : 0;
    const availW = Math.max(100, vw - insetLeft - insetRight);
    const availH = Math.max(100, vh - insetTop);
    const targetW = b ? Math.max(100, b.width) : 100;
    const targetH = b ? Math.max(100, b.height) : 100;
    const cx = b ? b.center.x : 0;
    const cy = b ? b.center.y : 0;
    const zoom = Math.max(0.02, Math.min((availW * 0.9) / targetW, (availH * 0.9) / targetH, 2));
    const s = Engine.settings;
    s.zoom = Math.round(zoom * 1000) / 1000;
    // The canvas centre, shifted to the middle of the space left.
    const offsetX = (insetLeft - insetRight) / 2;
    const offsetY = insetTop / 2;
    s.panX = -cx * s.zoom + offsetX;
    s.panY = -cy * s.zoom + offsetY;
    Engine.saveSettings();
    canvas.updateTransform();
    canvas.renderDrawings();
  };

  const railInset = () => {
    const rail = document.querySelector(".app-rail");
    const ws = canvas.workspace.getBoundingClientRect();
    if (!rail) return 0;
    const r = rail.getBoundingClientRect();
    return r.right > ws.left && r.left <= ws.left + 24 ? r.right - ws.left : 0;
  };

  /** Brings in the pattern's SVG the first time it's edited. */
  const importInitialSvg = async (svg: string, name: string): Promise<void> => {
    const scope = Engine.paperScope;
    if (!scope?.project) return;
    // A pattern saved with its layout: the fabric it was laid out on.
    const saved = Engine.readLayoutMetadata(svg);
    if (saved) Engine.settings.fabrics = saved.fabrics;
    const { svg: prepared, wPx, hPx, viewBoxStr, layers, hiddenPieces } = Engine.prepareSvgForPaperImport(svg, [], { cleanUp: true });
    Engine.settings.patternLayers = layers;
    const detectedBg = Engine.detectSvgBackground(svg);
    Engine.settings.svgBackgroundColor = detectedBg || "#ffffff";
    const { inlineStyles } = await import("@/worker/svg-processor");
    const finalSvg = inlineStyles(prepared);
    await new Promise<void>((resolve) => {
      scope.project.importSVG(finalSvg, {
        onLoad: async (item: paper.Item) => {
          if (!item) return resolve();

          const rasters = await Engine.waitForImportedRasters(item);
          const { scale, vb } = Engine.scaleImportedSvg(item, scope, { wPx, hPx, viewBoxStr });
          item.name = name;
          if (vb && vb.length >= 4 && vb[2] > 0 && vb[3] > 0) {
            const sc = isFinite(scale) && scale > 0 ? scale : 1;
            Engine.settings.svgBounds = {
              x: 0,
              y: 0,
              width: vb[2] * sc,
              height: vb[3] * sc,
            };
          } else if (wPx && hPx) {
            Engine.settings.svgBounds = {
              x: 0,
              y: 0,
              width: wPx,
              height: hPx,
            };
          } else if (item.bounds.width > 0 && item.bounds.height > 0) {
            Engine.settings.svgBounds = {
              x: item.bounds.x,
              y: item.bounds.y,
              width: item.bounds.width,
              height: item.bounds.height,
            };
          }
          Engine.normalizeImportedStrokes(item, scope);
          // Laid out before the fabric was a page of its own: the pieces go back to where the
          // copies' places were measured from.
          const fabricCorner = Engine.takeLayoutFromImport(item);
          if (fabricCorner) {
            item.translate(fabricCorner.multiply(-1));
            if (Engine.settings.svgBounds) {
              Engine.settings.svgBounds.x -= fabricCorner.x;
              Engine.settings.svgBounds.y -= fabricCorner.y;
            }
          }
          Engine.settings.hiddenPieceNames = hiddenPieces;
          Engine.unpackImportedSvgLayers(item, name);
          // The copies on the fabrics, where the file has them.
          Engine.takeImportedPlacements();
          Engine.getPatternLayers().forEach((l) => (l.visible = Engine.isLayerVisible(l)));
          Engine.showPatternLayers();
          unclipPieces();

          rasters.forEach((r) => {
            r.on("load", () => {
              if (freshlyImported) {
                fitToScreen();
              } else {
                afterChange();
              }
            });
          });

          // The copies on its fabrics.
          Engine.syncLayoutCopies();
          // Saved first: the history starts from the pattern as it is (saveSettings keeps it in the settings).
          Engine.saveSettings();
          Engine.resetHistory(t("Edit.historyOpened"));
          historyFile = fileName;
          resolve();
        },
        onError: (err: unknown) => {
          console.error("Couldn't open the pattern for editing", err);
          resolve();
        },
      });
    });
  };

  /**
   * The SVG's page is a clipping mask round everything in it: anything drawn off the page would
   * be cut off (and the page's edge isn't the pattern's). The pieces aren't clipped.
   */
  const unclipPieces = () => {
    if (!Engine.paperScope?.project) return;
    Engine.paperScope.project.getItems({ match: (i: paper.Item) => !!i.clipMask }).forEach((c: paper.Item) => {
      c.clipMask = false;
      if (c.parent && "clipped" in c.parent) {
        (c.parent as paper.Group).clipped = false;
      }
      c.remove();
    });
    Engine.paperScope.project.getItems({
      match: (i: paper.Item) => (i.className === "Group" || i.className === "Layer") && (i as paper.Group).clipped,
    }).forEach((g) => {
      (g as paper.Group).clipped = false;
    });
  };
  unclipPieces();

  const hasRenderableContent = Engine.paperScope?.project?.layers.some(
    (l) =>
      l.name !== "Background" &&
      l.getItems({
        match: (i: paper.Item) => {
          if (i.data?.isHelper || i.name === "fabricBoundary") return false;
          if (i.className === "Path" || i.className === "CompoundPath") {
            return (i as paper.Path).segments?.length > 0;
          }
          if (i.className === "Shape" || i.className === "Raster" || i.className === "PointText") {
            return true;
          }
          return false;
        },
      }).length > 0,
  );
  let freshlyImported = false;
  if (!Engine.settings.paperJSON || !hasRenderableContent) {
    Engine.settings.paperJSON = undefined;
    let svg = state.currentSvg;
    if (!svg && state.currentProjectId) {
      const stored = await getProjectWithContent(state.currentProjectId);
      const text = stored?.data ? new TextDecoder().decode(stored.data) : "";
      if (text.includes("<svg")) svg = text;
    }
    if (!svg && state.fileData && (state.fileData.type?.includes("svg") || fileName.toLowerCase().endsWith(".svg"))) {
      svg = await state.fileData.text();
    }
    if (svg) {
      state.currentSvg = svg;
      status.style.display = "flex";
      await importInitialSvg(svg, t("Edit.patternPiece"));
      status.style.display = "none";
      freshlyImported = true;
    }
  } else if (state.currentSvg) {
    // Layers and pieces shown or hidden in the project view since.
    Engine.showAsInSvg(state.currentSvg);
  }

  // An embedded image with no traced lines opens with Pen active.
  const hasRaster =
    (Engine.paperScope?.project?.getItems({
      match: (i: paper.Item) => i.className === "Raster",
    }).length ?? 0) > 0;
  if (hasRaster && !Engine.hasVectorLineWork()) {
    Engine.settings.activeTool = "trace";
  }

  // The pattern comes back without the copies on its fabrics (they're never saved): made again,
  // back from another view too.
  Engine.syncLayoutCopies();
  if (historyFile !== fileName) {
    closeFindPiecesWizard();
    resetDiscoveryCache(fileName);
    Engine.resetHistory(t("Edit.historyOpened"));
    // Nothing picked on the fabrics of another pattern.
    Engine.setSelectedCopy(null);
    Engine.setSelectedFabric(null);
    historyFile = fileName;
  }

  // ---- Actions ----
  const afterChange = () => {
    canvas.renderDrawings();
    canvas.updateTransform();
    refreshUI();
  };

  const setTool = (tool: Engine.EditSettings["activeTool"]) => {
    const s = Engine.settings;
    // Another tool from the rail: the split is left first, and no piece's cutting stays open.
    if (isFindPiecesWizardActive()) closeFindPiecesWizard();
    cancelJoiningPieces();
    setOpenCuttingPiece(null);
    // A line being drawn is kept (finished) when the pen is put down.
    if (s.activeTool === "trace" && tool !== "trace" && Engine.activeTracePath) Engine.finishActiveTrace();
    // Another tool: an alteration being set up is cancelled.
    if (tool !== "alter" && AlterEngine.alterState.mode !== "none") AlterEngine.cancelAlteration();
    if (tool !== "trace" && tool !== "node") Engine.setActiveGrainlineItem(null);
    if (tool !== "seam_allowance" && Engine.activeSeamAllowancePath) Engine.setActiveSeamAllowancePath(null, -1);
    s.activeTool = tool;
    if (tool === "select") s.selectTool = "pointer";
    if (tool === "node") {
      s.nodeSelectTool = "pointer";
      if (!Engine.selectedPathForHandles) Engine.updatePathHandles();
    }
    Engine.setPiecePicked(false);
    Engine.setSelectMore(false);
    Engine.setSnapAngle(false);
    // What was picked on the fabrics is let go with Select.
    Engine.setSelectedCopy(null);
    Engine.setSelectedFabric(null);
    s.currentTracePoints = [];
    Engine.saveSettings();
    afterChange();
  };


  /** Whether the last save got as far as the app's own copy (the file may still be behind). */
  let lastSaveKept = false;

  /** Saves the edited pattern: the app's copy first, then its file. True once the file is written. */
  const save = async (options?: { silent?: boolean; workingCopyOnly?: boolean }): Promise<boolean> => {
    lastSaveKept = false;
    const changesSaved = changesSinceFile;
    const silent = Boolean(options?.silent);
    const capturedProjectId = state.currentProjectId;
    const capturedFileName = state.currentFileName;
    const capturedFileData = state.fileData;
    try {
      const svg = Engine.exportSVG();
      if (!svg) return false;
      const name = /\.svg$/i.test(fileName) ? fileName : `${fileName.replace(/\.[^/.]+$/, "") || "pattern"}.svg`;
      await Engine.saveSettings();

      const res = await savePattern({
        projectId: capturedProjectId,
        svg,
        name,
        silent,
        workingCopyOnly: options?.workingCopyOnly,
      });

      lastSaveKept = res.workingCopySaved;
      if (res.workingCopySaved) {
        keptChanges = changesSaved;
        const { invalidateLoadViewCache } = await import("@/views/load");
        invalidateLoadViewCache();
        if (state.currentFileName === capturedFileName && state.fileData === capturedFileData) {
          state.currentProjectId = res.projectId;
          state.currentSvg = svg;
          state.thumbnail = res.record?.thumbnail || state.thumbnail;
          state.fileData = new File([svg], res.record?.name || name, {
            type: "image/svg+xml",
            lastModified: res.record?.lastOpenedAt || Date.now(),
          });
          state.currentFileName = res.record?.name || name;
          // The project view shows this version from now on, not what it had cached.
          const { resetSession } = await import("@/views/import/engine");
          resetSession(state.currentFileName);
        }
      }

      // Never report clean from the working-copy write alone; only when the file itself was written.
      if (destroyed) return res.fileSaved;
      if (res.fileSaved) {
        markClean();
      }
      return res.fileSaved;
    } catch (err) {
      console.error("Couldn't save the edited pattern", err);
      if (!silent && !destroyed) {
        showToast(t("Edit.saveFailed"));
      }
      return false;
    }
  };

  const handleManualSave = async (): Promise<boolean> => {
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    return await save({ silent: false });
  };

  actions = {
    setTool,
    undo: () => {
      if (AlterEngine.alterState.mode !== "none") {
        AlterEngine.cancelAlteration();
        afterChange();
      } else if (Engine.undo()) {
        afterChange();
      }
    },
    redo: () => {
      if (Engine.redo()) afterChange();
    },
    flipH: () => {
      // A copy picked on a fabric: it's turned over.
      const copy = Engine.getSelectedCopy();
      if (copy) Engine.turnCopy(copy, "over");
      else Engine.flipHorizontal();
      afterChange();
    },
    flipV: () => {
      Engine.flipVertical();
      afterChange();
    },
    rotate: () => {
      const copy = Engine.getSelectedCopy();
      if (copy) Engine.turnCopy(copy, "quarter");
      else Engine.rotate90();
      afterChange();
    },
    toggleDrawer: () => {
      drawerOpen = !drawerOpen;
      savePatternDrawerOpen(drawerOpen, fileName);
      refreshUI();
    },
    save: () => void handleManualSave(),
    project: () => void openPatternMode("project", { replace: true }),
    refresh: () => refreshUI(),
    refreshCanvas: () => canvas.renderDrawings(),
    showRect: (rect) => fitToScreen(rect),
    isDirty,
  };

  // A piece's cutting opens under its row in the drawer (tapped on the fabric or in the drawer), which opens if it's closed.
  setCuttingOpener((name) => {
    setOpenCuttingPiece(name);
    selectDrawerTab("pieces");
    if (!drawerOpen) {
      drawerOpen = true;
      savePatternDrawerOpen(drawerOpen, fileName);
    }
    refreshUI();
    canvas.renderDrawings();
    // All of it in view, with its row: what's under it can be cut off at the bottom of the drawer.
    requestAnimationFrame(() => drawerSlot.querySelector(".edit-piece-open")?.scrollIntoView({ block: "nearest" }));
  });

  // Switching to Project from the rail keeps the changes first, without asking for a file.
  setBeforeLeavingEdit(async () => {
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    if (!isDirty) return true;
    await save({ silent: true });
    return lastSaveKept;
  });

  const handleBeforeUnload = (e: BeforeUnloadEvent) => {
    if (isDirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  };
  window.addEventListener("beforeunload", handleBeforeUnload);

  const handleVisibilityOrHide = () => {
    if (document.visibilityState === "hidden" && isDirty) {
      void save({ silent: true, workingCopyOnly: isNativePlatform() });
    }
  };
  const handlePageHide = () => {
    if (isDirty) {
      void save({ silent: true, workingCopyOnly: isNativePlatform() });
    }
  };
  const handleNativePause = () => {
    if (isDirty) {
      void save({ silent: true });
    }
  };
  document.addEventListener("visibilitychange", handleVisibilityOrHide);
  window.addEventListener("pagehide", handlePageHide);
  document.addEventListener("pause", handleNativePause);

  // ---- Drawing the rail, toolbar and drawer ----
  /** The tool's options along the top; hidden for a tool with none. */
  function showEditToolbar() {
    const toolbar = renderEditToolbar(actions);
    strip.replaceChildren(toolbar);
    strip.classList.toggle("is-empty", toolbar.dataset.empty === "true");
    makeFloatingDraggable(strip, {
      id: "edit-toolbar",
      orientation: "horizontal",
    });
  }

  function syncDrawer(animate: boolean) {
    container.classList.toggle("drawer-open", drawerOpen);
    drawerToggleSlot.replaceChildren(...(drawerOpen ? [] : [renderDrawerToggle(actions)]));
    drawerSlot.replaceChildren(
      ...(drawerOpen
        ? [renderEditDrawer({
            close: () => actions.toggleDrawer(),
            refresh: () => refreshUI(),
            refreshCanvas: () => canvas.renderDrawings(),
            undo: () => actions.undo(),
            redo: () => actions.redo(),
            save: () => actions.save(),
            isDirty,
            selectPenTool: () => setTool("trace"),
            pickFabric: (id) => {
              if (Engine.getSelectedFabric()?.id === id && !Engine.getSelectedCopy()) {
                Engine.setSelectedFabric(null);
                refreshUI();
                canvas.renderDrawings();
                return;
              }
              if (Engine.settings.activeTool !== "select") setTool("select");
              Engine.setSelectedCopy(null);
              Engine.setSelectedFabric(id);
              selectDrawerTab("fabrics");
              // Its page in view, once it has one.
              const page = Engine.fabricPages().find((p) => p.fabric.id === id);
              if (page) fitToScreen(page.rect.expand(page.rect.width * 0.1, page.rect.height * 0.1));
              refreshUI();
              canvas.renderDrawings();
              const widthInput = drawerSlot.querySelector<HTMLInputElement>(".edit-fabric-open .edit-fabric-controls .stepper-input");
              if (widthInput) {
                widthInput.focus({ preventScroll: true });
                widthInput.select();
              }
              requestAnimationFrame(() => drawerSlot.querySelector(".edit-fabric-open")?.scrollIntoView({ block: "nearest" }));
            },
          }, { animate })]
        : []),
    );
  }

  function refreshUI() {
    if (destroyed) return;
    // A change made since the last redraw goes in the history (not an alteration being set
    // up: that's one step, when it's applied).
    if (AlterEngine.alterState.mode === "none") Engine.commitHistory();
    const existingContent = drawerSlot.querySelector<HTMLElement>(".edit-drawer-content");
    if (existingContent) {
      saveScrollPosition(getPatternDrawerScrollKey(), existingContent.scrollLeft, existingContent.scrollTop);
    }
    const wasAlreadyOpen = Boolean(drawerSlot.querySelector(".edit-drawer"));
    renderEditRail(actions, drawerOpen, isDirty);
    const railTools = document.querySelector(".app-rail .rail-tools");
    if (railTools && state.headerToolbar) railTools.replaceChildren(state.headerToolbar);
    showEditToolbar();
    syncDrawer(!wasAlreadyOpen);
    if (drawerOpen) {
      const newContent = drawerSlot.querySelector<HTMLElement>(".edit-drawer-content");
      if (newContent) {
        restoreScrollPosition(newContent, getPatternDrawerScrollKey(), "y");
      }
    }
    canvas.updateCursor();
  }

  // After each gesture on the canvas: the change into the history, and Undo, Delete and the rest
  // up to date (not every gesture asks for that itself).
  let pendingRefresh = 0;
  const refreshAfterGesture = () => {
    if (pendingRefresh) return;
    pendingRefresh = requestAnimationFrame(() => {
      pendingRefresh = 0;
      refreshUI();
    });
  };
  canvas.workspace.addEventListener("pointerup", refreshAfterGesture);
  canvas.workspace.addEventListener("pointercancel", refreshAfterGesture);

  container.append(canvas.workspace, strip, statusSlot, drawerToggleSlot, drawerSlot, status);
  void refreshSaveStatusChip();
  if (requestedTool === "split") {
    autoOpenFindPiecesWizardIfEligible(actions, () => !destroyed);
  }
  renderEditRail(actions, drawerOpen, isDirty);
  showEditToolbar();
  syncDrawer(true);

  requestAnimationFrame(() => {
    if (destroyed) return;
    refreshUI();
    if (freshlyImported || !Engine.settings.hasFittedInitialPattern || !Engine.settings.zoom) {
      fitToScreen();
      Engine.settings.hasFittedInitialPattern = true;
      Engine.saveSettings();
    } else {
      canvas.updateTransform();
      canvas.renderDrawings();
    }
  });

  return {
    element: container,
    destroy: () => {
      destroyed = true;
      setBeforeLeavingEdit(null);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("visibilitychange", handleVisibilityOrHide);
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("pause", handleNativePause);
      unplaceDrawer();
      Engine.setHistoryHooks({ onChange: undefined });
      if (autosaveTimer) {
        window.clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      if (nativeHomeTimer) {
        window.clearTimeout(nativeHomeTimer);
        nativeHomeTimer = null;
      }
      // Not again when leaving already saved it: that save, done after the next view has read the
      // pattern, would start that view over (Project's "Getting your pattern ready" then never ends).
      if (isDirty && changesSinceFile !== keptChanges) {
        void save({ silent: true, workingCopyOnly: isNativePlatform() });
      }
      releaseProjectLock();
      unsubscribeSaveState();
      closeFindPiecesWizard();
      cancelJoiningPieces();
      setCuttingOpener(null);
      setOpenCuttingPiece(null);
      if (pendingRefresh) cancelAnimationFrame(pendingRefresh);
      state.headerToolbar = null;
      canvas.cleanup();
    },
  };
}
