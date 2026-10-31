import * as Engine from "@/views/project/engine";
import * as PrepEngine from "@/views/import/engine";
import { state } from "@/state";
import { renderGuidelinesOverlay } from "@/components/guideline/overlay";
import { renderDraftingOverlay } from "@/components/drafting/overlay";
import { Point, toMatrix3dString } from "@/lib/canvas-utils";
import type { ProjectContext } from "./types";
import { getMirrorClipLine, type MirrorClipLine } from "./webgl-renderer";

export function getMirrorClipPolygon(
  p0: Point,
  p1: Point,
  side: "left" | "right",
  w: number,
  h: number
): string {
  const scale = Engine.PDF_TO_CSS_UNITS;
  let ax = p0.x * scale;
  let ay = p0.y * scale;
  let bx = p1.x * scale;
  let by = p1.y * scale;

  if (ay > by || (ay === by && ax > bx)) {
    const tx = ax; ax = bx; bx = tx;
    const ty = ay; ay = by; by = ty;
  }

  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return "";

  let nx: number;
  let ny: number;
  if (Math.abs(dy) >= Math.abs(dx)) {
    nx = side === "left" ? -dy / len : dy / len;
    ny = side === "left" ? dx / len : -dx / len;
  } else {
    nx = side === "left" ? dy / len : -dy / len;
    ny = side === "left" ? -dx / len : dx / len;
  }

  const dist = (x: number, y: number) => (x - ax) * nx + (y - ay) * ny;

  const poly: Point[] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h }
  ];

  const output: Point[] = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const dCur = dist(cur.x, cur.y);
    const dPrev = dist(prev.x, prev.y);

    if (dCur >= 0) {
      if (dPrev < 0) {
        const t = dPrev / (dPrev - dCur);
        output.push({
          x: Math.max(0, Math.min(w, prev.x + t * (cur.x - prev.x))),
          y: Math.max(0, Math.min(h, prev.y + t * (cur.y - prev.y)))
        });
      }
      output.push(cur);
    } else if (dPrev >= 0) {
      const t = dPrev / (dPrev - dCur);
      output.push({
        x: Math.max(0, Math.min(w, prev.x + t * (cur.x - prev.x))),
        y: Math.max(0, Math.min(h, prev.y + t * (cur.y - prev.y)))
      });
    }
  }

  if (output.length === 0) return "polygon(0 0, 0 0)";

  return `polygon(${output.map(p => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join(", ")})`;
}

export function getStitchedDimensions() {
  const isSVG = (state.currentFileName || "").toLowerCase().endsWith(".svg");
  const cols = PrepEngine.settings.currentLineCount;
  const totalPages = PrepEngine.currentPageSVGs.length;
  const rows = Math.ceil(totalPages / cols);
  const pageWidth = PrepEngine.cachedPrepData?.dimensions?.width || 1000;
  const pageHeight = PrepEngine.cachedPrepData?.dimensions?.height || 1000;
  const margin = PrepEngine.settings.currentHorizontalMargin;
  
  const totalW = cols * pageWidth + (cols - 1) * margin;
  const totalH = rows * pageHeight + (rows - 1) * margin;
  
  return { totalW, totalH, isSVG };
}

let lastFilterTheme = "";

export function updateFilters(dom: ProjectContext["dom"]) {
  const theme = document.documentElement.dataset.theme || "light";
  if (theme === lastFilterTheme) return;
  lastFilterTheme = theme;
  
  const recolourHex = theme === "green" ? "#00ff00" : (theme === "dark" ? "#ffffff" : undefined);
  if (dom.recolorMatrixEl) {
    const matrixValues = recolourHex ? Engine.getRecolourMatrix(recolourHex) : "1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0";
    dom.recolorMatrixEl.setAttribute("values", matrixValues);
  }
}



