/**
 * The area the pages are shown in: its pan and zoom, and on the Stitch tab the stitched pattern
 * drawn with WebGL, which stays quick however big it is.
 */
import { el } from "@/lib/dom";
import * as Engine from "@/views/import/engine";
import { pageChipSize, PAGE_CHIP_PX, type createPageGrid } from "@/components/page-grid";
import { WebGLPatternRenderer } from "@/views/project/webgl-renderer";
import type { ImportViewState } from "./view-state";

/** The size of a page as it's laid out (turned if the pages are), in points. */
export function layoutPageSizePt(): { pageWidthPt: number; pageHeightPt: number } {
  const { settings } = Engine;
  let width = Engine.cachedPrepData?.dimensions?.width || settings.pageWidth || 1000;
  let height = Engine.cachedPrepData?.dimensions?.height || settings.pageHeight || 1000;
  if (settings.pageRotation === 90 || settings.pageRotation === 270) [width, height] = [height, width];
  return { pageWidthPt: width * (72 / 96), pageHeightPt: height * (72 / 96) };
}

interface StitchPreviewContext {
  vs: ImportViewState;
  pageGridComponent: ReturnType<typeof createPageGrid>;
  zoomWrapper: HTMLElement;
  /** Called when more of the page grid has been drawn, so it can be marked up again. */
  onPagesDrawn: () => void;
}

export function createStitchPreview({ vs, pageGridComponent, zoomWrapper, onPagesDrawn }: StitchPreviewContext) {
  const { settings } = Engine;

  const preview = el("div", { class: "output-preview import-preview-area" }, [zoomWrapper]);

  const webglPatternLayer = el("div", { class: "webgl-pattern-source", style: "display: none;" });
  const webglRenderer = new WebGLPatternRenderer(preview, webglPatternLayer, () => {
    preview.classList.toggle("webgl-ready", webglRenderer.hasTexture());
    updateTransform(false);
  });
  preview.insertBefore(webglRenderer.canvas, zoomWrapper);

  let lastAppliedPageChipScale = "";
  let lastAppliedZoomScale = -1;

  const updateWebglStitchedSvg = () => {
    if (!webglRenderer.isSupported()) return;
    if (Engine.currentPageSVGs.length === 0 || Engine.currentPageSVGs.some((s) => s.includes("Loading..."))) {
      webglPatternLayer.innerHTML = "";
      webglRenderer.invalidateTexture();
      return;
    }
    const { pageWidthPt, pageHeightPt } = layoutPageSizePt();
    const stitched = Engine.stitchSVGs(
      Engine.currentPageSVGs,
      settings.currentLineCount || 1,
      pageWidthPt,
      pageHeightPt,
      settings.currentHorizontalMargin || 0,
      settings.currentVerticalMargin || 0,
      settings.currentLineDirection || "column",
      settings.currentVerticalAlignment || "top",
      true,
      settings.lineOffsets || {}
    );
    webglPatternLayer.innerHTML = stitched;
    webglRenderer.invalidateTexture();
    updateTransform(false);
  };

  const updateTransform = (saveToCache: boolean = true) => {
    zoomWrapper.style.transform = `translate(${vs.panX}px, ${vs.panY}px) scale(${vs.zoomScale})`;
    if (vs.zoomScale !== lastAppliedZoomScale) {
      lastAppliedZoomScale = vs.zoomScale;
      zoomWrapper.style.setProperty("--zoom-scale", `${vs.zoomScale}`);
    }
    // The page numbers: their full size on screen, smaller once the pages are small, and hidden
    // (tap the page instead) when they'd be too small to use. See pageChipSize.
    {
      const pageSide = Math.min(
        settings.pageWidth || Engine.cachedPrepData?.dimensions?.width || 1000,
        settings.pageHeight || Engine.cachedPrepData?.dimensions?.height || 1000,
      );
      const chip = pageChipSize(pageSide * vs.zoomScale);
      const scale = String(chip.px / PAGE_CHIP_PX / vs.zoomScale);
      if (scale !== lastAppliedPageChipScale) {
        lastAppliedPageChipScale = scale;
        zoomWrapper.style.setProperty("--page-btn-scale", scale);
      }
      preview.classList.toggle("page-numbers-hidden", chip.hidden);
    }
    if (Engine.cachedPrepData && saveToCache) {
      Engine.cachedPrepData.viewTransform = { zoom: vs.zoomScale, x: vs.panX, y: vs.panY };
    }

    const isStitchTab = vs.activeTab === "stitch";
    const webglActive = isStitchTab && webglRenderer.isSupported();
    preview.classList.toggle("active-tab-stitch", isStitchTab);

    if (webglActive) {
      const { pageWidthPt, pageHeightPt } = layoutPageSizePt();
      const isCol = settings.currentLineDirection === "column";
      const cols = isCol ? (settings.currentLineCount || 1) : Math.ceil(Engine.currentPageSVGs.length / (settings.currentLineCount || 1));
      const rows = isCol ? Math.ceil(Engine.currentPageSVGs.length / (settings.currentLineCount || 1)) : (settings.currentLineCount || 1);
      const totalWPt = cols * pageWidthPt - (cols - 1) * (settings.currentHorizontalMargin || 0);
      const totalHPt = rows * pageHeightPt - (rows - 1) * (settings.currentVerticalMargin || 0);
      const patternWidthPx = totalWPt * (96 / 72);
      const patternHeightPx = totalHPt * (96 / 72);

      webglRenderer.render({
        workspaceWidth: preview.clientWidth || 1000,
        workspaceHeight: preview.clientHeight || 1000,
        patternWidth: patternWidthPx,
        patternHeight: patternHeightPx,
        matrix: [
          vs.zoomScale, 0, vs.panX,
          0, vs.zoomScale, vs.panY,
          0, 0, 1
        ],
        mirroredMatrix: null,
        clipLine: null,
        theme: "light",
        lineWeight: 1,
        visible: isStitchTab && !settings.isDraggingOverlap && webglRenderer.hasTexture(),
      });
    } else if (webglRenderer.isSupported()) {
      webglRenderer.render({
        workspaceWidth: preview.clientWidth || 1000,
        workspaceHeight: preview.clientHeight || 1000,
        patternWidth: 1,
        patternHeight: 1,
        matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        mirroredMatrix: null,
        clipLine: null,
        theme: "light",
        lineWeight: 1,
        visible: false,
      });
    }

    if (pageGridComponent.updateVirtualization?.()) {
      onPagesDrawn();
    }
  };

  const destroy = () => {
    webglRenderer.destroy();
    webglPatternLayer.remove();
  };

  return { element: preview, updateTransform, updateStitchedPicture: updateWebglStitchedSvg, destroy };
}
