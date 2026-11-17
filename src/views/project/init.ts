import { state } from "@/state";
import * as PrepEngine from "@/views/import/engine";
import * as Engine from "@/views/project/engine";
import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { adjustMultilineTextSpacing } from "@/lib/svg-text-spacing";
import type { ProjectContext } from "./types";
import { readLayers, readPieces, applyLayerVisibility, applyPieceVisibility, type PatternLayer } from "@/lib/pattern-layers";
import { tagSvgForEditing, loadStylesFromSvg, applyStyleEdits, readMarkingsFromSvgEl } from "./edits";

const hasRealContent = () => 
  PrepEngine.cachedPrepData?.fileName === state.currentFileName && 
  PrepEngine.currentPageSVGs.length > 0 && 
  PrepEngine.currentPageSVGs.some(s => s.length > 50);

export const initPattern = async (
  ctx: ProjectContext, 
  updateCachedPages: () => void, 
  toolbarCallbacks: any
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
      const pageWidth = PrepEngine.cachedPrepData?.dimensions?.width || 1000;
      const pageHeight = PrepEngine.cachedPrepData?.dimensions?.height || 1000;
      const stitchedSvg = PrepEngine.stitchSVGs(PrepEngine.currentPageSVGs, PrepEngine.settings.currentLineCount, pageWidth, pageHeight, PrepEngine.settings.currentHorizontalMargin, PrepEngine.settings.currentVerticalMargin, "column", "top", true);
      dom.patternLayer.innerHTML = stitchedSvg;
      updateCachedPages();
      dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
      if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
      adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);
      applyStyleEdits(dom.patternLayer, [dom.magContent]);
      applyLayerVisibility(dom.patternLayer, PrepEngine.cachedPrepData?.layers || []);
      applyPieceVisibility(dom.patternLayer, PrepEngine.cachedPrepData?.pieces || []);
      updateTransform();
    }
    return;
  }
  vs.renderingFile = state.currentFileName;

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
      const parser = new DOMParser(), doc = parser.parseFromString(text, "image/svg+xml"), svgEl = doc.querySelector("svg");
      let extractedLayers: PatternLayer[] = [];
      let hadMarkings = false;
      if (svgEl && PrepEngine.cachedPrepData) {
        const vb = svgEl.viewBox.baseVal;
        let w = vb.width || 1000;
        let h = vb.height || 800;
        w = parseSvgLengthToPixels(svgEl.getAttribute("width"), w);
        h = parseSvgLengthToPixels(svgEl.getAttribute("height"), h);
        PrepEngine.cachedPrepData.dimensions = { width: w, height: h };

        const markings = readMarkingsFromSvgEl(svgEl, state.unit, { totalW: w, totalH: h });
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
          svgEl.querySelectorAll('g[data-piece="Markings"], g#Markings, .drafting-annotations').forEach((el) => {
            hadMarkings = true;
            el.remove();
          });
        }

        extractedLayers = readLayers(svgEl);
        if (extractedLayers.length > 0) {
          PrepEngine.cachedPrepData.layers = extractedLayers;
        }
        PrepEngine.cachedPrepData.pieces = readPieces(svgEl);
      }
      const isMutated = (extractedLayers.length > 0) || hadMarkings;
      const serialized = isMutated && svgEl ? new XMLSerializer().serializeToString(svgEl) : text;
      const finalText = tagSvgForEditing(serialized.replace(/<svg\s/, '<svg class="pattern-page" '));
      PrepEngine.updateCurrentSVGs([finalText]);
      dom.patternLayer.innerHTML = finalText;
      dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
      if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
      updateCachedPages();
      adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);
      loadStylesFromSvg(finalText);
      vs.renderingFile = ""; updateTransform(); refreshView(); projectIfAsked();
    } else {
      vs.renderingFile = "";
    }
  } catch (e: any) {
    if (e instanceof DOMException && e.name === "AbortError" || e?.message?.includes("aborted")) {
      console.warn("File reading aborted:", e);
      vs.renderingFile = "";
    } else {
      throw e;
    }
  }
};
