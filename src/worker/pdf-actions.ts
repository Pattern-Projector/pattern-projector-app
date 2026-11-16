import { getPageNumbers } from "@/lib/pagination";
import { stitchSVGs } from "@/lib/svg-stitching";
import {
  processSvgContent,
  extractElementStyles,
  filterSvgByStyles,
  filterSvgByElements,
  applyStyleOverridesToSvg
} from "./svg-processor";
import type { WorkerContext } from "./svg-actions";
import { withDocument, type EngineDocument } from "./pdf-engine";
import { detectStitching, type PageOutline } from "@/lib/auto-stitch";

const PT_TO_PX = 96 / 72;

/** Largest page size among `pageIndices` (skipping -1 spacers), in points. */
async function maxPageSize(doc: EngineDocument, pageIndices: number[]) {
  let width = 0, height = 0;
  for (const i of pageIndices) {
    if (i === -1) continue;
    const s = await doc.pageSize(i);
    width = Math.max(width, s.width);
    height = Math.max(height, s.height);
  }
  return { width, height };
}

/** Handles PDF and raster-image messages; PDF parsing and page SVGs come from the PDF engine. */
export async function handlePdfMessage(ctx: WorkerContext, srcFormat: string, eventData: any) {
  const { type, pdfBuffer: buffer } = eventData;

  switch (type) {
    case "GET_THUMBNAIL": {
      const svg = await withDocument(buffer, srcFormat, (doc) => doc.renderSvg(0, { enabledLayers: null }));
      ctx.postMessage({ type: "THUMBNAIL", svg: processSvgContent(svg, 0) });
      break;
    }

    case "GET_METADATA": {
      const { pageCount, dimensions, pageSizes } = await withDocument(buffer, srcFormat, async (doc) => {
        const pageSizes: { width: number; height: number }[] = [];
        for (let i = 0; i < doc.pageCount; i++) {
          const s = await doc.pageSize(i);
          pageSizes.push({
            width: (s.width || 595) * PT_TO_PX,
            height: (s.height || 842) * PT_TO_PX,
          });
        }
        let width = 0, height = 0;
        for (const s of pageSizes) {
          width = Math.max(width, s.width);
          height = Math.max(height, s.height);
        }
        if (width === 0 || height === 0) {
          width = 595 * PT_TO_PX;
          height = 842 * PT_TO_PX;
        }
        return { pageCount: doc.pageCount, dimensions: { width, height }, pageSizes };
      });
      ctx.postMessage({ type: "METADATA", pageCount, dimensions, pageSizes, sessionId: eventData.sessionId });
      break;
    }

    case "GET_LAYERS": {
      const layers = await withDocument(buffer, srcFormat, (doc) => doc.layers());
      ctx.postMessage({ type: "LAYERS", layers, sessionId: eventData.sessionId });
      break;
    }

    case "GET_DIMENSIONS": {
      const s = await withDocument(buffer, srcFormat, (doc) => doc.pageSize(eventData.pageIndex));
      ctx.postMessage({ type: "DIMENSIONS", width: s.width * PT_TO_PX, height: s.height * PT_TO_PX });
      break;
    }

    case "GET_STYLES": {
      const { pageIndices } = eventData;
      const stylesMap = new Map<string, any>();
      await withDocument(buffer, srcFormat, async (doc) => {
        for (const idx of pageIndices) {
          if (idx === -1) continue;
          try {
            const svg = processSvgContent(await doc.renderSvg(idx, { enabledLayers: null }), idx);
            extractElementStyles(svg).forEach((s) => {
              if (stylesMap.has(s.id)) {
                const existing = stylesMap.get(s.id);
                existing.variants = Array.from(new Set([...existing.variants, ...s.variants])).sort();
              } else {
                stylesMap.set(s.id, s);
              }
            });
          } catch (e) {
            console.error(`[Worker:GET_STYLES] Error processing page ${idx}:`, e);
          }
        }
      });
      ctx.postMessage({ type: "STYLES", styles: Array.from(stylesMap.values()), sessionId: eventData.sessionId });
      break;
    }

    case "DETECT_STITCH": {
      const guess = await withDocument(buffer, srcFormat, async (doc) => {
        const outlines: PageOutline[] = [];
        for (let i = 0; i < doc.pageCount; i++) outlines.push(await doc.outline(i));
        return detectStitching(outlines);
      });
      ctx.postMessage({ type: "STITCH_GUESS", guess, sessionId: eventData.sessionId });
      break;
    }

    case "EXPORT":
      await withDocument(buffer, srcFormat, (doc) => exportPages(ctx, doc, eventData));
      break;

    case "RENDER":
      await withDocument(buffer, srcFormat, (doc) => renderPages(ctx, doc, eventData));
      break;
  }
}

