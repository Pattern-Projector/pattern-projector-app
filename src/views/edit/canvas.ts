import type { ShortcutId } from "@/lib/shortcuts";
import { el } from "@/lib/dom";
import { createMagnifierCallout } from "@/lib/magnifier";
import * as Engine from "@/views/edit/engine";
import * as AlterEngine from "@/views/edit/alter";
import { renderCuttingChoices, syncCutLabels } from "./cutting";
import { renderLayoutChoices } from "./layout-pieces";
import { renderJoinChoices } from "./join-pieces";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { t } from "@/lib/i18n";
import { getNotchCursor, getSymbolCursor } from "./symbol-cursor";
import { createPenNudge, type PenNudge } from "./pen-nudge";
import { createNotchCount, type NotchCount } from "./notch-count";
import { styleSelectedImage, styleSelectionOutline } from "./engine/ink";
import { createPanSnapshot } from "./pan-snapshot";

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

export function createEditCanvas(opts?: { onUIUpdate?: () => void; onSave?: () => void; onShortcut?: (id: ShortcutId) => boolean }): EditCanvasContext {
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

  const scope = new paper.PaperScope();
  scope.setup(canvas);
  (canvas as any).__paperView = scope.view;
  Engine.setPaperScope(scope);
  styleSelectionOutline(paper.Path);
  styleSelectedImage(paper.Raster);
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

  /** What the pan keeps in view: the pattern's pieces (and the fabric, while laying out). */
  let panBounds: { at: number; rect: paper.Rectangle | null } = { at: 0, rect: null };
  const currentPanBounds = (wPx: number, lPx: number): paper.Rectangle | null => {
    const now = performance.now();
    if (now - panBounds.at < 400) return panBounds.rect;
    let rect: paper.Rectangle | null =
      Engine.settings.activeTool === "layout" && wPx > 0 && lPx > 0 ? new paper.Rectangle(0, 0, wPx, lPx) : null;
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
  const clampPan = (wPx: number, lPx: number, zoom: number) => {
    const s = Engine.settings;
    const bounds = scope.view ? currentPanBounds(wPx, lPx) : null;
    if (!bounds) return;
    const keep = Math.min(KEEP_IN_VIEW, scope.view.viewSize.width / 2 - 1, scope.view.viewSize.height / 2 - 1);
    if (keep <= 0) return;
    const reachX = (scope.view.viewSize.width / 2 - keep) / zoom;
    const reachY = (scope.view.viewSize.height / 2 - keep) / zoom;
    // The pattern point at the middle of the screen has to stay within reach of the pattern.
    const cx = Math.min(Math.max(wPx / 2 - s.panX / zoom, bounds.left - reachX), bounds.right + reachX);
    const cy = Math.min(Math.max(lPx / 2 - s.panY / zoom, bounds.top - reachY), bounds.bottom + reachY);
    s.panX = (wPx / 2 - cx) * zoom;
    s.panY = (lPx / 2 - cy) * zoom;
  };

  const updateTransform = () => {
    const s = Engine.settings;
    
    const w = Engine.activeFabric().width;
    const l = Engine.activeFabric().length;
    const unit = Engine.activeFabric().unit || "in";
    const wPx = unit === "in" ? w * 96 : (w / 2.54) * 96;
    const lPx = unit === "in" ? l * 96 : (l / 2.54) * 96;
    const zoom = s.zoom || 1;
    clampPan(wPx, lPx, zoom);

    const zoomChanged = !!scope.view && Math.abs(scope.view.zoom - zoom) > 1e-9;
    if (scope.view) {
      const center = new paper.Point(wPx / 2 - s.panX / zoom, lPx / 2 - s.panY / zoom);
      if (zoomChanged || !center.isClose(scope.view.center, 1e-6)) {
        panSnapshot.beforeMove();
      }
      scope.view.zoom = zoom;
      scope.view.center = center;
    }
    
    Engine.restyleDrawnLines(zoom);
    // The bust template's marks and buttons stay the same size on screen while it's put on.
    const alter = AlterEngine.alterState;
    if (zoomChanged && alter.mode === "bust_adjustment" && Math.abs(alter.spreadAmount) < 1e-4 && !AlterEngine.isPrincess(alter.bustPatternType)) {
      AlterEngine.drawBustTemplateHelpers();
    }

    // Update fabric boundary in Paper.js
    drawFabricBoundary();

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
    if (Engine.settings.activeTool === "guideline") {
      Engine.updateGuidelinesOverlay();
    } else {
      Engine.clearGuidelinesOverlay();
    }
    updateCursor();
  };

  const updateCursor = () => {
    if (workspace.dataset.cursor) return;
    const s = Engine.settings;
    if (s.activeTool === "stamp") {
      const icon = s.currentStampIcon && s.currentStampIcon !== "svg-custom" ? s.currentStampIcon : "svg-buttonhole";
      const size = s.stampSize || 20;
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

  // While laying out, how long the fabric would need to be for the pieces past its end (worked
  // out when the pattern's drawn, not on every pan and zoom).
  let needed = { px: 0, more: 0 };
  // How much of the fabric the layout uses, beside its size on the canvas (when it all fits).
  let usedText = "";
  /** The page behind the pattern as last made, and what it was made from (see drawFabricBoundary). */
  let backgroundGroup: paper.Group | null = null;
  let backgroundKey: string | null = null;
  const drawFabricBoundary = () => {
    if (!scope.project) return;
    const s = Engine.settings;
    const w = Engine.activeFabric().width;
    const l = Engine.activeFabric().length;
    // The fabric shows only while laying out: the rest of the time it's the pattern alone.
    const showFabric = s.activeTool === "layout" && w > 0 && l > 0;
    // The fabric's size as typed: 60 in × 3 yd.
    const units = Engine.getFabricUnits();
    const size = `${Engine.formatFabricSize(Engine.toFabricUnit(w, units.width), units.width)} ${units.width} × ${Engine.formatFabricSize(Engine.toFabricUnit(l, units.length), units.length)} ${units.length}`;
    // Folded: the half next to the fold (see getFabricArea).
    const area = Engine.getFabricArea();
    const folded = !!area?.folded;
    const wPx = area?.width ?? 0;
    const lPx = area?.length ?? 0;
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
      const lb = Engine.getLayerContentBounds(layer);
      if (lb && lb.width > 0 && lb.height > 0) b = b ? b.unite(lb) : lb.clone();
    });
    if (showFabric) {
      const fabricRect = new scope.Rectangle(0, 0, wPx, lPx);
      b = b ? b.unite(fabricRect) : fabricRect;
    }

    // The page behind the pattern is made again only when it would differ. Making it again
    // every time counts as a change to the pattern, which is then all drawn again (see
    // pan-snapshot): slow for a big pattern, and this runs on every pointer move with the pen.
    const page = b as paper.Rectangle | null;
    const key = showFabric
      ? null
      : `${page ? [page.x, page.y, page.width, page.height].join(",") : ""}|${s.svgBackgroundColor || "#ffffff"}`;
    if (key !== null && key === backgroundKey && backgroundGroup?.parent === bg && fabricGroup.parent === bg && !fabricGroup.children.length) {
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

    bg.addChild(bgGroup);
    bg.addChild(fabricGroup);
    if (prevActive && prevActive !== bg && prevActive.project === scope.project) {
      prevActive.activate();
    }

    fabricGroup.removeChildren();
    if (showFabric) {
      const rect = new scope.Path.Rectangle({
        point: [0, 0],
        size: [wPx, lPx],
        name: "fabricBoundary",
        fillColor: new scope.Color(0.2, 0.5, 0.9, 0.1),
        strokeColor: new scope.Color(0.15, 0.4, 0.85, 0.75),
        strokeWidth: 2,
        strokeScaling: false,
      });
      rect.data = { isHelper: true };
      fabricGroup.addChild(rect);

      // The more fabric the pieces past the end need, dashed, with how much.
      if (needed.more > 0) {
        const more = new scope.Path.Rectangle({
          point: [0, lPx],
          size: [wPx, Math.max(1, needed.px - lPx)],
          fillColor: new scope.Color(0.85, 0.45, 0.1, 0.08),
          strokeColor: new scope.Color(0.85, 0.45, 0.1, 0.8),
          strokeWidth: 2,
          dashArray: [10, 6],
          strokeScaling: false,
        });
        more.data = { isHelper: true };
        fabricGroup.addChild(more);
        const moreLabel = new scope.PointText({
          point: new scope.Point(wPx - 8 / zoom, lPx + 18 / zoom),
          content: t("Edit.fabricMoreLabel").replace("{more}", Engine.formatFabricLength(needed.more, "up")),
          fillColor: new scope.Color(0.7, 0.35, 0.05, 0.95),
          fontSize: 12 / zoom,
          fontWeight: "600",
          fontFamily: "sans-serif",
          justification: "right",
        });
        moreLabel.data = { isHelper: true };
        fabricGroup.addChild(moreLabel);
      }

      if (folded) {
        const foldEnd = new scope.Point(0, lPx);
        const foldLine = new scope.Path.Line(new scope.Point(0, 0), foldEnd);
        foldLine.strokeColor = new scope.Color(0.15, 0.4, 0.85, 0.9);
        foldLine.strokeWidth = 5;
        foldLine.dashArray = [12, 8];
        foldLine.strokeScaling = false;
        foldLine.data = { isHelper: true };
        fabricGroup.addChild(foldLine);
        const foldLabel = new scope.PointText({
          point: new scope.Point(8 / zoom, lPx / 2),
          content: t("Edit.fabricFold"),
          fillColor: new scope.Color(0.15, 0.35, 0.7, 0.85),
          fontSize: 12 / zoom,
          fontWeight: "600",
          fontFamily: "sans-serif",
          justification: "left",
        });
        foldLabel.data = { isHelper: true };
        fabricGroup.addChild(foldLabel);
      }

      // Draw grainline / nap indicator in top-left corner of fabric rectangle
      const isDirectional = !!Engine.activeFabric().nap;
      const pad = 20 / zoom;
      const arrowLen = 36 / zoom;
      const headSize = 6 / zoom;
      const indicatorCol = new scope.Color(0.15, 0.35, 0.7, 0.85);

      // Cross-grain is horizontal (width); lengthwise grain is vertical (top-to-bottom)
      const p1 = new scope.Point(pad, pad);
      const p2 = new scope.Point(pad, pad + arrowLen);
      const line = new scope.Path.Line(p1, p2);
      line.strokeColor = indicatorCol;
      line.strokeWidth = 2;
      line.strokeScaling = false;
      line.data = { isHelper: true };
      fabricGroup.addChild(line);

      // Bottom arrowhead (always present: top-to-bottom)
      const botHead = new scope.Path([
        new scope.Point(p2.x - headSize, p2.y - headSize),
        p2,
        new scope.Point(p2.x + headSize, p2.y - headSize)
      ]);
      botHead.strokeColor = indicatorCol;
      botHead.strokeWidth = 2;
      botHead.strokeScaling = false;
      botHead.data = { isHelper: true };
      fabricGroup.addChild(botHead);

      if (!isDirectional) {
        const topHead = new scope.Path([
          new scope.Point(p1.x - headSize, p1.y + headSize),
          p1,
          new scope.Point(p1.x + headSize, p1.y + headSize)
        ]);
        topHead.strokeColor = indicatorCol;
        topHead.strokeWidth = 2;
        topHead.strokeScaling = false;
        topHead.data = { isHelper: true };
        fabricGroup.addChild(topHead);
      }

      const lbl = new scope.PointText({
        point: new scope.Point(pad + 10 / zoom, pad + arrowLen / 2 + 4 / zoom),
        content: `${isDirectional ? `GRAIN / NAP ↓ (${size})` : `STRAIGHT GRAIN ↕ (${size})`}${usedText ? `  ·  ${usedText}` : ""}`,
        fillColor: indicatorCol,
        fontSize: 12 / zoom,
        fontWeight: "600",
        fontFamily: "sans-serif"
      });
      lbl.data = { isHelper: true };
      fabricGroup.addChild(lbl);
    }
  };

  // The pen's loupe with arrows: drawn again with the pattern (made just below).
  let penNudge: PenNudge | null = null;
  // The notch tool's − and + by the picked notch: moved with the pattern (made just below).
  let notchCount: NotchCount | null = null;
  const renderDrawings = () => {
    const summary = Engine.settings.activeTool === "layout" ? Engine.getLayoutSummary() : null;
    needed = { px: summary?.neededPx ?? 0, more: summary?.moreLength ?? 0 };
    usedText = summary && !(summary.moreLength > 0)
      ? t("Edit.fabricUsed")
          .replace("{used}", Engine.formatFabricLength(summary.usedLength, "up"))
          .replace("{left}", Engine.formatFabricLength(summary.leftLength, "down"))
      : "";
    drawFabricBoundary();
    // Under the pattern, like the fabric: each piece's colour and cut choice while laying out.
    renderLayoutChoices(fabricGroup);
    renderCuttingChoices(fabricGroup);
    // Picking pieces to join: the ones picked, on top.
    renderJoinChoices();
    // A traced piece's label says how to cut it, under its name.
    syncCutLabels();
    if (Engine.settings.activeTool === "layout") Engine.updateLayoutSelectionBoxes();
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
    onSave: opts?.onSave,
    onShortcut: opts?.onShortcut,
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
      if (Engine.paperScope === scope) Engine.setPaperScope(null as any);
      scope.project.clear();
      scope.view.remove();
    }
  };
}