export function updateTransform(ctx: ProjectContext) {
  const { vs, dom } = ctx;
  vs.currentUpdateTransform = ctx.updateTransform;
  const s = Engine.settings;
  const rect =
    vs.isPanning && vs.lastObservedRect.w > 0 && vs.lastObservedRect.h > 0
      ? ({
          width: vs.lastObservedRect.w,
          height: vs.lastObservedRect.h,
          left: vs.workspaceOffset?.left ?? 0,
          top: vs.workspaceOffset?.top ?? 0,
          right: (vs.workspaceOffset?.left ?? 0) + vs.lastObservedRect.w,
          bottom: (vs.workspaceOffset?.top ?? 0) + vs.lastObservedRect.h,
          x: vs.workspaceOffset?.left ?? 0,
          y: vs.workspaceOffset?.top ?? 0,
          toJSON: () => ({}),
        } as DOMRect)
      : dom.workspace.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0 || s.points.length < 4) return;

  if (!vs.isPanning && dom.movementPad) {
    dom.movementPad.style.display = s.showMovement ? "grid" : "none";
    (dom.movementPad as any).updatePadState?.();
  }

  updateFilters(dom);
  if (dom.erodeMorphologyEl) {
    const currentRadius = dom.erodeMorphologyEl.getAttribute("radius");
    const newRadius = String(vs.isPanning ? 0 : Math.max(0, s.lineWeight - 1));
    if (currentRadius !== newRadius) {
      dom.erodeMorphologyEl.setAttribute("radius", newRadius);
    }
  }
  if (dom.patternLayer.style.display !== (s.isCalibrating ? "none" : "block")) {
    dom.patternLayer.style.display = s.isCalibrating ? "none" : "block";
  }
  const needMagnifier = !s.isCalibrating && (s.isMagnifying || s.showGuideline || s.showDraftingToolbar);
  if (needMagnifier && dom.magContent.innerHTML === "" && dom.patternLayer.innerHTML !== "") {
    dom.magContent.innerHTML = dom.patternLayer.innerHTML;
  }
  const newMagDisplay = needMagnifier ? "block" : "none";
  if (dom.magContent.style.display !== newMagDisplay) {
    dom.magContent.style.display = newMagDisplay;
  }
  
  const showGridOverlay = s.isCalibrating || s.showGrid || s.showBorder || s.showPaper || s.showFlipLines || s.showWrongSide;
  const newGridDisplay = showGridOverlay ? "block" : "none";
  if (dom.gridOverlay.style.display !== newGridDisplay) {
    dom.gridOverlay.style.display = newGridDisplay;
  }

  if (s.isCalibrating) {
    dom.gridOverlay.style.backgroundImage = "none";
    dom.viewportRect.style.display = "none";
    dom.guidelinesSvg.style.display = "none";
    dom.draftingSvg.style.display = "none";
    if (dom.mirroredLayer) dom.mirroredLayer.style.display = "none";
    dom.webglRenderer?.render({
      workspaceWidth: rect.width,
      workspaceHeight: rect.height,
      patternWidth: 1,
      patternHeight: 1,
      matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      mirroredMatrix: null,
      clipLine: null,
      theme: document.documentElement.dataset.theme || "light",
      lineWeight: s.lineWeight,
      visible: false,
    });
    if (!vs.isPanning) {
      ctx.updateWarningBanner();
    }
    return;
  }
  
  if (!vs.isPanning) {
    if (!s.isCalibrating && s.showWrongSide && (s.flipH !== s.flipV)) {
      dom.gridOverlay.style.backgroundImage = `radial-gradient(rgba(var(--contrast-rgb), 0.4) 20%, transparent 21%), radial-gradient(rgba(var(--contrast-rgb), 0.4) 20%, transparent 21%)`;
      dom.gridOverlay.style.backgroundSize = "30px 30px";
      dom.gridOverlay.style.backgroundPosition = "0 0, 15px 15px";
    } else {
      dom.gridOverlay.style.backgroundImage = "none";
      dom.gridOverlay.style.backgroundSize = "";
      dom.gridOverlay.style.backgroundPosition = "";
    }
  }
  
  const theme = document.documentElement.dataset.theme || "light";
  const recolourHex = theme === "green" ? "#00ff00" : (theme === "dark" ? "#ffffff" : undefined);

  const { totalW, totalH, isSVG } = getStitchedDimensions();
  
  const patternW_px = totalW * Engine.PDF_TO_CSS_UNITS;
  const patternH_px = totalH * Engine.PDF_TO_CSS_UNITS;
  
  let fitScale = 1;
  if (s.isZoomedOut) {
    fitScale = Math.min((rect.width - 60) / patternW_px, (rect.height - 160) / patternH_px);
  }

  const newLineWeight = `${s.lineWeight}px`;
  if (dom.patternLayer.style.getPropertyValue("--line-weight") !== newLineWeight) {
    dom.patternLayer.style.setProperty("--line-weight", newLineWeight);
    dom.magContent.style.setProperty("--line-weight", newLineWeight);
  }

  const newQualityFilter = vs.isPanning ? "none" : Engine.getQualityFilter(s.lineWeight - 1, s.isMagnifying);
  if (dom.patternLayer.style.getPropertyValue("--quality-filter") !== newQualityFilter) {
    dom.patternLayer.style.setProperty("--quality-filter", newQualityFilter);
  }

  const fullThemeFilter = Engine.getThemeFilter(recolourHex);
  const newThemeFilter = vs.isPanning ? "none" : fullThemeFilter;
  if (dom.patternLayer.style.getPropertyValue("--theme-filter") !== newThemeFilter) {
    dom.patternLayer.style.setProperty("--theme-filter", newThemeFilter);
  }
  if (dom.magContent.style.getPropertyValue("--theme-filter") !== fullThemeFilter) {
    dom.magContent.style.setProperty("--theme-filter", fullThemeFilter);
  }
  
  const guidelineCtx = {
    isPanning: vs.isPanning,
    workspaceRect: rect,
    totalW,
    totalH,
    isSVG,
    themeFilter: fullThemeFilter
  };

  if (s.isZoomedOut) {
    const scaledW = patternW_px * fitScale;
    const scaledH = patternH_px * fitScale;
    const tx = rect.width / 2 - scaledW / 2;
    const ty = rect.height / 2 + 40 - scaledH / 2;
    const zoomOutMatrix: Engine.Matrix3x3 = [fitScale, 0, tx, 0, fitScale, ty, 0, 0, 1];
    dom.webglRenderer?.render({
      workspaceWidth: rect.width,
      workspaceHeight: rect.height,
      patternWidth: patternW_px,
      patternHeight: patternH_px,
      matrix: zoomOutMatrix,
      mirroredMatrix: null,
      clipLine: null,
      theme,
      lineWeight: s.lineWeight,
      visible: !s.isCalibrating,
    });

    dom.calWrapper.style.transform = "none";
    dom.patternLayer.style.transform = `translate(${tx}px, ${ty}px)`;
    dom.patternLayer.style.width = `${scaledW}px`;
    dom.patternLayer.style.height = `${scaledH}px`;

    const unitFactor = s.unit === "in" ? 1 : 2.54, pxToUnits = unitFactor / 96;
    const matW_screen = (s.width / pxToUnits) * fitScale / s.zoom, matH_screen = (s.height / pxToUnits) * fitScale / s.zoom;
    const rad = (-s.rotation * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const ux = -s.panX / s.zoom, uy = -s.panY / s.zoom;
    let rx = ux * cos - uy * sin, ry = ux * sin + uy * cos;
    if (s.flipH) rx = -rx; if (s.flipV) ry = -ry;

    dom.viewportRect.style.display = "block";
    dom.viewportRect.style.width = `${matW_screen}px`; dom.viewportRect.style.height = `${matH_screen}px`;
    const cx = rect.width / 2 + (rx / pxToUnits) * fitScale;
    const cy = rect.height / 2 + 40 + (ry / pxToUnits) * fitScale;
    dom.viewportRect.style.transform = `translate(${cx}px, ${cy}px) translate(-50%, -50%) rotate(${-s.rotation}deg) scaleX(${s.flipH ? -1 : 1}) scaleY(${s.flipV ? -1 : 1})`;
    
    const overlayResult = renderGuidelinesOverlay(Engine.settings, guidelineCtx);
    dom.guidelinesSvg.style.display = overlayResult.display;
    dom.guidelinesSvg.innerHTML = overlayResult.innerHTML;
    
    const draftResult = renderDraftingOverlay(Engine.settings, guidelineCtx);
    dom.draftingSvg.style.display = draftResult.display;
    dom.draftingSvg.innerHTML = draftResult.innerHTML;
    dom.patternLayer.style.clipPath = "";
    if (dom.mirroredLayer) {
      dom.mirroredLayer.style.clipPath = "";
      dom.mirroredLayer.style.display = "none";
    }
    return;
  }

  dom.viewportRect.style.display = "none";
  const finalMatrix3x3 = Engine.getProjectorMatrix3x3(s, totalW, totalH, true);

  const mirrorIdx = (s.selectedLineIndex >= 0 && s.selectedLineIndex < s.lines.length)
    ? s.selectedLineIndex
    : (s.mirroredLineIndex ?? -1);
  const isActiveMirror = !!(s.isMirroring && mirrorIdx >= 0 && mirrorIdx < s.lines.length && !s.isCalibrating);
  let mirroredMatrix3x3: Engine.Matrix3x3 | null = null;
  let clipLine: MirrorClipLine | null = null;
  if (isActiveMirror) {
    const line = s.lines[mirrorIdx];
    const F_pattern = Engine.getFlipAlongLineMatrix(line.points);
    mirroredMatrix3x3 = Engine.getProjectorMatrix3x3(s, totalW, totalH, true, F_pattern);
    clipLine = getMirrorClipLine(line.points[0], line.points[1], s.mirrorSide || "left");
  }

  dom.webglRenderer?.render({
    workspaceWidth: rect.width,
    workspaceHeight: rect.height,
    patternWidth: patternW_px,
    patternHeight: patternH_px,
    matrix: finalMatrix3x3,
    mirroredMatrix: mirroredMatrix3x3,
    clipLine,
    theme,
    lineWeight: s.lineWeight,
    visible: !s.isCalibrating,
  });

  const webglActive = !!dom.webglRenderer?.hasTexture();

  if (!vs.isPanning || !webglActive) {
    const finalMatrix = toMatrix3dString(finalMatrix3x3);
    dom.calWrapper.style.transform = "none";
    dom.patternLayer.style.transform = finalMatrix;
    dom.patternLayer.style.width = `${patternW_px}px`;
    dom.patternLayer.style.height = `${patternH_px}px`;

    if (dom.mirroredLayer) {
      if (isActiveMirror && mirroredMatrix3x3) {
        const line = s.lines[mirrorIdx];
        const mirroredMatrix = toMatrix3dString(mirroredMatrix3x3);

        const side = s.mirrorSide || "left";
        const clipPoly = getMirrorClipPolygon(line.points[0], line.points[1], side, patternW_px, patternH_px);
        dom.patternLayer.style.clipPath = clipPoly;
        dom.mirroredLayer.style.clipPath = clipPoly;

        dom.mirroredLayer.style.display = "block";
        dom.mirroredLayer.style.transform = mirroredMatrix;
        dom.mirroredLayer.style.width = `${patternW_px}px`;
        dom.mirroredLayer.style.height = `${patternH_px}px`;

        if (!webglActive && dom.mirroredLayer.innerHTML !== dom.patternLayer.innerHTML) {
          dom.mirroredLayer.innerHTML = dom.patternLayer.innerHTML;
        }
        if (dom.mirroredLayer.style.getPropertyValue("--line-weight") !== newLineWeight) {
          dom.mirroredLayer.style.setProperty("--line-weight", newLineWeight);
        }
        if (dom.mirroredLayer.style.getPropertyValue("--quality-filter") !== newQualityFilter) {
          dom.mirroredLayer.style.setProperty("--quality-filter", newQualityFilter);
        }
        if (dom.mirroredLayer.style.getPropertyValue("--theme-filter") !== newThemeFilter) {
          dom.mirroredLayer.style.setProperty("--theme-filter", newThemeFilter);
        }
      } else {
        dom.patternLayer.style.clipPath = "";
        dom.mirroredLayer.style.clipPath = "";
        dom.mirroredLayer.style.display = "none";
        dom.mirroredLayer.innerHTML = "";
      }
    } else {
      dom.patternLayer.style.clipPath = "";
    }
  }
  
  const overlayResult = renderGuidelinesOverlay(Engine.settings, guidelineCtx);
  if (dom.guidelinesSvg.style.display !== overlayResult.display) dom.guidelinesSvg.style.display = overlayResult.display;
  if (dom.guidelinesSvg.innerHTML !== overlayResult.innerHTML) dom.guidelinesSvg.innerHTML = overlayResult.innerHTML;

  const draftResult = renderDraftingOverlay(Engine.settings, guidelineCtx);
  if (dom.draftingSvg.style.display !== draftResult.display) dom.draftingSvg.style.display = draftResult.display;
  if (dom.draftingSvg.innerHTML !== draftResult.innerHTML) dom.draftingSvg.innerHTML = draftResult.innerHTML;

  if (!vs.isPanning) {
    if (!webglActive) {
      let pumpFrames = 0;
      const pump = () => {
        if (pumpFrames++ < 4) {
          dom.patternLayer.style.opacity = pumpFrames % 2 === 0 ? "0.99" : "1";
          requestAnimationFrame(pump);
        } else {
          dom.patternLayer.style.opacity = "1";
        }
      };
      requestAnimationFrame(pump);
    }
    ctx.updateWarningBanner();
  }
}
