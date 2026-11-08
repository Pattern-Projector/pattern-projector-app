/**
 * The edit view: changing the pattern itself (paper.js). The tools on the rail and their options
 * along the top, in the project view's style; the pattern's pieces, history and downloads in a
 * drawer from the right. Save puts the edited pattern back in the library; Project saves and
 * projects it.
 */
import "./style.css";
import { state, type ViewResult } from "@/state";
import { el, showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createEditCanvas } from "@/views/edit/canvas";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter-engine";
import { renderEditRail, renderEditToolbar, isDrawTool, currentPatternTool, type DrawTool, type PatternTool, type EditActions } from "@/views/edit/toolbar";
import type { ShortcutId } from "@/lib/shortcuts";
import { renderEditDrawer, getPatternDrawerScrollKey, loadPatternDrawerOpen, savePatternDrawerOpen } from "@/views/edit/drawer";
import { closeFindPiecesWizard, resetDiscoveryCache } from "@/views/edit/find-pieces";
import { makeFloatingDraggable } from "@/components/toolbar/floating-drag";
import { saveScrollPosition, restoreScrollPosition } from "@/lib/scroll-persistence";
import { getFileById, saveFileToIDB } from "@/lib/storage";

const DRAW_TOOL_KEY = "edit-draw-tool";
const PATTERN_TOOL_KEY = "edit-pattern-tool";

/** The pattern tool Pattern on the rail goes back to. */
function loadPatternTool(): PatternTool {
  try {
    const v = localStorage.getItem(PATTERN_TOOL_KEY);
    if (v === "notch" || v === "seam_allowance" || v === "stamp" || v === "duplicate") return v;
  } catch {}
  return "notch";
}

/** The drawing tool Draw on the rail goes back to. */
function loadDrawTool(): DrawTool {
  try {
    const v = localStorage.getItem(DRAW_TOOL_KEY);
    if (v === "rectangle" || v === "trace" || v === "text") return v;
  } catch {}
  return "trace";
}

/** The pattern the history is for; it starts again for another pattern. */
let historyFile: string | null = null;

