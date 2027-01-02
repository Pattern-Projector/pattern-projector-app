/**
 * The edit view: changing the pattern itself (paper.js). The tools on the rail and their options
 * along the top, in the project view's style; the pattern's pieces, history and downloads in a
 * drawer floating in the top right below the toolbar. Save puts the edited pattern back in the library.
 */
import { blockPressAndHoldMenu } from "../../lib/gestures";
import { consumePendingEditTool, openPatternMode } from "@/lib/navigation";
import "./style.css";
import { state, type ViewResult } from "@/state";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { afterPaint } from "@/lib/opening";
import { createEditCanvas } from "@/views/edit/canvas";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderEditRail, renderEditToolbar, type EditActions } from "@/views/edit/toolbar";
import type { ShortcutId } from "@/lib/shortcuts";
import { renderEditDrawer, openPieceRow, selectDrawerTab, getPatternDrawerScrollKey, loadPatternDrawerOpen, savePatternDrawerOpen } from "@/views/edit/drawer";
import { placeEditDrawer } from "@/views/edit/drawer-place";
import { canRedo, canUndo } from "@/views/edit/undo-redo";
import { waitForCleanUp } from "@/views/edit/clean-up-wait";
import { cancelLooking, leaveCleaningUp, letGoOfOutline, startCleaningUp, stopLooking } from "@/views/edit/clean-up-panel";
import { autoOpenFindPiecesWizardIfEligible, closeFindPiecesWizard, isFindPiecesWizardActive, resetDiscoveryCache } from "@/views/edit/find-pieces";
import { cancelJoiningPieces } from "@/views/edit/join-pieces";
import { cancelPickingSizes, startPickingSizes } from "@/views/edit/pick-sizes";
import { getOpenCuttingPiece, setCuttingOpener, setOpenCuttingPiece } from "@/views/edit/cutting";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { renderToolbarStrip } from "@/components/toolbar";
import { saveScrollPosition, restoreScrollPosition } from "@/lib/scroll-persistence";
import { getProjectWithContent } from "@/lib/storage";
import { createEditSaver } from "@/views/edit/saving";
import { createFitToScreen } from "@/views/edit/fit-view";
import { importInitialSvg, openKeptPattern, unclipPieces } from "@/views/edit/import-initial";
import { keepOpened, readOpened, settingsChanged, sourceKey } from "@/views/edit/open-cache";
import { spinner } from "@/lib/icons";
import { loadSymbolFont } from "@/lib/symbol-font";

/** The pattern the history is for; it starts again for another pattern. */
let historyFile: string | null = null;

