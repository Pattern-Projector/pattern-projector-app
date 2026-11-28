import {
  filterSvgByStyles,
  filterSvgByElements,
  applyStyleOverridesToSvg,
  extractElementStyles,
  processSvgContent
} from "./svg-processor";
import { parseSvgLengthToPixels } from "../lib/unit-utils";
import { readSvgRoot } from "../lib/svg-scale";

export interface WorkerContext {
  postMessage: (msg: any, transfer?: Transferable[]) => void;
}

export function handleSvgMessage(ctx: WorkerContext, eventData: any) {
  const { type, pdfBuffer, buffer, svgString, sessionId } = eventData;
  const rawBuffer = pdfBuffer || buffer;
  let text = svgString || new TextDecoder().decode(rawBuffer);
  let width = 600, height = 800; // Default dimensions

  // Extract dimensions from SVG string
  // Only the outer <svg> tag's own size: a stroke-width further in isn't the page's width.
  const root = readSvgRoot(text);
  const svgWidth = root?.width;
  const svgHeight = root?.height;
  const viewBox = root?.viewBox;

  if (svgWidth && svgHeight && !svgWidth.includes("%") && !svgHeight.includes("%")) {
    width = parseSvgLengthToPixels(svgWidth, width);
    height = parseSvgLengthToPixels(svgHeight, height);
  } else if (viewBox) {
    width = viewBox[2];
    height = viewBox[3];
  }

  const pageRotation = eventData.pageRotation || 0;
  const isRotated = pageRotation === 90 || pageRotation === 270;
  const rotatedWidth = isRotated ? height : width;
  const rotatedHeight = isRotated ? width : height;

  if (pageRotation !== 0) {
    let transform = "";
    if (pageRotation === 90) {
      transform = `rotate(90) translate(0, -${height})`;
    } else if (pageRotation === 180) {
      transform = `rotate(180) translate(-${width}, -${height})`;
    } else if (pageRotation === 270) {
      transform = `rotate(270) translate(-${width}, 0)`;
    }
    text = text.replace(/(<svg[^>]*>)([\s\S]*)(<\/svg>)/i, (_: string, start: string, content: string, end: string) => {
      let newStart = start;
      if (svgWidth) newStart = newStart.replace(/(\swidth\s*=\s*)"[^"]*"/i, `$1"${+(rotatedWidth / 96).toFixed(6)}in"`);
      if (svgHeight) newStart = newStart.replace(/(\sheight\s*=\s*)"[^"]*"/i, `$1"${+(rotatedHeight / 96).toFixed(6)}in"`);
      if (viewBox) newStart = newStart.replace(/viewBox\s*=\s*"[^"]*"/i, `viewBox="0 0 ${rotatedWidth} ${rotatedHeight}"`);
      return `${newStart}<g transform="${transform}">${content}</g>${end}`;
    });
    width = rotatedWidth;
    height = rotatedHeight;
  }

  // Determine page index for ID namespacing
  const pageIdxStr = eventData.pageRange?.split("-")[0];
  const pageIdx = pageIdxStr ? (parseInt(pageIdxStr) - 1) : 0;
  
  // Process SVG to inline styles and inject style group IDs for toggling/highlighting
  const processedSvg = processSvgContent(text, Math.max(0, pageIdx));

  switch (type) {
    case "GET_SVG_METADATA":
    case "GET_METADATA": {
      let metaSvg = processedSvg;
      if (eventData.disabledStyleIds?.length) {
        metaSvg = filterSvgByStyles(metaSvg, eventData.disabledStyleIds);
      }
      if (eventData.deletedElementIds?.length) {
        metaSvg = filterSvgByElements(metaSvg, eventData.deletedElementIds);
      }
      metaSvg = applyStyleOverridesToSvg(metaSvg, eventData.styleOverrides);
      ctx.postMessage({
        type: "METADATA",
        pageCount: 1,
        dimensions: { width, height },
        pageSizes: [{ width, height }],
        svgs: [metaSvg],
        sessionId,
      });
      // Also send a RESULT for immediate display in Prep view
      ctx.postMessage({
        type: "RESULT",
        svgs: [metaSvg],
        renderIndividual: true,
        mimeType: "image/svg+xml",
        sessionId,
        dimensions: { width, height },
      });
      break;
    }

    case "GET_LAYERS":
      // SVGs don't have standardized layers like PDFs, so we provide a default layer
      ctx.postMessage({ type: "LAYERS", layers: [{ id: 0, name: "Default Layer", visible: true }], sessionId });
      break;

    case "GET_STYLES": {
      const styles = extractElementStyles(processedSvg);
      ctx.postMessage({ type: "STYLES", styles, sessionId });
      break;
    }

    case "GET_THUMBNAIL":
      ctx.postMessage({ type: "THUMBNAIL", svg: processedSvg });
      break;

    case "RENDER": {
      let renderSvg = processedSvg;
      if (eventData.disabledStyleIds?.length) {
        renderSvg = filterSvgByStyles(renderSvg, eventData.disabledStyleIds);
      }
      if (eventData.deletedElementIds?.length) {
        renderSvg = filterSvgByElements(renderSvg, eventData.deletedElementIds);
      }
      renderSvg = applyStyleOverridesToSvg(renderSvg, eventData.styleOverrides);
      ctx.postMessage({
        type: "RESULT",
        svgs: [renderSvg],
        renderIndividual: true,
        mimeType: "image/svg+xml",
        dimensions: { width, height },
      });
      break;
    }

    case "EXPORT": {
      const { format: exportFormat, disabledStyleIds: dsIds, deletedElementIds: deIds } = eventData;
      let exportSvg = processedSvg;
      if (dsIds?.length) {
        exportSvg = filterSvgByStyles(exportSvg, dsIds);
      }
      if (deIds?.length) {
        exportSvg = filterSvgByElements(exportSvg, deIds);
      }
      exportSvg = applyStyleOverridesToSvg(exportSvg, eventData.styleOverrides);

      if (exportFormat === "pdf") {
        ctx.postMessage({ 
          type: "EXPORT_RESULT", 
          svg: exportSvg, 
          format: "pdf", 
          isSvgIntermediate: true, 
          fileName: eventData.fileName,
          dimensions: { width, height } 
        });
      } else {
        const data = new TextEncoder().encode(exportSvg);
        ctx.postMessage({ type: "EXPORT_RESULT", data, format: "svg", fileName: eventData.fileName }, [data.buffer]);
      }
      break;
    }
  }
}