export async function renderEditView(): Promise<ViewResult> {
  let destroyed = false;
  const fileName = state.currentFileName || (state.fileData as File | null)?.name || "";
  let drawerOpen = loadPatternDrawerOpen(fileName);

  const strip = el("div", { class: "edit-panel-strip" });
  const drawerSlot = el("div", { class: "edit-drawer-slot" });
  const status = el("div", { class: "full-page-loader", style: "display: none;" }, [
    el("span", { class: "material-symbols-rounded spinning spinner" }, ["progress_activity"]),
    el("div", { class: "loading-text" }, [t("Core.loading") || "Loading..."]),
  ]);
  const container = el("div", { class: "view-edit" });

  const canvas = createEditCanvas({
    onUIUpdate: () => refreshUI(),
    onSave: () => void save(),
    onShortcut: (id) => handleShortcut(id),
  });

  /** Keys from the shortcut registry the canvas passes on: the tools, turn and flip. */
  const handleShortcut = (id: ShortcutId): boolean => {
    switch (id) {
      case "editMove": setTool("select"); return true;
      case "editPoints": setTool("node"); return true;
      case "drafting": actions.toggleDraw(); return true;
      case "rectangle": setTool("rectangle"); return true;
      case "line": setTool("trace"); return true;
      case "text": setTool("text"); return true;
      case "guideline": setTool(Engine.settings.activeTool === "guideline" ? "select" : "guideline"); return true;
      case "rotateCW": actions.rotate(); return true;
      case "flipH": actions.flipH(); return true;
      default: return false;
    }
  };

  if (fileName) await Engine.loadSettings(fileName);

  /** The whole pattern (and the fabric, when set) in view. */
  const fitToScreen = () => {
    const ws = canvas.workspace;
    const vw = ws.clientWidth || 800;
    const vh = ws.clientHeight || 600;
    const fab = Engine.settings.fabricDimensions;
    const ppi = fab.unit === "in" ? 96 : 96 / 2.54;
    const hasFabric = fab.width > 0 && fab.length > 0;
    const fw = hasFabric ? fab.width * ppi : 0;
    const fh = hasFabric ? fab.length * ppi : 0;
    let bounds: paper.Rectangle | null = hasFabric && Engine.paperScope ? new Engine.paperScope.Rectangle(0, 0, fw, fh) : null;
    Engine.paperScope?.project?.layers.forEach((layer) => {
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
    const targetW = b ? Math.max(100, b.width) : fw || 100;
    const targetH = b ? Math.max(100, b.height) : fh || 100;
    const cx = b ? b.center.x : fw / 2;
    const cy = b ? b.center.y : fh / 2;
    const zoom = Math.max(0.02, Math.min((availW * 0.9) / targetW, (availH * 0.9) / targetH, 2));
    const s = Engine.settings;
    s.zoom = Math.round(zoom * 1000) / 1000;
    // The canvas centre, shifted to the middle of the space left.
    const offsetX = (insetLeft - insetRight) / 2;
    const offsetY = insetTop / 2;
    s.panX = (fw / 2 - cx) * s.zoom + offsetX;
    s.panY = (fh / 2 - cy) * s.zoom + offsetY;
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
    const { svg: prepared, wPx, hPx, viewBoxStr } = Engine.prepareSvgForPaperImport(svg);
    const detectedBg = Engine.detectSvgBackground(svg);
    Engine.settings.svgBackgroundColor = detectedBg || "#ffffff";
    const { inlineStyles } = await import("@/worker/svg-processor");
    const finalSvg = inlineStyles(prepared);
    await new Promise<void>((resolve) => {
      scope.project.importSVG(finalSvg, {
        onLoad: async (item: paper.Item) => {
          if (!item) return resolve();

          // Wait for any embedded raster images to decode
          const rasters = item.getItems({ match: (i: paper.Item) => i.className === "Raster" }) as paper.Raster[];
          const pending = rasters.filter((r) => !r.loaded);
          if (pending.length > 0) {
            await Promise.race([
              Promise.all(
                pending.map(
                  (r) =>
                    new Promise<void>((res) => {
                      const done = () => setTimeout(res, 20);
                      r.on("load", done);
                      r.on("error", done);
                    }),
                ),
              ),
              new Promise<void>((res) => setTimeout(res, 1500)),
            ]);
          }

          // Its own size: its width and height, or (in points, as from a PDF) its viewBox.
          const vb = viewBoxStr ? viewBoxStr.split(/\s+/).map(parseFloat) : null;
          let sx = 1;
          let sy = 1;
          if (wPx && item.bounds.width > 0) {
            sx = wPx / item.bounds.width;
          } else if (vb && vb[2] > 0 && item.bounds.width > 0) {
            sx = ((vb[2] / 72) * 96) / item.bounds.width;
          }
          if (hPx && item.bounds.height > 0) {
            sy = hPx / item.bounds.height;
          } else if (vb && vb[3] > 0 && item.bounds.height > 0) {
            sy = ((vb[3] / 72) * 96) / item.bounds.height;
          }
          const scale = Math.min(sx, sy);
          if (scale > 0 && isFinite(scale) && Math.abs(scale - 1) > 0.001) {
            item.scale(scale, new scope.Point(0, 0));
          }
          item.name = name;
          if (vb && vb.length >= 4 && vb[2] > 0 && vb[3] > 0) {
            const sc = isFinite(scale) && scale > 0 ? scale : 1;
            Engine.settings.svgBounds = {
              x: vb[0] * sc,
              y: vb[1] * sc,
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
          item.getItems({ match: () => true }).forEach((p: paper.Item) => {
            if (p.className === "Path" || p.className === "CompoundPath" || p.className === "Shape") {
              if (!p.strokeColor && !p.fillColor) {
                p.strokeColor = new scope.Color("black");
                p.strokeWidth = 1;
              }
              p.strokeScaling = false;
              if (p.strokeColor && !p.strokeWidth) p.strokeWidth = 1;
            }
          });
          const fab = Engine.settings.fabricDimensions;
          if (fab.width > 0 && fab.length > 0) {
            const shiftX = (fab.width * 96) / 2 - item.position.x;
            const shiftY = (fab.length * 96) / 2 - item.position.y;
            item.position = new scope.Point((fab.width * 96) / 2, (fab.length * 96) / 2);
            if (Engine.settings.svgBounds) {
              Engine.settings.svgBounds.x += shiftX;
              Engine.settings.svgBounds.y += shiftY;
            }
          }
          Engine.settings.hiddenLayerNames = [];
          Engine.unpackImportedSvgLayers(item, name);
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
    if (!svg && fileName) {
      const stored = await getFileById(fileName);
      const text = stored?.data ? await stored.data.text() : "";
      if (text.includes("<svg")) svg = text;
    }
    if (!svg && state.fileData && (state.fileData.type?.includes("svg") || fileName.toLowerCase().endsWith(".svg"))) {
      svg = await state.fileData.text();
    }
    if (svg) {
      state.currentSvg = svg;
      status.style.display = "flex";
      await importInitialSvg(svg, fileName || t("Edit.pattern"));
      status.style.display = "none";
      freshlyImported = true;
    }
  }

  if (historyFile !== fileName) {
    closeFindPiecesWizard();
    resetDiscoveryCache(fileName);
    Engine.resetHistory(t("Edit.historyOpened"));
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
    // A line being drawn is kept (finished) when the pen is put down.
    if (s.activeTool === "trace" && tool !== "trace" && Engine.activeTracePath) Engine.finishActiveTrace();
    if (tool === "rectangle" || tool === "text") {
      s.traceIsGrainline = false;
    }
    if (tool === "rectangle" || tool === "trace" || tool === "text") {
      try {
        localStorage.setItem(DRAW_TOOL_KEY, tool);
      } catch {}
    }
    // Another tool: an alteration being set up is cancelled.
    if (tool !== "alter" && AlterEngine.alterState.mode !== "none") AlterEngine.cancelAlteration();
    if (tool !== "trace") Engine.setActiveGrainlineItem(null);
    if (tool !== "seam_allowance" && Engine.activeSeamAllowancePath) Engine.setActiveSeamAllowancePath(null, -1);
    if (tool !== "guideline") s.selectedGuidelineIndex = -1;
    s.activeTool = tool;
    s.isAddingPoint = false;
    s.currentTracePoints = [];
    Engine.saveSettings();
    afterChange();
  };

  const setPatternTool = (tool: PatternTool) => {
    try {
      localStorage.setItem(PATTERN_TOOL_KEY, tool);
    } catch {}
    setTool(tool);
  };

  /** The edited pattern back into the library (it replaces the pattern's copy there). */
  const save = async (): Promise<boolean> => {
    try {
      const svg = Engine.exportSVG();
      if (!svg) return false;
      const name = /\.svg$/i.test(fileName) ? fileName : `${fileName.replace(/\.[^/.]+$/, "") || "pattern"}.svg`;
      const file = new File([svg], name, { type: "image/svg+xml", lastModified: Date.now() });
      await Engine.saveSettings();
      const saved = await saveFileToIDB(file, svg);
      state.fileData = saved.data;
      state.currentFileName = saved.name;
      state.currentSvg = svg;
      state.thumbnail = svg;
      // The project view shows this version from now on, not what it had cached.
      const { resetSession } = await import("@/views/import/engine");
      resetSession(saved.name);
      showToast(t("Edit.saved"));
      return true;
    } catch (err) {
      console.error("Couldn't save the edited pattern", err);
      showToast(t("Edit.saveFailed"));
      return false;
    }
  };

  const actions: EditActions = {
    setTool,
    toggleDraw: () => setTool(isDrawTool(Engine.settings.activeTool) ? "select" : loadDrawTool()),
    togglePattern: () => (currentPatternTool() ? setTool("select") : setPatternTool(loadPatternTool())),
    setPatternTool: (tool) => setPatternTool(tool),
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
      Engine.flipHorizontal();
      afterChange();
    },
    flipV: () => {
      Engine.flipVertical();
      afterChange();
    },
    rotate: () => {
      Engine.rotate90();
      afterChange();
    },
    toggleDrawer: () => {
      drawerOpen = !drawerOpen;
      savePatternDrawerOpen(drawerOpen, fileName);
      refreshUI();
    },
    save: () => void save(),
    project: async () => {
      if (await save()) state.view = "project";
    },
    refresh: () => refreshUI(),
    refreshCanvas: () => canvas.renderDrawings(),
  };

  // ---- Drawing the rail, toolbar and drawer ----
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
    renderEditRail(actions, drawerOpen);
    const railTools = document.querySelector(".app-rail .rail-tools");
    if (railTools && state.headerToolbar) railTools.replaceChildren(state.headerToolbar);
    strip.replaceChildren(renderEditToolbar(actions, drawerOpen));
    makeFloatingDraggable(strip, { id: "edit-toolbar", orientation: "horizontal" });
    container.classList.toggle("drawer-open", drawerOpen);
    drawerSlot.replaceChildren(
      ...(drawerOpen
        ? [renderEditDrawer({
            close: () => actions.toggleDrawer(),
            refresh: () => refreshUI(),
            refreshCanvas: () => canvas.renderDrawings(),
            undo: () => actions.undo(),
            redo: () => actions.redo(),
            layOut: () => {
              setTool(Engine.settings.activeTool === "layout" ? "select" : "layout");
            },
            selectPenTool: () => setTool("trace"),
          }, { animate: !wasAlreadyOpen })]
        : []),
    );
    if (drawerOpen) {
      const newContent = drawerSlot.querySelector<HTMLElement>(".edit-drawer-content");
      if (newContent) {
        restoreScrollPosition(newContent, getPatternDrawerScrollKey(), "y");
      }
    }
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

  container.append(canvas.workspace, strip, drawerSlot, status);
  renderEditRail(actions, drawerOpen);
  strip.replaceChildren(renderEditToolbar(actions, drawerOpen));
  makeFloatingDraggable(strip, { id: "edit-toolbar", orientation: "horizontal" });
  container.classList.toggle("drawer-open", drawerOpen);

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
      closeFindPiecesWizard();
      if (pendingRefresh) cancelAnimationFrame(pendingRefresh);
      state.headerToolbar = null;
      canvas.cleanup();
    },
  };
}
