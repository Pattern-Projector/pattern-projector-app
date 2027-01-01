import type { ShortcutId } from "@/lib/shortcuts";
import { el } from "@/lib/dom";
import { createMagnifierCallout } from "@/lib/magnifier";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import { getOpenCuttingPiece, renderCuttingChoices, syncCutLabels } from "./cutting";
import { renderJoinChoices } from "./join-pieces";
import { renderSizePicks } from "./pick-sizes";
import { renderCleanUpPreview } from "./clean-up-panel";
import { drawFabricPages, fabricPagesKey, tabInkColour } from "./fabric-pages";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { t } from "@/lib/i18n";
import { getNotchCursor, getSymbolCursor } from "./symbol-cursor";
import { createPenNudge, type PenNudge } from "./pen-nudge";
import { createNotchCount, type NotchCount } from "./notch-count";
import { styleSelectedImage, styleSelectedText, styleSelectionOutline } from "./engine/ink";
import { createPanSnapshot } from "./pan-snapshot";
import { syncSeamSideLabels } from "./seam-labels";
import { installSelectionBookkeeping } from "./selection-bookkeeping";

interface EditCanvasContext {
  workspace: HTMLElement;
  zoomWrapper: HTMLElement;
  fabricBoundary: HTMLElement;
  canvas: HTMLCanvasElement;
  updateTransform: () => void;
  renderDrawings: () => void;
  updateCursor: () => void;
  cleanup: () => void;
}

/** The edit canvases still showing, oldest first. Two can be open for a moment when the view is redrawn. */
const liveScopes: paper.PaperScope[] = [];