/** Grid size of the stitched layout, as the import view lays pages out. */
function gridSize(count: number, cols: number, lineDirection: string) {
  return {
    numCols: lineDirection === "row" ? Math.ceil(count / cols) : cols,
    numRows: lineDirection === "row" ? cols : Math.ceil(count / cols),
  };
}

/** Page size for the layout: the largest page among the given pages, or grid dimensions, rotated. */
async function layoutPageSize(doc: EngineDocument, pages: number[], gridDimensions: any, pageRotation: number) {
  let rawWidth = 0;
  let rawHeight = 0;
  const validPages = (pages || []).filter((p) => p !== undefined && p !== -1);
  if (validPages.length > 0) {
    const s = await maxPageSize(doc, validPages);
    rawWidth = s.width;
    rawHeight = s.height;
  }
  if (rawWidth === 0 || rawHeight === 0) {
    rawWidth = gridDimensions ? gridDimensions.width / PT_TO_PX : 0;
    rawHeight = gridDimensions ? gridDimensions.height / PT_TO_PX : 0;
  }
  if (rawWidth === 0 || rawHeight === 0) {
    rawWidth = 595;
    rawHeight = 842;
  }
  const isRotated = pageRotation === 90 || pageRotation === 270;
  return {
    rawWidth,
    rawHeight,
    pageWidth: isRotated ? rawHeight : rawWidth,
    pageHeight: isRotated ? rawWidth : rawHeight,
  };
}

/**
 * Exports SVG, or PDF by way of SVG: the SVGs go back to the main thread (isSvgIntermediate),
 * which removes hidden elements and converts them with jsPDF + svg2pdf.js.
 */
async function exportPages(ctx: WorkerContext, doc: EngineDocument, eventData: any) {
  const {
    cols, marginPtX, marginPtY, pageRange, format: exportFormat, lineDirection, verticalAlignment,
    stitch, fileName, disabledStyleIds, deletedElementIds, gridDimensions, pageRotation, enabledLayers,
  } = eventData;

  const pagesToRender = (getPageNumbers(pageRange || "", doc.pageCount, cols) || []).filter((p) => p !== undefined);
  if (pagesToRender.length === 0) throw new Error("No pages found in specified range");

  const { pageWidth, pageHeight } = await layoutPageSize(doc, pagesToRender, gridDimensions, pageRotation);
  const { numCols, numRows } = gridSize(pagesToRender.length, cols, lineDirection);
  const totalWidth = numCols * pageWidth - (numCols - 1) * marginPtX;
  const totalHeight = numRows * pageHeight - (numRows - 1) * marginPtY;
  const blank = `<svg xmlns="http://www.w3.org/2000/svg" width="${pageWidth}" height="${pageHeight}" viewBox="0 0 ${pageWidth} ${pageHeight}"></svg>`;

  const svgs: string[] = [];
  for (let idx = 0; idx < pagesToRender.length; idx++) {
    const pageIdx = pagesToRender[idx];
    if (pageIdx === -1) {
      // Blank spacer pages only matter for a stitched layout; a page-by-page export skips them.
      if (stitch) svgs.push(blank);
      continue;
    }
    try {
      let svg = await doc.renderSvg(pageIdx, { enabledLayers, rotation: pageRotation });
      svg = processSvgContent(svg, idx); // Standardize and namespace IDs
      if (disabledStyleIds?.length) svg = filterSvgByStyles(svg, disabledStyleIds);
      if (deletedElementIds?.length) svg = filterSvgByElements(svg, deletedElementIds);
      svg = applyStyleOverridesToSvg(svg, eventData.styleOverrides);
      svgs.push(svg);
    } catch (e) {
      console.error(`[Worker] Error rendering page ${pageIdx} for export:`, e);
      svgs.push(blank);
    }
  }

  let finalSvg: string;
  let exportWidth = totalWidth;
  let exportHeight = totalHeight;
  if (stitch) {
    finalSvg = stitchSVGs(svgs, cols, pageWidth, pageHeight, marginPtX, marginPtY, lineDirection, verticalAlignment, false, eventData.lineOffsets || {});
  } else {
    finalSvg = svgs[0] || `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>`;
    exportWidth = pageWidth;
    exportHeight = pageHeight;
  }

  if (exportFormat === "pdf") {
    ctx.postMessage({
      type: "EXPORT_RESULT",
      svg: finalSvg,
      svgs: stitch ? undefined : svgs,
      format: "pdf",
      isSvgIntermediate: true,
      fileName,
      dimensions: { width: exportWidth * PT_TO_PX, height: exportHeight * PT_TO_PX },
    });
    return;
  }
  const data = new TextEncoder().encode(finalSvg);
  ctx.postMessage({ type: "EXPORT_RESULT", data, format: "svg", fileName }, [data.buffer]);
}