export async function renderEditView(): Promise<ViewResult> {
  let destroyed = false;
  const fileName = state.currentFileName || (state.fileData as File | null)?.name || "";
  let drawerOpen = loadPatternDrawerOpen(fileName);

  const strip = renderToolbarStrip([], { className: "edit-panel-strip" });
  // The toolbar's height, for the drawer and its buttons to sit below it: an alteration's
  // takes a second line on a narrow screen.
  const stripSize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => {
    container.style.setProperty("--edit-toolbar-height", `${strip.offsetHeight}px`);
  });
  stripSize?.observe(strip);
  const drawerSlot = el("div", { class: "edit-drawer-slot" });
  const drawerPlace = placeEditDrawer(drawerSlot, { open: drawerOpen, onToggle: () => showDrawer(!drawerOpen) });
  const status = el("div", { class: "full-page-loader", style: "display: none;" }, [
    spinner({ class: "spinner" }),
    el("div", { class: "loading-text" }, [t("Common.loading")]),
  ]);
  const container = el("div", { class: "view-edit" });
  blockPressAndHoldMenu(container);

  let actions!: EditActions;
  const statusSlot = el("div", { class: "edit-status-slot" });
  const saver = createEditSaver({
    fileName,
    container,
    statusSlot,
    isDestroyed: () => destroyed,
    getActions: () => actions,
  });

  /** Keeps the Undo and Redo buttons enabled/disabled without rebuilding the drawer. */
  const syncUndoRedoButtons = () => {
    const undoDisabled = !canUndo();
    const redoDisabled = !canRedo();
    [document, container].forEach((root) => {
      root.querySelectorAll<HTMLButtonElement>(".btn-edit-undo").forEach((btn) => {
        btn.disabled = undoDisabled;
      });
      root.querySelectorAll<HTMLButtonElement>(".btn-edit-redo").forEach((btn) => {
        btn.disabled = redoDisabled;
      });
    });
  };

  Engine.setHistoryHooks({
    onChange: () => {
      saver.markDirty();
      syncUndoRedoButtons();
    },
  });

  const canvas = createEditCanvas({
    onUIUpdate: () => refreshUI(),
    onToolbarUpdate: () => {
      if (!destroyed) showEditToolbar();
    },
    onSave: () => void saver.save(),
    onShortcut: (id) => handleShortcut(id),
    cleanUp: () => actions.cleanUp?.(),
    onFabricPicked: () => {
      selectDrawerTab("fabrics");
      showDrawer(true);
      requestAnimationFrame(() => drawerSlot.querySelector(".edit-fabric-open")?.scrollIntoView({ block: "nearest" }));
    },
    // Its row opens in the list, in view if the list is showing.
    onPiecePicked: (piece) => {
      openPieceRow(piece);
      requestAnimationFrame(() => drawerSlot.querySelector(".edit-piece-open, .edit-piece.active")?.scrollIntoView({ block: "nearest" }));
    },
  });

  // The sizes told apart by line style are found in the background: the drawer's sizes, once they're in.
  Engine.setSizesFoundHook(() => refreshUI());

  const fitToScreen = createFitToScreen({ canvas, strip, drawerSlot, settleDrawer: drawerPlace.settle });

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

  const zoomBy = (factor: number) => zoomTo(Engine.settings.zoom * factor);
  const zoomTo = (wanted: number) => {
    const s = Engine.settings;
    const zoom = Math.max(0.1, Math.min(wanted, 10));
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
      case "actualSize": zoomTo(1); return true;
      default: return false;
    }
  };

  if (fileName) await Engine.loadSettings(fileName);
  const requestedTool = consumePendingEditTool();
  if (requestedTool === "trace") {
    Engine.settings.activeTool = "trace";
  }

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
      await afterPaint();
      const opening = {
        onRasterLoad: () => {
          if (freshlyImported) fitToScreen();
          else afterChange();
        },
        onOpened: () => {
          historyFile = fileName;
        },
      };
      // The same file opened before: what bringing it in came to then, which is much quicker.
      const projectId = state.currentProjectId;
      const source = projectId ? await sourceKey(svg).catch(() => "") : "";
      const kept = source ? await readOpened(projectId!, source).catch(() => null) : null;
      if (!kept || !(await openKeptPattern(kept, opening))) {
        const before = JSON.parse(JSON.stringify(Engine.settings)) as Record<string, unknown>;
        await importInitialSvg(svg, t("Edit.pattern"), opening);
        if (source && Engine.paperScope?.project) {
          keepOpened(projectId!, {
            source,
            // Exactly: rounded, finding pieces may find others than in what's brought in.
            paperJSON: Engine.exportPatternJSON(16),
            settings: settingsChanged(before, Engine.settings as unknown as Record<string, unknown>),
          });
        }
      }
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

  // An alteration still open from before the view was drawn again was made on the pattern as it
  // was then, not on this copy of it: it's put away, so the pattern is as it was before it.
  if (AlterEngine.alterState.mode !== "none") AlterEngine.cancelAlteration();

  // The pattern comes back without the copies on its fabrics (they're never saved): made again,
  // back from another view too.
  Engine.syncLayoutCopies();
  if (historyFile !== fileName) {
    closeFindPiecesWizard();
    leaveCleaningUp();
    resetDiscoveryCache(fileName);
    // Measurements saved before they followed their piece are put on its lines, as part of opening it.
    Engine.settleMeasurements();
    Engine.resetHistory();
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
    cancelPickingSizes();
    stopLooking();
    letGoOfOutline();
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


  actions = {
    setTool,
    undo: () => {
      if (AlterEngine.alterState.mode !== "none") {
        AlterEngine.cancelAlteration();
        afterChange();
      } else if (cancelLooking() || Engine.undo()) {
        afterChange();
      }
    },
    redo: () => {
      if (Engine.redo()) afterChange();
    },
    flipH: () => {
      // Copies picked on the fabrics: they're turned over, and the pattern's left as it is.
      const copies = Engine.getSelectedCopies();
      if (copies.length > 0) Engine.turnCopies(copies, "over");
      else Engine.flipHorizontal();
      afterChange();
    },
    flipV: () => {
      const copies = Engine.getSelectedCopies();
      if (copies.length > 0) Engine.turnCopies(copies, "upsideDown");
      else Engine.flipVertical();
      afterChange();
    },
    rotate: () => {
      const copies = Engine.getSelectedCopies();
      if (copies.length > 0) Engine.turnCopies(copies, "quarter");
      else Engine.rotate90();
      afterChange();
    },
    save: () => void saver.save(),
    project: () => void openPatternMode("project", { replace: true }),
    refresh: () => refreshUI(),
    refreshCanvas: () => canvas.renderDrawings(),
    showRect: (rect) => fitToScreen(rect),
    centreRect: (rect) => fitToScreen(rect, { keepZoom: true }),
    cleanUp: (from) => {
      const wasOpen = drawerOpen;
      const openRow = getOpenCuttingPiece()?.name ?? null;
      // Whatever else was under way is put away first.
      setTool("select");
      selectDrawerTab("pieces");
      showDrawer(true);
      startCleaningUp({ refresh: () => refreshUI(), refreshCanvas: () => canvas.renderDrawings(), showRect: (rect) => fitToScreen(rect), showDrawer }, from && {
        ...from,
        goBack: () => {
          from.goBack();
          // As it was left: the piece's row, the drawer and the piece in view.
          setOpenCuttingPiece(openRow);
          showDrawer(wasOpen);
          const piece = Engine.getActiveLayer();
          const bounds = piece && Engine.getLayerContentBounds(piece);
          if (bounds) fitToScreen(bounds.expand(bounds.width * 0.2, bounds.height * 0.2));
        },
      });
      afterChange();
    },
    isDirty: false,
  };

  // A piece's cutting opens under its row in the drawer (tapped on the fabric or in the drawer), which opens if it's closed.
  setCuttingOpener((name) => {
    setOpenCuttingPiece(name);
    selectDrawerTab("pieces");
    showDrawer(true);
    refreshUI();
    canvas.renderDrawings();
    // All of it in view, with its row: what's under it can be cut off at the bottom of the drawer.
    requestAnimationFrame(() => drawerSlot.querySelector(".edit-piece-open")?.scrollIntoView({ block: "nearest" }));
  });

  /** Opens or closes the drawer: the one place that does. */
  function showDrawer(open: boolean) {
    if (drawerOpen === open) return;
    const fromButton = !!document.activeElement?.matches(".btn-edit-drawer");
    drawerOpen = open;
    savePatternDrawerOpen(drawerOpen, fileName);
    drawerPlace.setOpen(open, () => refreshUI());
    // The button's drawn again: it keeps the focus, for the keyboard.
    if (fromButton) drawerSlot.querySelector<HTMLElement>(".btn-edit-drawer")?.focus({ preventScroll: true });
  }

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
    drawerSlot.replaceChildren(renderEditDrawer({
      refresh: () => refreshUI(),
      refreshCanvas: () => canvas.renderDrawings(),
      undo: () => actions.undo(),
      redo: () => actions.redo(),
      save: () => actions.save(),
      isDirty: saver.isDirty(),
      zoomIn: () => zoomBy(1.25),
      zoomOut: () => zoomBy(1 / 1.25),
      selectPenTool: () => setTool("trace"),
      showRect: (rect) => actions.showRect?.(rect),
      centreRect: (rect) => actions.centreRect?.(rect),
      cleanUp: () => actions.cleanUp?.(),
      showDrawer,
      pickSizes: () => {
        if (waitForCleanUp()) return;
        // Whatever else was under way is put away first.
        setTool("select");
        startPickingSizes();
        // On a phone the drawer covers the lines to tap.
        if (window.innerWidth < 720) showDrawer(false);
        afterChange();
      },
      pickFabric: (id) => {
        if (Engine.getSelectedFabric()?.id === id && Engine.getSelectedCopies().length === 0) {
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
        requestAnimationFrame(() => drawerSlot.querySelector(".edit-fabric-open")?.scrollIntoView({ block: "nearest" }));
      },
    }, { animate, open: drawerOpen, headerOnly: !drawerPlace.showsContent() }));
  }

  /** While the panels are being drawn, and whether they've to be drawn again after. */
  let refreshing = false;
  let refreshAgain = false;

  /** Which alteration is open, and which of the piece's steps it is. Null for none. */
  const openAlteration = () => {
    const alter = AlterEngine.alterState;
    return alter.mode === "none" ? null : [alter.mode, alter.originalLayerName, alter.stepsBefore.length].join(":");
  };
  let lastAlteration = openAlteration();

  /**
   * Draws the rail, toolbar and drawer again. Taking away a box being typed in (a piece's new name)
   * makes Chrome finish it there and then, which asks for this again part way through: that waits
   * until this one is done.
   */
  function refreshUI() {
    if (refreshing) {
      refreshAgain = true;
      return;
    }
    const alteration = openAlteration();
    const justOpened = alteration !== null && alteration !== lastAlteration;
    lastAlteration = alteration;
    // On a phone the drawer covers the piece being altered. Closing it draws the panels again.
    if (justOpened && drawerOpen && window.innerWidth < 720) {
      showDrawer(false);
      return;
    }
    refreshing = true;
    try {
      do {
        refreshAgain = false;
        drawPanels();
      } while (refreshAgain);
    } finally {
      refreshing = false;
    }
  }

  function drawPanels() {
    if (destroyed) return;
    // A change made since the last redraw goes in the history (not an alteration being set
    // up: that's one step, when it's applied).
    if (AlterEngine.alterState.mode === "none") Engine.commitHistory();
    const existingContent = drawerSlot.querySelector<HTMLElement>(".edit-drawer-content");
    // Hidden, a list says it's at its top.
    if (existingContent && drawerPlace.showsContent()) {
      saveScrollPosition(getPatternDrawerScrollKey(), existingContent.scrollLeft, existingContent.scrollTop);
    }
    const wasAlreadyOpen = Boolean(drawerSlot.querySelector(".edit-drawer"));
    renderEditRail(actions, drawerOpen, saver.isDirty());
    const railTools = document.querySelector(".app-rail .rail-tools");
    if (railTools && state.headerToolbar) railTools.replaceChildren(state.headerToolbar);
    showEditToolbar();
    syncDrawer(!wasAlreadyOpen);
    const newContent = drawerSlot.querySelector<HTMLElement>(".edit-drawer-content");
    if (newContent) restoreScrollPosition(newContent, getPatternDrawerScrollKey(), "y");
    canvas.updateCursor();
  }

  // After each gesture on the canvas: the change into the history, and Undo, Delete and the rest
  // up to date (not every gesture asks for that itself).
  let pendingRefresh = 0;
  const refreshAfterGesture = () => {
    if (pendingRefresh) return;
    pendingRefresh = requestAnimationFrame(() => {
      pendingRefresh = 0;
      // The gesture put the cursor in an alteration's box (selecting a seam's distance): drawing the
      // toolbar again would take it out. The panels are up to date, and it's not in the history yet.
      if (AlterEngine.alterState.mode !== "none" && strip.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement) return;
      refreshUI();
    });
  };
  canvas.workspace.addEventListener("pointerup", refreshAfterGesture);
  canvas.workspace.addEventListener("pointercancel", refreshAfterGesture);

  container.append(canvas.workspace, strip, statusSlot, drawerSlot, status);
  void saver.refreshStatusChip();
  if (requestedTool === "split") {
    autoOpenFindPiecesWizardIfEligible(actions, () => !destroyed);
  }
  renderEditRail(actions, drawerOpen, saver.isDirty());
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
      drawerPlace.destroy();
      stripSize?.disconnect();
      Engine.setHistoryHooks({ onChange: undefined });
      Engine.setSizesFoundHook(null);
      saver.destroy();
      closeFindPiecesWizard();
      cancelJoiningPieces();
      cancelPickingSizes();
      leaveCleaningUp();
      setCuttingOpener(null);
      setOpenCuttingPiece(null);
      if (pendingRefresh) cancelAnimationFrame(pendingRefresh);
      state.headerToolbar = null;
      canvas.cleanup();
    },
  };
}