export function createEditCanvas(opts?: { onUIUpdate?: () => void; onToolbarUpdate?: () => void; onSave?: () => void; onShortcut?: (id: ShortcutId) => boolean; onFabricPicked?: () => void; onPiecePicked?: (piece: paper.Layer) => void; cleanUp?: () => void }): EditCanvasContext {
  const workspace = el("div", {
    class: "edit-workspace",
    style: "flex: 1; position: relative; overflow: hidden; background: transparent; cursor: default; touch-action: none; min-height: 0; min-width: 0;",
  });

  const zoomWrapper = el("div", {
    class: "zoom-wrapper",
    style: "position: absolute; top: 0; left: 0; transform-origin: 0 0;",
  });

  const canvas = el("canvas", {
    id: "edit-canvas",
    "data-paper-resize": "true",
    style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; touch-action: none;"
  }) as HTMLCanvasElement;

  workspace.appendChild(canvas);

  installSelectionBookkeeping();
  const scope = new paper.PaperScope();
  scope.setup(canvas);
  (canvas as any).__paperView = scope.view;
  liveScopes.push(scope);
  Engine.setPaperScope(scope);
  styleSelectionOutline(paper.Path);
  styleSelectedImage(paper.Raster);
  styleSelectedText(paper.PointText);
  const panSnapshot = createPanSnapshot(scope.view);

  // Background layer for fabric boundary
  const bgLayer = new scope.Layer({ name: "Background", locked: true });
  const fabricGroup = new scope.Group({ name: "fabricBoundary" });
  fabricGroup.data = { isHelper: true };
  bgLayer.addChild(fabricGroup);
  
  const mainLayer = new scope.Layer({ name: t("Edit.pieceName").replace("{n}", "1") });
  mainLayer.activate();

  // ResizeObserver to ensure Paper.js updates its view size when workspace changes
  const resizeObserver = new ResizeObserver(() => {
    scope.view.viewSize = new paper.Size(workspace.clientWidth, workspace.clientHeight);
    updateTransform();
    // Resizing clears the canvas, so there's no picture to move.
    panSnapshot.stop();
  });
  resizeObserver.observe(workspace);

  /** What the pan keeps in view: the pattern's pieces and the fabrics beside them. */
  let panBounds: { at: number; rect: paper.Rectangle | null } = { at: 0, rect: null };
  const currentPanBounds = (): paper.Rectangle | null => {
    const now = performance.now();
    if (now - panBounds.at < 400) return panBounds.rect;
    let rect: paper.Rectangle | null = null;
    if (AlterEngine.alterState.mode === "none") {
      for (const page of Engine.fabricPages()) rect = rect ? rect.unite(page.rect) : page.rect.clone();
    }
    scope.project?.layers.forEach((layer) => {
      if (layer.name === "Background" || !layer.visible) return;
      const lb = Engine.getLayerContentBounds(layer);
      if (lb && lb.width > 0 && lb.height > 0) rect = rect ? rect.unite(lb) : lb.clone();
    });
    panBounds = { at: now, rect };
    return rect;
  };

  /**
   * Stops the pan taking the pattern out of view: some of it, at least this many screen pixels
   * across, stays on screen however far you pan.
   */
  const KEEP_IN_VIEW = 120;
  const clampPan = (zoom: number) => {
    const s = Engine.settings;
    const bounds = scope.view ? currentPanBounds() : null;
    if (!bounds) return;
    const keep = Math.min(KEEP_IN_VIEW, scope.view.viewSize.width / 2 - 1, scope.view.viewSize.height / 2 - 1);
    if (keep <= 0) return;
    const reachX = (scope.view.viewSize.width / 2 - keep) / zoom;
    const reachY = (scope.view.viewSize.height / 2 - keep) / zoom;
    // The pattern point at the middle of the screen has to stay within reach of the pattern.
    const cx = Math.min(Math.max(-s.panX / zoom, bounds.left - reachX), bounds.right + reachX);
    const cy = Math.min(Math.max(-s.panY / zoom, bounds.top - reachY), bounds.bottom + reachY);
    s.panX = -cx * zoom;
    s.panY = -cy * zoom;
  };

  const updateTransform = () => {
    const s = Engine.settings;
    const zoom = s.zoom || 1;
    clampPan(zoom);

    const zoomChanged = !!scope.view && Math.abs(scope.view.zoom - zoom) > 1e-9;
    if (scope.view) {
      // Pan is how far the canvas's origin is from the middle of the screen.
      const center = new paper.Point(-s.panX / zoom, -s.panY / zoom);
      if (zoomChanged || !center.isClose(scope.view.center, 1e-6)) {
        panSnapshot.beforeMove();
      }
      scope.view.zoom = zoom;
      scope.view.center = center;
    }
    
    Engine.restyleDrawnLines(zoom);
    // The open alteration's marks and guides stay the same size on screen.
    if (zoomChanged) AlterEngine.openDefinition()?.drawGuides?.();
    AlterEngine.openDefinition()?.placeControls?.();

    // Update fabric boundary in Paper.js
    drawFabricBoundary();
    if (zoomChanged) syncSeamSideLabels();
    if (zoomChanged && getOpenCuttingPiece()) {
      renderCuttingChoices();
    }

    if (Engine.activeTracePath) {
      Engine.updateTraceNodeMarkers();
    }
    if (Engine.selectedPathForHandles && Engine.isLinesTool(Engine.settings.activeTool)) {
      Engine.updatePathHandles(Engine.selectedPathForHandles);
    } else if (!Engine.isLinesTool(Engine.settings.activeTool)) {
      Engine.clearPathHandles();
    }
    Engine.updateLayoutSelectionBoxes();
    Engine.updateNotchRing();
    notchCount?.sync();
    Engine.updateGuidelinesOverlay();
    updateCursor();
  };

  const updateCursor = () => {
    if (workspace.dataset.cursor) return;
    const s = Engine.settings;
    if (s.activeTool === "stamp") {
      const icon = s.currentStampIcon && s.currentStampIcon !== "svg-custom" ? s.currentStampIcon : "svg-buttonhole";
      const size = s.stampSize || Engine.DEFAULT_STAMP_SIZE;
      const zoom = s.zoom || 1;
      const cursor = getSymbolCursor(icon, size, zoom, s.stampRotation || 0);
      workspace.style.cursor = cursor;
      canvas.style.cursor = cursor;
    } else if (s.activeTool === "notch") {
      const cursor = getNotchCursor(s.zoom || 1, Engine.NOTCH_LENGTH, Engine.NOTCH_WIDTH);
      workspace.style.cursor = cursor;
      canvas.style.cursor = cursor;
    } else {
      workspace.style.cursor = "default";
      canvas.style.cursor = "";
    }
  };

  /** The page behind the pattern as last made, and what it was made from (see drawFabricBoundary). */
  let backgroundGroup: paper.Group | null = null;
  let backgroundKey: string | null = null;
  /** The fabrics' pages, and what they were drawn from. */
  const pagesGroup = new scope.Group({ insert: false });
  pagesGroup.data = { isHelper: true };
  let pagesKey: string | null = null;
  let pagesQuickKey: string | null = null;
  const drawFabricBoundary = () => {
    if (!scope.project) return;
    const s = Engine.settings;
    const zoom = s.zoom || 1;

    const prevActive = scope.project.activeLayer;
    const bgLayers = scope.project.layers.filter(ly => ly.name === "Background");
    let bg = bgLayers[0];
    for (let i = 1; i < bgLayers.length; i++) {
      bgLayers[i].remove();
    }
    if (!bg) {
      bg = new scope.Layer({ name: "Background", locked: true });
    }
    // Only when it isn't there already: moving it counts as a change to the pattern.
    if (bg.index !== 0) bg.sendToBack();

    let b: paper.Rectangle | null = null;
    if (s.svgBounds) {
      b = new scope.Rectangle(s.svgBounds.x, s.svgBounds.y, s.svgBounds.width, s.svgBounds.height);
    }
    scope.project.layers.forEach((layer) => {
      if (layer.name === "Background" || !layer.visible) return;
      // Drawn on a fabric, they'd stretch the pattern's page over to it.
      if (Engine.isMarkingsLayer(layer) && Engine.pageFabrics().length) return;
      const lb = Engine.getLayerContentBounds(layer);
      if (lb && lb.width > 0 && lb.height > 0) b = b ? b.unite(lb) : lb.clone();
    });

    const altering = AlterEngine.alterState.mode !== "none";
    const copies = Engine.layoutCopiesGroup(true)!;
    pagesGroup.visible = !altering;
    copies.visible = !altering;

    // The fabrics' pages are drawn again only when they'd differ. Working that out is slow with
    // many copies, so it's only done when the fabrics or copies have changed.
    const origin = !altering && s.showFabrics !== false && s.fabrics.some((f) => f.width > 0) ? Engine.fabricOrigin() : null;
    const quick = JSON.stringify([zoom, Engine.layoutCopiesVersion(), Engine.getSelectedFabric()?.id, s.svgBackgroundColor, tabInkColour(), s.showFabrics, origin ? [origin.x, origin.y] : null, s.fabrics.map((f) => ({ ...f, placements: null }))]);
    if (!altering && quick !== pagesQuickKey) {
      pagesQuickKey = quick;
      const nextPagesKey = fabricPagesKey(zoom);
      if (nextPagesKey !== pagesKey) {
        pagesKey = nextPagesKey;
        drawFabricPages(pagesGroup, zoom);
      }
    }

    // The page behind the pattern is made again only when it would differ. Making it again
    // every time counts as a change to the pattern, which is then all drawn again (see
    // pan-snapshot): slow for a big pattern, and this runs on every pointer move with the pen.
    const page = b as paper.Rectangle | null;
    const key = `${page ? [page.x, page.y, page.width, page.height].join(",") : ""}|${s.svgBackgroundColor || "#ffffff"}`;
    const inOrder = [backgroundGroup, pagesGroup, copies, fabricGroup].every((item, i) => item?.parent === bg && item.index === i);
    if (key === backgroundKey && inOrder) {
      if (prevActive && prevActive !== bg && prevActive.project === scope.project) prevActive.activate();
      return;
    }
    backgroundKey = key;
    if (bg.children.length) bg.removeChildren();

    // Draw SVG background
    const bgGroup = new scope.Group({ name: "svgBackgroundGroup" });
    bgGroup.data = { isHelper: true };
    backgroundGroup = bgGroup;

    if (page && page.width > 0 && page.height > 0) {
      const pad = 20;
      const bgRect = new scope.Path.Rectangle({
        point: [page.x - pad, page.y - pad],
        size: [page.width + pad * 2, page.height + pad * 2],
        name: "svgBackground",
        fillColor: new scope.Color(s.svgBackgroundColor || "#ffffff"),
      });
      bgRect.data = { isHelper: true };
      bgGroup.addChild(bgRect);
    }

    // The pattern's page, the fabrics' pages, the copies on them, then the fabric's edge.
    bg.addChildren([bgGroup, pagesGroup, copies, fabricGroup]);
    if (prevActive && prevActive !== bg && prevActive.project === scope.project) {
      prevActive.activate();
    }
  };

  // The pen's loupe with arrows: drawn again with the pattern (made just below).
  let penNudge: PenNudge | null = null;
  // The notch tool's − and + by the picked notch: moved with the pattern (made just below).
  let notchCount: NotchCount | null = null;
  const renderDrawings = () => {
    drawFabricBoundary();
    AlterEngine.syncShownOriginal();
    // On top of the open piece: its sides and lines to choose from.
    renderCuttingChoices();
    // None of these can change while an alteration's mark is dragged, and each looks through the whole pattern.
    if (!AlterEngine.isPieceHeld()) {
      // Picking pieces to join: the ones picked, on top.
      renderJoinChoices();
      // Picking the sizes by their lines: the lines picked.
      renderSizePicks();
      // Cleaning up outlines: the new ones, over the pattern.
      renderCleanUpPreview();
      // A traced piece's label says how to cut it, under its name.
      syncCutLabels();
    }
    // Copies picked on the fabrics: their box, round the copies as made again.
    if (Engine.getSelectedCopies().length > 0) Engine.updateLayoutSelectionBoxes();
    // Measurements kept showing follow what the other tools change. Measure draws its own.
    if (Engine.settings.activeTool !== "guideline") Engine.updateGuidelinesOverlay();
    updateCursor();
    if (scope.view) {
      // Changed: drawn properly, not as a moved picture.
      panSnapshot.stop();
      (scope.view as any)._needsUpdate = true;
      scope.view.update();
    }
    penNudge?.sync();
    notchCount?.sync();
  };
  penNudge = createPenNudge({ workspace, canvas, renderDrawings });
  notchCount = createNotchCount({ workspace, renderDrawings, refreshUI: opts?.onUIUpdate });

  const magCanvas = el("canvas", {
    class: "trace-background-canvas",
    style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none;"
  }) as HTMLCanvasElement;
  const magContent = el("div", { class: "magnifier-content", style: "position: absolute; top: 0; left: 0; width: 100%; height: 100%;" }, [magCanvas]);
  const crosshair = el("div", { class: "magnifier-crosshair" });
  const magnifier = el("div", { class: "magnifier magnifier-trace" }, [magContent, crosshair]);
  document.body.appendChild(magnifier);
  const callout = createMagnifierCallout();

  updateCursor();

  const cleanupGestures = setupEditGestures(workspace, {
    canvas,
    magnifier,
    magCanvas,
    callout,
    penNudge,
    updateTransform,
    renderDrawings,
    updateCursor,
    refreshUI: opts?.onUIUpdate,
    refreshToolbar: opts?.onToolbarUpdate,
    onSave: opts?.onSave,
    onShortcut: opts?.onShortcut,
    onFabricPicked: opts?.onFabricPicked,
    onPiecePicked: opts?.onPiecePicked,
    cleanUp: opts?.cleanUp,
  });

  return {
    workspace,
    zoomWrapper,
    fabricBoundary: workspace,
    canvas,
    updateTransform,
    renderDrawings,
    updateCursor,
    cleanup: () => {
      if (document.body.contains(magnifier)) {
        document.body.removeChild(magnifier);
      }
      callout.destroy();
      penNudge?.destroy();
      notchCount?.destroy();
      resizeObserver.disconnect();
      panSnapshot.destroy();
      cleanupGestures();
      delete (canvas as any).__paperView;
      scope.project.clear();
      scope.view.remove();
      liveScopes.splice(liveScopes.indexOf(scope), 1);
      // paper.js puts new shapes in whichever canvas it last heard from, which can be this one. A
      // canvas with no view can't measure text, so drawing goes back to the newest one still showing.
      const showing = Engine.paperScope === scope ? liveScopes.at(-1) : Engine.paperScope;
      Engine.setPaperScope(showing ?? (null as any));
    }
  };
}
