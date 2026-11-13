import type { ShortcutId } from "@/lib/shortcuts";
import { el } from "@/lib/dom";
import { createMagnifierCallout } from "@/lib/magnifier";
import * as Engine from "@/views/edit/engine";
import { renderLayoutChoices } from "./layout-pieces";
import paper from "paper";
import { setupEditGestures } from "./gestures";
import { t } from "@/lib/i18n";
import { getSymbolCursor } from "./symbol-cursor";
import { createPenNudge, type PenNudge } from "./pen-nudge";
import { createNotchCount, type NotchCount } from "./notch-count";
import { styleSelectionOutline } from "./engine/ink";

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
  Engine.setPaperScope(scope);
  styleSelectionOutline(paper.Path);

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
  });
  resizeObserver.observe(workspace);

  const updateTransform = () => {
    const s = Engine.settings;
    
    const w = s.fabricDimensions.width;
    const l = s.fabricDimensions.length;
    const unit = s.fabricDimensions.unit || "in";
    const wPx = unit === "in" ? w * 96 : (w / 2.54) * 96;
    const lPx = unit === "in" ? l * 96 : (l / 2.54) * 96;
    const zoom = s.zoom || 1;

    if (scope.view) {
      scope.view.zoom = zoom;
      scope.view.center = new paper.Point(
        wPx / 2 - s.panX / zoom,
        lPx / 2 - s.panY / zoom
      );
    }
    
    // Update fabric boundary in Paper.js
    drawFabricBoundary();

    if (Engine.activeTracePath) {
      Engine.updateTraceNodeMarkers();
    }
    // With the pen (and drawn again at the new zoom): gone with other tools.
    Engine.updateWaypointMarkers();
    if (Engine.selectedPathForHandles && Engine.settings.activeTool === "node") {
      Engine.updatePathHandles(Engine.selectedPathForHandles);
    } else if (Engine.settings.activeTool !== "node") {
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
      const cursor = getSymbolCursor(icon, size, zoom);
      workspace.style.cursor = cursor;
      canvas.style.cursor = cursor;
    } else {
      workspace.style.cursor = "default";
      canvas.style.cursor = "";
    }
  };

  const drawFabricBoundary = () => {
    if (!scope.project) return;
    const s = Engine.settings;
    const w = s.fabricDimensions.width;
    const l = s.fabricDimensions.length;
    const unit = s.fabricDimensions.unit || "in";
    // Folded: the half next to the fold (see getFabricArea).
    const area = Engine.getFabricArea();
    const folded = !!area?.foldSide;
    const foldLeft = area?.foldSide !== "top";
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
    bg.sendToBack();
    bg.removeChildren();

    // Draw SVG background
    const bgGroup = new scope.Group({ name: "svgBackgroundGroup" });
    bgGroup.data = { isHelper: true };

    let b: paper.Rectangle | null = null;
    if (s.svgBounds) {
      b = new scope.Rectangle(s.svgBounds.x, s.svgBounds.y, s.svgBounds.width, s.svgBounds.height);
    }
    scope.project.layers.forEach((layer) => {
      if (layer.name === "Background" || !layer.visible) return;
      const lb = Engine.getLayerContentBounds(layer);
      if (lb && lb.width > 0 && lb.height > 0) b = b ? b.unite(lb) : lb.clone();
    });
    if (w > 0 && l > 0) {
      const fabricRect = new scope.Rectangle(0, 0, wPx, lPx);
      b = b ? b.unite(fabricRect) : fabricRect;
    }

    if (b && b.width > 0 && b.height > 0) {
      const pad = 20;
      const bgRect = new scope.Path.Rectangle({
        point: [b.x - pad, b.y - pad],
        size: [b.width + pad * 2, b.height + pad * 2],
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
    if (w > 0 && l > 0) {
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

      if (folded) {
        const foldEnd = foldLeft ? new scope.Point(0, lPx) : new scope.Point(wPx, 0);
        const foldLine = new scope.Path.Line(new scope.Point(0, 0), foldEnd);
        foldLine.strokeColor = new scope.Color(0.15, 0.4, 0.85, 0.9);
        foldLine.strokeWidth = 5;
        foldLine.dashArray = [12, 8];
        foldLine.strokeScaling = false;
        foldLine.data = { isHelper: true };
        fabricGroup.addChild(foldLine);
        const foldLabel = new scope.PointText({
          point: foldLeft ? new scope.Point(8 / zoom, lPx / 2) : new scope.Point(wPx / 2, 18 / zoom),
          content: t("Edit.fabricFold"),
          fillColor: new scope.Color(0.15, 0.35, 0.7, 0.85),
          fontSize: 12 / zoom,
          fontWeight: "600",
          fontFamily: "sans-serif",
          justification: foldLeft ? "left" : "center",
        });
        foldLabel.data = { isHelper: true };
        fabricGroup.addChild(foldLabel);
      }

      // Draw grainline / nap indicator in top-left corner of fabric rectangle
      const crossAxis = s.fabricDimensions.crossGrainAxis || "width";
      const isDirectional = !!s.fabricDimensions.directional;
      const pad = 20 / zoom;
      const arrowLen = 36 / zoom;
      const headSize = 6 / zoom;
      const indicatorCol = new scope.Color(0.15, 0.35, 0.7, 0.85);

      if (crossAxis === "width") {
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
          content: isDirectional ? `GRAIN / NAP ↓ (${w}×${l}${unit})` : `STRAIGHT GRAIN ↕ (${w}×${l}${unit})`,
          fillColor: indicatorCol,
          fontSize: 12 / zoom,
          fontWeight: "600",
          fontFamily: "sans-serif"
        });
        lbl.data = { isHelper: true };
        fabricGroup.addChild(lbl);
      } else {
        // Cross-grain is vertical (length); lengthwise grain is horizontal
        const p1 = new scope.Point(pad, pad);
        const p2 = new scope.Point(pad + arrowLen, pad);
        const line = new scope.Path.Line(p1, p2);
        line.strokeColor = indicatorCol;
        line.strokeWidth = 2;
        line.strokeScaling = false;
        line.data = { isHelper: true };
        fabricGroup.addChild(line);

        const rightHead = new scope.Path([
          new scope.Point(p2.x - headSize, p2.y - headSize),
          p2,
          new scope.Point(p2.x - headSize, p2.y + headSize)
        ]);
        rightHead.strokeColor = indicatorCol;
        rightHead.strokeWidth = 2;
        rightHead.strokeScaling = false;
        rightHead.data = { isHelper: true };
        fabricGroup.addChild(rightHead);

        if (!isDirectional) {
          const leftHead = new scope.Path([
            new scope.Point(p1.x + headSize, p1.y - headSize),
            p1,
            new scope.Point(p1.x + headSize, p1.y + headSize)
          ]);
          leftHead.strokeColor = indicatorCol;
          leftHead.strokeWidth = 2;
          leftHead.strokeScaling = false;
          leftHead.data = { isHelper: true };
          fabricGroup.addChild(leftHead);
        }

        const lbl = new scope.PointText({
          point: new scope.Point(pad + arrowLen + 10 / zoom, pad + 4 / zoom),
          content: isDirectional ? `CROSS-GRAIN ↕ / NAP ↓ (${w}×${l}${unit})` : `STRAIGHT GRAIN ↔ (${w}×${l}${unit})`,
          fillColor: indicatorCol,
          fontSize: 12 / zoom,
          fontWeight: "600",
          fontFamily: "sans-serif"
        });
        lbl.data = { isHelper: true };
        fabricGroup.addChild(lbl);
      }
    }
  };

  // The pen's loupe with arrows: drawn again with the pattern (made just below).
  let penNudge: PenNudge | null = null;
  // The notch tool's − and + by the picked notch: moved with the pattern (made just below).
  let notchCount: NotchCount | null = null;
  const renderDrawings = () => {
    drawFabricBoundary();
    // Under the pattern, like the fabric: each piece's colour and cut choice while laying out.
    renderLayoutChoices(fabricGroup);
    if (Engine.settings.activeTool === "layout") Engine.updateLayoutSelectionBoxes();
    updateCursor();
    if (scope.view) {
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
      cleanupGestures();
      Engine.setPaperScope(null as any);
      scope.project.clear();
      scope.view.remove();
    }
  };
}