async function renderPages(ctx: WorkerContext, doc: EngineDocument, eventData: any) {
  const {
    enabledLayers, disabledStyleIds, deletedElementIds, cols, marginPtX, marginPtY, lineDirection,
    verticalAlignment, renderIndividual, pageRange, gridDimensions, pageCount: providedPageCount,
    styleOverrides, pageRotation,
  } = eventData;

  const pageCount = providedPageCount || doc.pageCount;
  const pagesToRender = getPageNumbers(pageRange || "", pageCount, cols);
  const { rawWidth, rawHeight, pageWidth, pageHeight } = await layoutPageSize(doc, pagesToRender, gridDimensions, pageRotation);

  const svgs: string[] = [];
  for (let idx = 0; idx < pagesToRender.length; idx++) {
    const pageIdx = pagesToRender[idx];
    if (pageIdx === -1) {
      svgs.push(`<svg width="${pageWidth}" height="${pageHeight}" xmlns="http://www.w3.org/2000/svg"></svg>`);
      continue;
    }
    try {
      let svg = await doc.renderSvg(pageIdx, { enabledLayers, rotation: pageRotation });
      svg = processSvgContent(svg, idx); // Process and namespace IDs
      if (disabledStyleIds?.length) svg = filterSvgByStyles(svg, disabledStyleIds);
      if (deletedElementIds?.length) svg = filterSvgByElements(svg, deletedElementIds);
      svg = applyStyleOverridesToSvg(svg, styleOverrides);
      svgs.push(svg);
    } catch (err) {
      console.error(`[Worker] Error rendering page ${pageIdx}:`, err);
    }
  }

  if (renderIndividual) {
    ctx.postMessage({
      type: "RESULT",
      svgs,
      renderIndividual: true,
      mimeType: "image/svg+xml",
      sessionId: eventData.sessionId,
      dimensions: { width: rawWidth * PT_TO_PX, height: rawHeight * PT_TO_PX },
    });
    return;
  }
  const stitched = stitchSVGs(svgs, cols, pageWidth, pageHeight, marginPtX, marginPtY, lineDirection, verticalAlignment, false, eventData.lineOffsets || {});
  // The project view expects an array of svgs, even if it's 1 stitched.
  ctx.postMessage({
    type: "RESULT",
    svgs: [stitched],
    renderIndividual: false,
    mimeType: "image/svg+xml",
    dimensions: { width: rawWidth * PT_TO_PX, height: rawHeight * PT_TO_PX },
  });
}
