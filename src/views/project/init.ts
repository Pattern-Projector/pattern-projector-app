import { setSeamBaseWidths } from "@/lib/seam-strokes";
import { state } from "@/state";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as PrepEngine from "@/views/import/engine";
import * as Engine from "@/views/project/engine";
import type { ProjectContext } from "./types";
import { applyLayerVisibility, applyPieceVisibility } from "@/lib/pattern-layers";
import { loadStylesFromSvg, applyStyleEdits } from "./edits";
import { readPatternBlock } from "@/lib/pattern-block";
import { placePatternSvg } from "./place-pattern";
import { applyPieceMoves, forgetPieceBounds, nameCopies } from "./piece-moves";
import { afterPaint } from "@/lib/opening";

const hasRealContent = () => 
  PrepEngine.cachedPrepData?.fileName === state.currentFileName && 
  PrepEngine.currentPageSVGs.length > 0 && 
  PrepEngine.currentPageSVGs.some(s => s.length > 50);

export const initPattern = async (
  ctx: ProjectContext, 
  updateCachedPages: () => void, 
  toolbarCallbacks: any,
  /** Called each time the pattern's on the page. */
  onPatternShown?: () => void,
) => {
  const { vs, dom, refreshView, updateTransform } = ctx;
  // Save & Project selected before the pattern was ready: it's projected once it is.
  const projectIfAsked = () => {
    if (!vs.pendingProjection) return;
    vs.pendingProjection = false;
    toolbarCallbacks.startProjecting();
  };

  if (hasRealContent() || vs.renderingFile === state.currentFileName) {
    if (hasRealContent()) {
      // Stitching and drawing the pages can keep the page busy, so the loader gets drawn first.
      vs.renderingFile = state.currentFileName;
      refreshView();
      await afterPaint();
      const pageWidth = PrepEngine.cachedPrepData?.dimensions?.width || 1000;
      const pageHeight = PrepEngine.cachedPrepData?.dimensions?.height || 1000;
      // An SVG opened here goes back as it was first put there. Wrapped in another SVG, as imported
      // pages are, its fabrics' pages would be measured from the wrong corner and cut off.
      const placedHere = PrepEngine.cachedPrepData?.pdfBuffer === null && PrepEngine.currentPageSVGs.length === 1;
      const stitchedSvg = placedHere ? PrepEngine.currentPageSVGs[0] : PrepEngine.stitchSVGs(PrepEngine.currentPageSVGs, PrepEngine.settings.currentLineCount, pageWidth, pageHeight, PrepEngine.settings.currentHorizontalMargin, PrepEngine.settings.currentVerticalMargin, "column", "top", true);
      dom.patternLayer.innerHTML = stitchedSvg;
      setSeamBaseWidths(dom.patternLayer);
      updateCachedPages();
      dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
      if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
      applyStyleEdits(dom.patternLayer, [dom.magContent]);
      nameCopies(dom.patternLayer);
      applyLayerVisibility(dom.patternLayer, PrepEngine.cachedPrepData?.layers || [], PrepEngine.cachedPrepData?.pieceLayers);
      applyPieceVisibility(dom.patternLayer, PrepEngine.cachedPrepData?.pieces || []);
      forgetPieceBounds();
      applyPieceMoves(dom.patternLayer);
      vs.renderingFile = "";
      updateTransform();
      refreshView();
      projectIfAsked();
    }
    return;
  }
  vs.renderingFile = state.currentFileName;
  // The loader is drawn (and its spinner started) before the pattern keeps the page busy: a spinner
  // that hasn't started can't turn while the page is stuck.
  await afterPaint();

  /** There's nothing to show, so there's nothing to wait for: the loader goes and says why. */
  const giveUp = () => {
    vs.renderingFile = "";
    if (!vs.pendingProjection) return;
    vs.pendingProjection = false;
    refreshView();
    showToast(t("Project.openFailed"), 6000);
  };

  /** The rest of showing a pattern, once it's on the page. */
  const showPatternText = (finalText: string) => {
    dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
    if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
    updateCachedPages();
    loadStylesFromSvg(finalText);
    forgetPieceBounds();
    nameCopies(dom.patternLayer);
    applyPieceMoves(dom.patternLayer);
    onPatternShown?.();
    vs.renderingFile = ""; updateTransform(); refreshView(); projectIfAsked();
  };

  try {
    if (state.currentSvg || (state.fileData && state.currentFileName.toLowerCase().endsWith(".svg"))) {
      let text = state.currentSvg ?? "";
      if (!text && state.fileData) {
        try {
          text = await state.fileData.text();
        } catch (e) {
          console.warn("Failed to read state.fileData.text(), attempting arrayBuffer fallback:", e);
          try {
            const buf = await state.fileData.arrayBuffer();
            text = new TextDecoder().decode(buf);
          } catch (e2) {
            if (state.thumbnail && state.thumbnail.includes("<svg")) {
              text = state.thumbnail;
            } else {
              console.error("Could not read SVG data:", e2);
              text = "";
            }
          }
        }
      }
      PrepEngine.resetSession(state.currentFileName);
      PrepEngine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: null, layers: null, pageCount: 1, lineStyles: null, dimensions: { width: 1000, height: 800 }, svgs: [text], viewTransform: null });
      const placed = placePatternSvg(text, dom.patternLayer, state.unit);
      if (PrepEngine.cachedPrepData) {
        if (placed.dimensions) PrepEngine.cachedPrepData.dimensions = placed.dimensions;
        if (placed.layers.length > 0) PrepEngine.cachedPrepData.layers = placed.layers;
        PrepEngine.cachedPrepData.pieces = placed.pieces;
        PrepEngine.cachedPrepData.pieceOrder = placed.pieces.length > 1 ? (readPatternBlock(text)?.edit?.pieceOrder ?? undefined) : undefined;
        PrepEngine.cachedPrepData.pieceLayers = placed.pieceLayers;
      }
      const { markings } = placed;
      if (markings) {
        if (Engine.settings.rectangles.length === 0 && markings.rectangles.length > 0) {
          Engine.settings.rectangles = markings.rectangles;
        }
        if (Engine.settings.draftingLines.length === 0 && markings.draftingLines.length > 0) {
          Engine.settings.draftingLines = Engine.normalizeDraftingLines(markings.draftingLines);
        }
        if (Engine.settings.draftingTexts.length === 0 && markings.draftingTexts.length > 0) {
          Engine.settings.draftingTexts = markings.draftingTexts;
        }
      }
      PrepEngine.updateCurrentSVGs([placed.finalText]);
      showPatternText(placed.finalText);
    } else {
      giveUp();
    }
  } catch (e: any) {
    giveUp();
    if (e instanceof DOMException && e.name === "AbortError" || e?.message?.includes("aborted")) {
      console.warn("File reading aborted:", e);
    } else {
      throw e;
    }
  }
};
