import { state } from "@/state";
import * as PrepEngine from "@/views/import/engine";
import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { adjustMultilineTextSpacing } from "@/lib/svg-text-spacing";
import type { ProjectContext } from "./types";
import { getStitchedDimensions } from "./rendering";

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
  const getEnabledLayers = () => PrepEngine.cachedPrepData?.layers ? PrepEngine.cachedPrepData.layers.filter((l: any) => l.visible !== false).map((l: any) => l.id) : null;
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
      if (dom.magnifier.firstChild) (dom.magnifier.firstChild as HTMLElement).innerHTML = stitchedSvg;
      
      adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);
      if (dom.magnifier.firstChild) adjustMultilineTextSpacing(dom.magnifier.firstChild as HTMLElement, PrepEngine.cachedPrepData?.lineStyles || []);

      updateTransform(); 
    }
    else if (data.type === "METADATA") { 
      refreshView(); 
      const isMultiPage = data.pageCount > 1;
      const range = isMultiPage ? "1" : "1-";
      PrepEngine.postToWorker({ type: "RENDER", pageRange: range, renderIndividual: true, pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime, enabledLayers: getEnabledLayers(), disabledStyleIds: getDisabledStyles(), styleOverrides: getStyleOverrides() }); 
      
      if (vs.pendingProjection) {
        vs.pendingProjection = false;
        toolbarCallbacks.startProjecting();
      }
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
        if (dom.magnifier.firstChild) (dom.magnifier.firstChild as HTMLElement).innerHTML = stitchedSvg;
        adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);
        if (dom.magnifier.firstChild) adjustMultilineTextSpacing(dom.magnifier.firstChild as HTMLElement, PrepEngine.cachedPrepData?.lineStyles || []);
        updateTransform();
      }
    }
    return;
  }
  vs.renderingFile = state.currentFileName;

  try {
    if (state.fileData && state.currentFileName.toLowerCase().endsWith(".svg")) {
      const text = await state.fileData.text();
      PrepEngine.resetSession(state.currentFileName);
      PrepEngine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: null, layers: null, pageCount: 1, lineStyles: null, dimensions: { width: 1000, height: 800 }, svgs: [text], viewTransform: null });
      const parser = new DOMParser(), doc = parser.parseFromString(text, "image/svg+xml"), svgEl = doc.querySelector("svg");
      if (svgEl && PrepEngine.cachedPrepData) {
        const vb = svgEl.viewBox.baseVal;
        let w = vb.width || 1000;
        let h = vb.height || 800;
        w = parseSvgLengthToPixels(svgEl.getAttribute("width"), w * (72 / 96));
        h = parseSvgLengthToPixels(svgEl.getAttribute("height"), h * (72 / 96));
        PrepEngine.cachedPrepData.dimensions = { width: w, height: h };
      }
      const finalText = text.replace(/<svg\s/, '<svg class="pattern-page" ');
      PrepEngine.updateCurrentSVGs([finalText]); dom.patternLayer.innerHTML = finalText; (dom.magnifier.firstChild as HTMLElement).innerHTML = finalText;
      updateCachedPages();
      adjustMultilineTextSpacing(dom.patternLayer, PrepEngine.cachedPrepData?.lineStyles || []);
      if (dom.magnifier.firstChild) adjustMultilineTextSpacing(dom.magnifier.firstChild as HTMLElement, PrepEngine.cachedPrepData?.lineStyles || []);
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
      (dom.magnifier.firstChild as HTMLElement).innerHTML = svg;
      updateCachedPages();
      vs.renderingFile = ""; updateTransform(); refreshView();
    } else if (state.fileData && (!PrepEngine.currentPdfBuffer || PrepEngine.cachedPrepData?.fileName !== state.currentFileName)) {
      const buf = await state.fileData.arrayBuffer(); 
      PrepEngine.resetSession(state.currentFileName);
      PrepEngine.setPdfBuffer(buf); 
      PrepEngine.setCachedPrepData({ fileName: state.currentFileName, pdfBuffer: buf, layers: null, pageCount: 0, lineStyles: null, dimensions: null, svgs: null, viewTransform: null });
      PrepEngine.postToWorker({ type: "GET_METADATA", pdfBuffer: buf, mimeType: mime });
    } else if (PrepEngine.currentPdfBuffer && PrepEngine.cachedPrepData?.fileName === state.currentFileName) {
      if (!PrepEngine.cachedPrepData?.pageCount) PrepEngine.postToWorker({ type: "GET_METADATA", pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime });
      else {
        const isMultiPage = PrepEngine.cachedPrepData.pageCount > 1;
        const range = isMultiPage ? "1" : "1-";
        PrepEngine.postToWorker({ type: "RENDER", pageRange: range, renderIndividual: true, pdfBuffer: PrepEngine.currentPdfBuffer, mimeType: mime, enabledLayers: getEnabledLayers(), disabledStyleIds: getDisabledStyles(), styleOverrides: getStyleOverrides() });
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
