import { state } from "@/state";
import * as PrepEngine from "@/views/import/engine";
import * as Engine from "@/views/project/engine";
import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { adjustMultilineTextSpacing } from "@/lib/svg-text-spacing";
import type { ProjectContext } from "./types";
import { getStitchedDimensions } from "./rendering";
import { tagSvgForEditing, loadStylesFromSvg, applyStyleEdits } from "./edits";

export const hasRealContent = () => 
  PrepEngine.cachedPrepData?.fileName === state.currentFileName && 
  PrepEngine.currentPageSVGs.length > 0 && 
  PrepEngine.currentPageSVGs.some(s => s.length > 50);

export const initPattern = async (
  ctx: ProjectContext, 
  updateCachedPages: () => void, 
  toolbarCallbacks: any
) => {
  const { vs, dom, refreshView, updateTransform } = ctx;
  const mime = state.fileData instanceof File ? state.fileData.type : "application/pdf";
  const getEnabledLayers = () => {
    if (!PrepEngine.cachedPrepData?.layers) return null;
    return PrepEngine.cachedPrepData.layers
      .filter((l: any) => l.visible !== false)
      .flatMap((l: any) => (Array.isArray(l.indices) ? l.indices : [l.id]));
  };
  const getDisabledStyles = () => PrepEngine.cachedPrepData?.lineStyles ? PrepEngine.cachedPrepData.lineStyles.filter((s: any) => s.visible === false).map((s: any) => s.id) : [];
  const getStyleOverrides = () => {
    const overrides: Record<string, { fontSize?: number, strokeWidth?: number }> = {};
    if (PrepEngine.cachedPrepData?.lineStyles) {
      PrepEngine.cachedPrepData.lineStyles.forEach((s: any) => {
        const styleGroupId = s.id.split(":::")[0].replace("#", "");
        if (s.fontSizeOverride !== undefined || s.strokeWidthOverride !== undefined) {
          overrides[styleGroupId] = {
            fontSize: s.fontSizeOverride,
            strokeWidth: s.strokeWidthOverride
          };
        }
      });
    }
    return overrides;
  };

  PrepEngine.initEngine((data: any) => {
    if (data.type === "RESULT") { 
      PrepEngine.updateCurrentSVGs(data.svgs || [data.svg]); 
      vs.renderingFile = ""; 
      
      const pageWidth = PrepEngine.cachedPrepData?.dimensions?.width || 1000;
      const pageHeight = PrepEngine.cachedPrepData?.dimensions?.height || 1000;
      const stitchedSvg = PrepEngine.stitchSVGs(PrepEngine.currentPageSVGs, PrepEngine.settings.currentLineCount, pageWidth, pageHeight, PrepEngine.settings.currentHorizontalMargin, PrepEngine.settings.currentVerticalMargin, "column", "top", true);
      dom.patternLayer.innerHTML = stitchedSvg;
      updateCachedPages();
      dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
      if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
      
      adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);

      updateTransform(); 
    }
    else if (data.type === "METADATA") { 
      refreshView(); 
      const isMultiPage = data.pageCount > 1;
      const range = isMultiPage ? "1" : "1-";
      PrepEngine.postToWorker({ type: "RENDER", pageRange: range, renderIndividual: true, pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime, enabledLayers: getEnabledLayers(), disabledStyleIds: getDisabledStyles(), styleOverrides: getStyleOverrides() }); 
      PrepEngine.postToWorker({ type: "GET_LAYERS", pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime, sessionId: PrepEngine.currentSessionId });
      
      if (vs.pendingProjection) {
        vs.pendingProjection = false;
        toolbarCallbacks.startProjecting();
      }
    }
    else if (data.type === "LAYERS") {
      if (PrepEngine.cachedPrepData && data.layers) {
        if (PrepEngine.cachedPrepData.layers) {
          PrepEngine.cachedPrepData.layers = data.layers.map((l: any) => {
            const existing = (PrepEngine.cachedPrepData!.layers as any[]).find((ex: any) => ex.id === l.id);
            return existing ? { ...l, visible: existing.visible } : l;
          });
        } else {
          PrepEngine.cachedPrepData.layers = data.layers;
        }
      }
      refreshView();
    }
  });
  
  if (hasRealContent() || vs.renderingFile === state.currentFileName) {
    if (hasRealContent()) {
      const isMultiPage = PrepEngine.cachedPrepData && PrepEngine.cachedPrepData.pageCount > 1;
      if (isMultiPage) {
        vs.renderingFile = state.currentFileName;
        PrepEngine.postToWorker({ type: "RENDER", pageRange: "1", renderIndividual: true, pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime, enabledLayers: getEnabledLayers(), disabledStyleIds: getDisabledStyles(), styleOverrides: getStyleOverrides() });
      } else {
        const pageWidth = PrepEngine.cachedPrepData?.dimensions?.width || 1000;
        const pageHeight = PrepEngine.cachedPrepData?.dimensions?.height || 1000;
        const stitchedSvg = PrepEngine.stitchSVGs(PrepEngine.currentPageSVGs, PrepEngine.settings.currentLineCount, pageWidth, pageHeight, PrepEngine.settings.currentHorizontalMargin, PrepEngine.settings.currentVerticalMargin, "column", "top", true);
        dom.patternLayer.innerHTML = stitchedSvg;
        updateCachedPages();
        dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
        if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
        adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);
        applyStyleEdits(dom.patternLayer, [dom.magContent]);
        updateTransform();
      }
    }
    return;
  }
  vs.renderingFile = state.currentFileName;

  try {
    if (state.fileData && state.currentFileName.toLowerCase().endsWith(".svg")) {
      let text = state.currentSvg;
      if (!text) {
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
      let extractedLayers: { id: string | number; name: string; visible: boolean }[] = [];
      if (svgEl && PrepEngine.cachedPrepData) {
        const annotationsGroup = svgEl.querySelector(".drafting-annotations");
        if (annotationsGroup) {
          const draftingJson = annotationsGroup.getAttribute("data-drafting-json");
          if (draftingJson) {
            svgEl.setAttribute("data-drafting-json", draftingJson);
            try {
              const parsed = JSON.parse(draftingJson);
              if (Engine.settings.rectangles.length === 0 && Array.isArray(parsed.rectangles)) {
                Engine.settings.rectangles = parsed.rectangles;
              }
              if (Engine.settings.draftingLines.length === 0 && Array.isArray(parsed.draftingLines)) {
                Engine.settings.draftingLines = Engine.normalizeDraftingLines(parsed.draftingLines);
              }
              if (Engine.settings.draftingTexts.length === 0 && Array.isArray(parsed.draftingTexts)) {
                Engine.settings.draftingTexts = parsed.draftingTexts;
              }
            } catch {
              // ignore malformed JSON
            }
          }
          svgEl.querySelectorAll(".drafting-annotations").forEach((el) => el.remove());
        }
        const vb = svgEl.viewBox.baseVal;
        let w = vb.width || 1000;
        let h = vb.height || 800;
        w = parseSvgLengthToPixels(svgEl.getAttribute("width"), w * (72 / 96));
        h = parseSvgLengthToPixels(svgEl.getAttribute("height"), h * (72 / 96));
        PrepEngine.cachedPrepData.dimensions = { width: w, height: h };

        const inkscapeLayers = Array.from(svgEl.querySelectorAll("g[inkscape\\:groupmode='layer'], g[*|groupmode='layer']"));
        if (inkscapeLayers.length > 0) {
          const layerMap = new Map<string, { id: string; name: string; visible: boolean }>();
          inkscapeLayers.forEach((g, idx) => {
            const rawName = g.getAttribute("inkscape:label") || g.getAttribute("label") || g.id || `Layer ${idx + 1}`;
            const name = rawName.trim();
            if (!layerMap.has(name)) {
              const id = g.id || `layer-${layerMap.size}`;
              const isVisible = (g as SVGElement).style.display !== "none" && g.getAttribute("display") !== "none";
              layerMap.set(name, { id, name, visible: isVisible });
            }
            const layerId = layerMap.get(name)!.id;
            g.setAttribute("data-layer-id", layerId.toString());
          });
          extractedLayers = Array.from(layerMap.values());
        } else {
          const topGroups = Array.from(svgEl.children).filter(
            (c) => c.tagName.toLowerCase() === "g" && c.id && !c.id.toLowerCase().startsWith("defs") && !c.id.toLowerCase().startsWith("grid")
          );
          if (topGroups.length > 1) {
            const layerMap = new Map<string, { id: string; name: string; visible: boolean }>();
            topGroups.forEach((g, idx) => {
              const rawName = g.getAttribute("label") || g.id.replace(/[_-]/g, " ") || `Layer ${idx + 1}`;
              const name = rawName.trim();
              if (!layerMap.has(name)) {
                const id = g.id || `layer-${layerMap.size}`;
                const isVisible = (g as SVGElement).style.display !== "none" && g.getAttribute("display") !== "none";
                layerMap.set(name, { id, name, visible: isVisible });
              }
              const layerId = layerMap.get(name)!.id;
              g.setAttribute("data-layer-id", layerId.toString());
            });
            extractedLayers = Array.from(layerMap.values());
          }
        }
        if (extractedLayers.length > 0) {
          PrepEngine.cachedPrepData.layers = extractedLayers;
        }
      }
      const isMutated = (extractedLayers.length > 0) || text.includes("drafting-annotations");
      const serialized = isMutated && svgEl ? new XMLSerializer().serializeToString(svgEl) : text;
      const finalText = tagSvgForEditing(serialized.replace(/<svg\s/, '<svg class="pattern-page" '));
      PrepEngine.updateCurrentSVGs([finalText]);
      dom.patternLayer.innerHTML = finalText;
      dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
      if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
      updateCachedPages();
      adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);
      loadStylesFromSvg(finalText);
      vs.renderingFile = ""; updateTransform(); refreshView();
    } else if (state.fileData && state.currentFileName.toLowerCase().match(/\.(png|jpe?g|gif|webp)$/i)) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(state.fileData as File);
      });
      const img = new Image();
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        img.src = dataUrl;
      });
      const w = img.width * (72 / 96);
      const h = img.height * (72 / 96);
      const svg = `<svg class="pattern-page" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg"><image href="${dataUrl}" width="${w}" height="${h}" /></svg>`;
      
      PrepEngine.resetSession(state.currentFileName);
      PrepEngine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: null, layers: null, pageCount: 1, lineStyles: null, dimensions: { width: w, height: h }, svgs: [svg], viewTransform: null });
      PrepEngine.updateCurrentSVGs([svg]);
      dom.patternLayer.innerHTML = svg;
      dom.magnifier.querySelectorAll<HTMLElement>(".magnifier-content").forEach((m) => { m.innerHTML = ""; });
      if (dom.mirroredLayer) dom.mirroredLayer.innerHTML = "";
      updateCachedPages();
      vs.renderingFile = ""; updateTransform(); refreshView();
    } else if (state.fileData && (!PrepEngine.currentPdfBuffer || PrepEngine.cachedPrepData?.fileName !== state.currentFileName)) {
      const buf = await state.fileData.arrayBuffer(); 
      PrepEngine.resetSession(state.currentFileName);
      PrepEngine.setPdfBuffer(buf); 
      PrepEngine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: buf, layers: null, pageCount: 0, lineStyles: null, dimensions: null, svgs: null, viewTransform: null });
      PrepEngine.postToWorker({ type: "GET_METADATA", pdfBuffer: buf, mimeType: mime });
      PrepEngine.postToWorker({ type: "GET_LAYERS", pdfBuffer: buf, mimeType: mime });
    } else if (PrepEngine.currentPdfBuffer && PrepEngine.cachedPrepData?.fileName === state.currentFileName) {
      if (!PrepEngine.cachedPrepData?.pageCount) {
        PrepEngine.postToWorker({ type: "GET_METADATA", pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime });
        PrepEngine.postToWorker({ type: "GET_LAYERS", pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime });
      } else {
        const isMultiPage = PrepEngine.cachedPrepData.pageCount > 1;
        const range = isMultiPage ? "1" : "1-";
        PrepEngine.postToWorker({ type: "RENDER", pageRange: range, renderIndividual: true, pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime, enabledLayers: getEnabledLayers(), disabledStyleIds: getDisabledStyles(), styleOverrides: getStyleOverrides() });
        if (!PrepEngine.cachedPrepData.layers) {
          PrepEngine.postToWorker({ type: "GET_LAYERS", pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime });
        }
      }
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
