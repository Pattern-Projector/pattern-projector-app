import * as Engine from "@/views/project/engine";
import * as PrepEngine from "@/views/import/engine";
import { state } from "@/state";
import { renderGuidelinesOverlay } from "@/components/guideline/overlay";
import { renderDraftingOverlay } from "@/components/drafting/overlay";
import { flatMatrixAt, Point, toMatrix3dString, type Matrix3x3 } from "@/lib/canvas-utils";
import type { ProjectContext } from "./types";
import { getMirrorClipLine, pageStrokeMargin, type MirrorClipLine } from "./webgl-renderer";
import { isPieceHeld, pageReach, patternReach } from "./piece-moves";
import { markExtendStateDirty } from "@/lib/extend/controller";
import { onlyPageCss, readPages, type SvgPage } from "@/lib/svg-pages";
import { getLineColour, type LineColour } from "@/lib/theme";

const pagesBySvg = new WeakMap<Element, SvgPage[]>();

/** The pages of the pattern shown (see svg-pages.ts): none for a pattern without fabrics laid out. */
export function patternPages(patternLayer: Element): SvgPage[] {
  const svg = patternLayer.querySelector("svg");
  if (!svg) return [];
  let pages = pagesBySvg.get(svg);
  if (!pages) {
    pages = readPages(svg);
    pagesBySvg.set(svg, pages);
  }
  return pages;
}

/**
 * The page to show when none is picked: the first fabric with pieces laid out on it (the cutting
 * layout is what's wanted at the cutting table), else the pattern's.
 */
export function defaultPage(patternLayer: Element): SvgPage | null {
  const pages = patternPages(patternLayer);
  const svg = patternLayer.querySelector("svg");
  const withPieces = new Set(Array.from(svg?.querySelectorAll("[data-fabric]") ?? []).filter((g) => g.querySelector("use")).map((g) => g.getAttribute("data-fabric")));
  const laidOut = pages.find((p) => p.id !== "pattern" && withPieces.has(p.id));
  return laidOut ?? pages.find((p) => p.id === "pattern") ?? null;
}

/**
 * The first time a pattern with fabrics laid out is shown, its cutting layout is picked, with the
 * Show toolbar open so it's plain there are other pages (while calibrating, it's open once that's
 * saved). The page is kept with the pattern, so this happens once. True when it did.
 */
export function showFabricsFirstTime(patternLayer: Element): boolean {
  const s = Engine.settings;
  if (s.page !== undefined || patternPages(patternLayer).length < 2) return false;
  s.page = defaultPage(patternLayer)?.id;
  Object.assign(s, { showLayers: true, showGuideline: false, showDraftingToolbar: false });
  Engine.saveSettings();
  return true;
}

/** The page picked to show (the default when none is, or it's gone), or null with no pages. */
export function shownPage(patternLayer: Element, picked: string | undefined): SvgPage | null {
  const pages = patternPages(patternLayer);
  return (picked !== undefined ? pages.find((p) => p.id === picked) : undefined) ?? defaultPage(patternLayer);
}

/**
 * The page picked, in pattern pixels (`width` across the whole SVG): where the rest isn't drawn.
 * Null shows everything.
 */
function shownPageRect(patternLayer: Element, picked: string | undefined, width: number): { x: number; y: number; w: number; h: number } | null {
  const page = shownPage(patternLayer, picked);
  const vb = patternLayer.querySelector("svg")?.viewBox?.baseVal;
  if (!page || !vb || !(vb.width > 0)) return null;
  const k = width / vb.width;
  return { x: (page.x - vb.x) * k, y: (page.y - vb.y) * k, w: page.width * k, h: page.height * k };
}

/** The fabric whose page is shown, or null for the pattern's page (or a pattern with no pages). */
function shownFabric(patternLayer: Element, picked: string | undefined): string | null {
  const id = shownPage(patternLayer, picked)?.id;
  if (!id || id === "pattern") return null;
  return patternLayer.querySelector(`g[data-fabric="${id.replace(/["\\]/g, "")}"]`) ? id : null;
}

/** Shows only a fabric (or the pattern without its fabrics) in the pattern and its copies: the magnifier, the mirror, and a piece being moved. */
function showOnlyPage(container: HTMLElement, fabric: string | null) {
  let style = container.querySelector<HTMLStyleElement>(":scope > style.only-page");
  const css = onlyPageCss(".pattern-layer > svg", fabric);
  if ((style?.textContent ?? "") === css) return;
  if (!style) {
    style = document.createElement("style");
    style.className = "only-page";
    container.append(style);
  }
  style.textContent = css;
}

/** How far past the pattern's edges to draw, so a piece that's gone over one still shows (to the next 48 units). */
function bleedPast(width: number, height: number): number {
  const reach = patternReach();
  if (!reach) return 0;
  const past = Math.max(0, -reach.x, -reach.y, reach.x + reach.w - width, reach.y + reach.h - height);
  return past > 0 ? Math.min(1920, Math.ceil((past + 8) / 48) * 48) : 0;
}

/** The page shown, widened to take in what's gone past its edges. */
function widenPage(page: { x: number; y: number; w: number; h: number }, id: string): { x: number; y: number; w: number; h: number } {
  const over = pageReach(id);
  if (!over) return page;
  const x = Math.min(page.x, over.x * Engine.PDF_TO_CSS_UNITS), y = Math.min(page.y, over.y * Engine.PDF_TO_CSS_UNITS);
  return {
    x,
    y,
    w: Math.max(page.x + page.w, (over.x + over.w) * Engine.PDF_TO_CSS_UNITS) - x,
    h: Math.max(page.y + page.h, (over.y + over.h) * Engine.PDF_TO_CSS_UNITS) - y,
  };
}

function getMirrorClipPolygon(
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

/** The projector window has the pattern's size from the controller, not from its own import. */
let stitchedOverride: { totalW: number; totalH: number; isSVG: boolean } | null = null;
export function setStitchedDimensionsOverride(dims: { totalW: number; totalH: number; isSVG: boolean } | null) {
  stitchedOverride = dims;
}

export function getStitchedDimensions() {
  if (stitchedOverride) return { ...stitchedOverride };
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

/**
 * Points the magnifier at a spot: its copy of the pattern, 4× and centred on the spot, and when
 * the pattern is mirrored a second copy reflected across the mirror line, each clipped to its
 * side the same way as the projection.
 */
export function setMagnifierView(
  magContent: HTMLElement,
  s: Engine.ProjectSettings,
  totalW: number,
  totalH: number,
  local: { x: number; y: number },
  half: number,
) {
  // Flat, not in perspective: on a phone the whole screen flashes when a copy this big is warped a lot.
  const pointAt = (el: HTMLElement, matrix: Matrix3x3) => {
    const flat = flatMatrixAt(matrix, local, { x: half, y: half }, 4);
    el.style.visibility = flat ? "" : "hidden";
    if (flat) el.style.transform = flat;
  };
  pointAt(magContent, Engine.getProjectorMatrix3x3(s, totalW, totalH, true));

  const mirrorEl = magContent.parentElement?.querySelector<HTMLElement>(".magnifier-mirror");
  const mirror = Engine.getActiveMirror(s);
  if (!mirrorEl || !mirror) {
    magContent.style.clipPath = "";
    if (mirrorEl) mirrorEl.style.display = "none";
    return;
  }
  const w = totalW * Engine.PDF_TO_CSS_UNITS;
  const h = totalH * Engine.PDF_TO_CSS_UNITS;
  // "Has it been filled?" by its first child: reading innerHTML would serialize the whole
  // pattern on every move of the magnifier.
  if (!mirrorEl.firstChild && magContent.firstChild) mirrorEl.innerHTML = magContent.innerHTML;
  for (const prop of ["--theme-filter", "--line-weight"]) {
    const value = magContent.style.getPropertyValue(prop);
    if (mirrorEl.style.getPropertyValue(prop) !== value) mirrorEl.style.setProperty(prop, value);
  }
  const clip = getMirrorClipPolygon(mirror.line.points[0], mirror.line.points[1], mirror.side, w, h);
  magContent.style.clipPath = clip;
  mirrorEl.style.clipPath = clip;
  mirrorEl.style.display = "block";
  mirrorEl.style.width = `${w}px`;
  mirrorEl.style.height = `${h}px`;
  const flip = Engine.getFlipAlongLineMatrix(mirror.line.points);
  pointAt(mirrorEl, Engine.getProjectorMatrix3x3(s, totalW, totalH, true, flip));
}

function getProjectionColour(dom: ProjectContext["dom"]): LineColour {
  const attr = dom.container.dataset.projectionColour;
  if (attr === "light" || attr === "dark" || attr === "green") return attr;
  return getLineColour();
}

function updateFilters(dom: ProjectContext["dom"], colour: LineColour) {
  const recolourHex = colour === "green" ? "#00ff00" : (colour === "dark" ? "#ffffff" : undefined);
  if (dom.recolorMatrixEl) {
    const matrixValues = recolourHex ? Engine.getRecolourMatrix(recolourHex) : "1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0";
    if (dom.recolorMatrixEl.getAttribute("values") !== matrixValues) {
      dom.recolorMatrixEl.setAttribute("values", matrixValues);
    }
  }
}



export function updateTransform(ctx: ProjectContext) {
  markExtendStateDirty();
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

  const colour = getProjectionColour(dom);
  if (dom.container.dataset.projectionColour !== colour) dom.container.dataset.projectionColour = colour;
  if (dom.magnifier.dataset.projectionColour !== colour) dom.magnifier.dataset.projectionColour = colour;

  updateFilters(dom, colour);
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
  if (needMagnifier && !dom.magContent.firstChild && dom.patternLayer.firstChild) {
    dom.magContent.innerHTML = dom.patternLayer.innerHTML;
  }
  const newMagDisplay = needMagnifier ? "block" : "none";
  if (dom.magContent.style.display !== newMagDisplay) {
    dom.magContent.style.display = newMagDisplay;
  }
  
  const showGridOverlay = s.isCalibrating || s.showGrid || s.showWrongSide;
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
      theme: colour,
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
      const dotRgb = colour === "light" ? "37, 99, 235" : "96, 165, 250";
      dom.gridOverlay.style.backgroundImage = `radial-gradient(rgba(${dotRgb}, 0.4) 20%, transparent 21%), radial-gradient(rgba(${dotRgb}, 0.4) 20%, transparent 21%)`;
      dom.gridOverlay.style.backgroundSize = "30px 30px";
      dom.gridOverlay.style.backgroundPosition = "0 0, 15px 15px";
    } else {
      dom.gridOverlay.style.backgroundImage = "none";
      dom.gridOverlay.style.backgroundSize = "";
      dom.gridOverlay.style.backgroundPosition = "";
    }
  }
  
  const recolourHex = colour === "green" ? "#00ff00" : (colour === "dark" ? "#ffffff" : undefined);

  const { totalW, totalH, isSVG } = getStitchedDimensions();
  
  const patternW_px = totalW * Engine.PDF_TO_CSS_UNITS;
  const patternH_px = totalH * Engine.PDF_TO_CSS_UNITS;
  // A pattern with pages shows one at a time: the rest isn't drawn, and the view centres on it.
  const ownPage = shownPageRect(dom.patternLayer, s.page, patternW_px);
  // Pieces that have gone past the page's edge are still drawn: the page's clip and the drawing grow to take them in.
  const page = ownPage && widenPage(ownPage, shownPage(dom.patternLayer, s.page)?.id ?? "pattern");
  const bleed = bleedPast(patternW_px, patternH_px);
  // A piece moved off the fabric can lie over the pattern's page, so that's left out, not only cropped.
  const fabric = shownFabric(dom.patternLayer, s.page);
  showOnlyPage(dom.container, fabric);
  // Pages made in another app aren't fabrics: they can only be cropped.
  const hasFabrics = fabric !== null || (!!ownPage && shownPage(dom.patternLayer, s.page)?.id === "pattern");
  s.pageRect = ownPage && { x: ownPage.x / Engine.PDF_TO_CSS_UNITS, y: ownPage.y / Engine.PDF_TO_CSS_UNITS, w: ownPage.w / Engine.PDF_TO_CSS_UNITS, h: ownPage.h / Engine.PDF_TO_CSS_UNITS };
  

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

  // The line the mirror was turned on with, even when another guideline is selected. The
  // reflection is in pattern space, so the same one applies to the projection and the overview.
  const mirror = Engine.getActiveMirror(s);
  const mirrorFlip = mirror ? Engine.getFlipAlongLineMatrix(mirror.line.points) : null;
  const clipLine: MirrorClipLine | null = mirror ? getMirrorClipLine(mirror.line.points[0], mirror.line.points[1], mirror.side) : null;

  /** The SVG (non-WebGL) path's page: everything outside it clipped away. */
  const clipPad = pageStrokeMargin(s.lineWeight);
  // Not while a piece is moved: it can go anywhere, and the other pages are hidden (see showOnlyPage).
  const pageClip = page && !(isPieceHeld() && hasFabrics)
    ? `inset(${page.y - clipPad}px ${patternW_px - page.x - page.w - clipPad}px ${patternH_px - page.y - page.h - clipPad}px ${page.x - clipPad}px)`
    : "";

  /** The mirrored copy for the SVG (non-WebGL) path: clipped to the side being replaced. */
  const syncMirroredLayer = (mirroredMatrix3x3: Matrix3x3 | null, webglActive: boolean) => {
    if (!dom.mirroredLayer) {
      dom.patternLayer.style.clipPath = pageClip;
      return;
    }
    if (mirror && mirroredMatrix3x3) {
      const clipPoly = getMirrorClipPolygon(mirror.line.points[0], mirror.line.points[1], mirror.side, patternW_px, patternH_px);
      dom.patternLayer.style.clipPath = clipPoly;
      dom.mirroredLayer.style.clipPath = clipPoly;
      dom.mirroredLayer.style.display = "block";
      dom.mirroredLayer.style.transform = toMatrix3dString(mirroredMatrix3x3);
      dom.mirroredLayer.style.width = `${patternW_px}px`;
      dom.mirroredLayer.style.height = `${patternH_px}px`;
      // Filled once; it's emptied whenever the pattern or its styles change.
      if (!webglActive && !dom.mirroredLayer.firstChild && dom.patternLayer.firstChild) {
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
      dom.patternLayer.style.clipPath = pageClip;
      dom.mirroredLayer.style.clipPath = "";
      dom.mirroredLayer.style.display = "none";
      dom.mirroredLayer.innerHTML = "";
    }
  };

  if (s.isZoomedOut) {
    // The overview shows the pattern rotated and flipped as on the mat, and mirrored as projected.
    const { matrix: zoomOutMatrix, fitScale, center } = Engine.getZoomedOutView(s, rect, totalW, totalH);
    dom.webglRenderer?.render({
      workspaceWidth: rect.width,
      workspaceHeight: rect.height,
      patternWidth: patternW_px,
      patternHeight: patternH_px,
      matrix: zoomOutMatrix,
      mirroredMatrix: mirrorFlip ? Engine.mmul(zoomOutMatrix, mirrorFlip) : null,
      clipLine,
      page,
      fabric,
      bleed,
      theme: colour,
      lineWeight: s.lineWeight,
      visible: !s.isCalibrating,
    });

    dom.calWrapper.style.transform = "none";
    dom.patternLayer.style.transform = toMatrix3dString(zoomOutMatrix);
    dom.patternLayer.style.width = `${patternW_px}px`;
    dom.patternLayer.style.height = `${patternH_px}px`;

    // The projected area, drawn upright since the overview is already in the mat's orientation.
    const unitFactor = s.unit === "in" ? 1 : 2.54, pxToUnits = unitFactor / 96;
    const matW_screen = (s.width / pxToUnits) * fitScale / s.zoom, matH_screen = (s.height / pxToUnits) * fitScale / s.zoom;
    const ux = -s.panX / s.zoom, uy = -s.panY / s.zoom;

    dom.viewportRect.style.display = "block";
    dom.viewportRect.style.width = `${matW_screen}px`; dom.viewportRect.style.height = `${matH_screen}px`;
    const cx = center.x + (ux / pxToUnits) * fitScale;
    const cy = center.y + (uy / pxToUnits) * fitScale;
    dom.viewportRect.style.transform = `translate(${cx}px, ${cy}px) translate(-50%, -50%)`;
    
    const overlayResult = renderGuidelinesOverlay(Engine.settings, guidelineCtx);
    dom.guidelinesSvg.style.display = overlayResult.display;
    dom.guidelinesSvg.innerHTML = overlayResult.innerHTML;
    
    const draftResult = renderDraftingOverlay(Engine.settings, guidelineCtx);
    dom.draftingSvg.style.display = draftResult.display;
    dom.draftingSvg.innerHTML = draftResult.innerHTML;
    syncMirroredLayer(mirrorFlip ? Engine.mmul(zoomOutMatrix, mirrorFlip) : null, !!dom.webglRenderer?.hasTexture());
    return;
  }

  dom.viewportRect.style.display = "none";
  const finalMatrix3x3 = Engine.getProjectorMatrix3x3(s, totalW, totalH, true);

  const mirroredMatrix3x3 = mirrorFlip ? Engine.getProjectorMatrix3x3(s, totalW, totalH, true, mirrorFlip) : null;

  dom.webglRenderer?.render({
    workspaceWidth: rect.width,
    workspaceHeight: rect.height,
    patternWidth: patternW_px,
    patternHeight: patternH_px,
    matrix: finalMatrix3x3,
    mirroredMatrix: mirroredMatrix3x3,
    clipLine,
    page,
    fabric,
    bleed,
    theme: colour,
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

    syncMirroredLayer(mirroredMatrix3x3, webglActive);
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
