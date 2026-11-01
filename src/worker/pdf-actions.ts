import { getLayers, renderWithLayers, applyLayerVisibility } from "@/lib/pdf-utils";
import { getPageNumbers } from "@/lib/pagination";
import { stitchSVGs } from "@/lib/svg-stitching";
import {
  processSvgContent,
  extractElementStyles,
  inlineStyles,
  filterSvgByStyles,
  filterSvgByElements,
  applyStyleOverridesToSvg
} from "./svg-processor";
import type { WorkerContext } from "./svg-actions";

export function handlePdfMessage(ctx: WorkerContext, mupdf: any, srcFormat: string, eventData: any) {
  const { type, pdfBuffer: buffer } = eventData;

  switch (type) {
    case "GET_THUMBNAIL": {
      const doc = mupdf.Document.openDocument(buffer, srcFormat);
      try {
        const page = doc.loadPage(0);
        try {
          const bounds = page.getBounds();
          const pageWidth = bounds[2] - bounds[0];
          const pageHeight = bounds[3] - bounds[1];
          const buf = new mupdf.Buffer();
          try {
            const writer = new mupdf.DocumentWriter(buf, "svg", "");
            try {
              const device = writer.beginPage([0, 0, pageWidth, pageHeight]);
              try {
                page.run(device, [1, 0, 0, 1, -bounds[0], -bounds[1]]);
              } finally {
                writer.endPage();
                if (device) (device as any).destroy();
              }
              writer.close();
            } finally {
              (writer as any).destroy();
            }
              let svg = buf.asString();
              svg = processSvgContent(svg, 0); // Process for PDF-generated SVG
              ctx.postMessage({ type: "THUMBNAIL", svg });
          } finally {
            buf.destroy();
          }
        } finally {
          page.destroy();
        }
      } finally {
        doc.destroy();
      }
      break;
    }

    case "GET_METADATA": {
      const doc = mupdf.Document.openDocument(buffer, srcFormat);
      try {
        const pageCount = doc.countPages();
        const dimensions = { width: 0, height: 0 };

        if (pageCount > 0) {
          for (let i = 0; i < Math.min(pageCount, 100); i++) {
            const page = doc.loadPage(i);
            try {
              const b = page.getBounds();
              dimensions.width = Math.max(dimensions.width, Math.abs(b[2] - b[0]));
              dimensions.height = Math.max(dimensions.height, Math.abs(b[3] - b[1]));
            } finally {
              page.destroy();
            }
          }
        }

      if (dimensions.width === 0) { dimensions.width = 595; dimensions.height = 842; }
        
        dimensions.width *= (96 / 72);
        dimensions.height *= (96 / 72);
        
        ctx.postMessage({ type: "METADATA", pageCount, dimensions, sessionId: eventData.sessionId });
      } finally {
        doc.destroy();
      }
      break;
    }

    case "GET_LAYERS": {
      const doc = mupdf.Document.openDocument(buffer, srcFormat);
      try {
        const layers = getLayers(doc);
        ctx.postMessage({ type: "LAYERS", layers, sessionId: eventData.sessionId });
      } finally {
        doc.destroy();
      }
      break;
    }

    case "GET_DIMENSIONS": {
      const { pageIndex } = eventData;
      const doc = mupdf.Document.openDocument(buffer, srcFormat);
      try {
        const page = doc.loadPage(pageIndex);
        try {
          const b = page.getBounds();
          ctx.postMessage({
            type: "DIMENSIONS",
            width: Math.abs(b[2] - b[0]) * (96 / 72),
            height: Math.abs(b[3] - b[1]) * (96 / 72),
          });
        } finally {
          page.destroy();
        }
      } finally {
        doc.destroy();
      }
      break;
    }

    case "GET_STYLES":
      {
        const { pageIndices } = eventData;
        const stylesMap = new Map<string, any>();
        for (const idx of pageIndices) {
          if (idx === -1) continue;
          const doc = mupdf.Document.openDocument(buffer, srcFormat);
          try {
            const page = doc.loadPage(idx);
            try {
              const bounds = page.getBounds();
              const w = Math.abs(bounds[2] - bounds[0]);
              const h = Math.abs(bounds[3] - bounds[1]);
              const buf = new mupdf.Buffer();
              let writer: any = null;
              try {
                writer = new mupdf.DocumentWriter(buf, "svg", "text=text");
                const device = writer.beginPage([0, 0, w, h]);
                try {
                  page.run(device, [1, 0, 0, 1, -bounds[0], -bounds[1]]);
                } finally {
                  writer.endPage();
                  if (device) (device as any).destroy();
                }
                writer.close();
                let svg = buf.asString();
                svg = processSvgContent(svg, idx); // Process for PDF-generated SVG
                extractElementStyles(svg).forEach((s) => {
                  if (stylesMap.has(s.id)) {
                    const existing = stylesMap.get(s.id);
                    const mergedVariants = new Set([...existing.variants, ...s.variants]);
                    existing.variants = Array.from(mergedVariants).sort();
                  } else {
                    stylesMap.set(s.id, s);
                  }
                });
              } finally {
                buf.destroy();
              }
            } catch (e) {
              console.error(`[Worker:GET_STYLES] Error processing page ${idx}:`, e);
            } finally {
              page.destroy();
            }
          } finally {
            doc.destroy();
          }
        }
        ctx.postMessage({ type: "STYLES", styles: Array.from(stylesMap.values()), sessionId: eventData.sessionId });
      }
      break;

    case "EXPORT":
      {
        const {
          cols, // This is currentLineCount from UI
          marginPtX,
          marginPtY,
          pageRange,
          format: exportFormat,
          lineDirection,
          verticalAlignment,
          stitch,
          fileName,
          disabledStyleIds,
          deletedElementIds,
          gridDimensions, // Pass pre-calculated dimensions if available
          pageRotation
        } = eventData;
        const encoder = new TextEncoder();
        const enabledLayers = eventData.enabledLayers;
        const metadataDoc = mupdf.Document.openDocument(buffer, srcFormat);
        const hasStyleOverrides = eventData.styleOverrides && Object.keys(eventData.styleOverrides).length > 0;
        const hasDeletedElements = deletedElementIds && deletedElementIds.length > 0;
        const isFilteredPdf = exportFormat === "pdf" && (disabledStyleIds?.length > 0 || hasStyleOverrides || hasDeletedElements);

        try {
          const pageCount = metadataDoc.countPages();
          const pagesToRender = (getPageNumbers(pageRange || "", pageCount, cols) || []).filter((p) => p !== undefined);
          
          if (pagesToRender.length === 0) throw new Error("No pages found in specified range");

          let rawWidth = gridDimensions ? gridDimensions.width * (72 / 96) : 0;
          let rawHeight = gridDimensions ? gridDimensions.height * (72 / 96) : 0;
          const isRotated = pageRotation === 90 || pageRotation === 270;
          if (rawWidth === 0 || rawHeight === 0) {
            const firstPage = metadataDoc.loadPage(pagesToRender[0] === -1 ? 0 : pagesToRender[0]);
            const b = firstPage.getBounds();
            rawWidth = Math.abs(b[2] - b[0]);
            rawHeight = Math.abs(b[3] - b[1]);
            firstPage.destroy();
          }
          const pageWidth = isRotated ? rawHeight : rawWidth;
          const pageHeight = isRotated ? rawWidth : rawHeight;

            const numCols = lineDirection === "row" ? Math.ceil(pagesToRender.length / cols) : cols;
            const numRows = lineDirection === "row" ? cols : Math.ceil(pagesToRender.length / cols);
            const totalWidth = numCols * pageWidth - (numCols - 1) * marginPtX;
            const totalHeight = numRows * pageHeight - (numRows - 1) * marginPtY;

            if (exportFormat === "pdf" && !isFilteredPdf) {
              const buf = new mupdf.Buffer();
              let writer: any;
              try {
                writer = new mupdf.DocumentWriter(buf, "pdf", "");
                if (stitch) {
                  const device = writer.beginPage([0, 0, totalWidth, totalHeight]);
                  try {
                    for (let idx = 0; idx < pagesToRender.length; idx++) {
                      const pageIdx = pagesToRender[idx];
                      if (pageIdx === -1) continue;

                      const col = lineDirection === "row" ? Math.floor(idx / numRows) : idx % numCols;
                      const row = lineDirection === "row" ? idx % numRows : Math.floor(idx / numCols);
                      let xOffset = col * (pageWidth - marginPtX);
                      let finalRow = row;
                      if (verticalAlignment === "bottom") {
                        let count = 0;
                        for (let r = 0; r < numRows; r++) {
                          const checkIdx = lineDirection === "row" ? col * numRows + r : r * numCols + col;
                          if (checkIdx < pagesToRender.length && pagesToRender[checkIdx] !== -1) {
                            count++;
                          }
                        }
                        const shift = numRows - count;
                        finalRow = row + shift;
                      }
                      let yOffset = finalRow * (pageHeight - marginPtY);

                      if (lineDirection === "column") {
                         xOffset += eventData.lineOffsets?.[row] || 0;
                      } else {
                         yOffset += eventData.lineOffsets?.[col] || 0;
                      }

                      const doc = mupdf.Document.openDocument(buffer, srcFormat);
                      const hasDisabledStyles = (disabledStyleIds && disabledStyleIds.length > 0) || hasDeletedElements;
                      let sourcePage: any = null;
                      let tempDoc: any = null;
                      let matrix: number[] = [1, 0, 0, 1, 0, 0];

                      if (hasDisabledStyles) {
                        try {
                          let svg = renderWithLayers(doc, enabledLayers, pageIdx, mupdf, pageRotation);
                          svg = processSvgContent(svg, idx);
                          if (disabledStyleIds?.length) {
                            svg = filterSvgByStyles(svg, disabledStyleIds);
                          }
                          if (deletedElementIds?.length) {
                            svg = filterSvgByElements(svg, deletedElementIds);
                          }
                          tempDoc = mupdf.Document.openDocument(encoder.encode(svg), "svg");
                          sourcePage = tempDoc.loadPage(0);
                          const b = sourcePage.getBounds();
                          // Map SVG (top-left) to PDF (bottom-left)
                          matrix = [1, 0, 0, -1, xOffset - b[0], totalHeight - yOffset + b[1]];
                        } catch (svgErr) {
                          console.warn(`[Worker] SVG round-trip failed for page ${pageIdx + 1}, falling back to original:`, svgErr);
                          sourcePage = doc.loadPage(pageIdx);
                          const b = sourcePage.getBounds();
                          const pdfY = totalHeight - yOffset - pageHeight;
                          matrix = [1, 0, 0, 1, xOffset - b[0], pdfY - b[1]];
                        }
                      } else {
                        // Hidden layers stay hidden in the PDF too.
                        applyLayerVisibility(doc, enabledLayers);
                        sourcePage = doc.loadPage(pageIdx);
                        const b = sourcePage.getBounds();
                        const pdfY = totalHeight - yOffset - pageHeight;
                        matrix = [1, 0, 0, 1, xOffset - b[0], pdfY - b[1]];
                      }

                      try {
                        sourcePage.run(device, matrix);
                      } finally {
                        sourcePage.destroy();
                        if (tempDoc) tempDoc.destroy();
                        doc.destroy();
                      }
                    }
                  } finally {
                    writer.endPage();
                    if (device) (device as any).destroy();
                  }
                } else {
                  // Not stitching - export each page individually
                  for (let idx = 0; idx < pagesToRender.length; idx++) {
                    const pageIdx = pagesToRender[idx];
                    if (pageIdx === -1) continue;
                    
                    const doc = mupdf.Document.openDocument(buffer, srcFormat);
                    try {
                      // Hidden layers stay hidden in the PDF too.
                      applyLayerVisibility(doc, enabledLayers);
                      const sourcePage = doc.loadPage(pageIdx);
                      const b = sourcePage.getBounds();
                      const pw = Math.abs(b[2] - b[0]);
                      const ph = Math.abs(b[3] - b[1]);
                      
                      const device = writer.beginPage([0, 0, pw, ph]);
                      try {
                        sourcePage.run(device, [1, 0, 0, 1, -b[0], -b[1]]);
                      } finally {
                        writer.endPage();
                        if (device) (device as any).destroy();
                      }
                      sourcePage.destroy();
                    } finally {
                      doc.destroy();
                    }
                  }
                }
                writer.close();
              } finally {
                (writer as any).destroy();
              }
              const data = buf.asUint8Array().slice();
              buf.destroy();
              ctx.postMessage({ type: "EXPORT_RESULT", data, format: "pdf", fileName }, [data.buffer]);
              return;
            }

            // Export to SVG
            const svgs: string[] = [];
            
            for (let idx = 0; idx < pagesToRender.length; idx++) {
              const pageIdx = pagesToRender[idx];
              if (pageIdx === -1) {
                // Blank spacer pages only matter for a stitched layout; a page-by-page PDF skips them.
                if (!stitch) continue;
                // Add an empty SVG for gaps in the grid
                svgs.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${pageWidth}" height="${pageHeight}" viewBox="0 0 ${pageWidth} ${pageHeight}"></svg>`);
                continue;
              }
              const doc = mupdf.Document.openDocument(buffer, srcFormat);
              try {
                let svg = renderWithLayers(doc, enabledLayers, pageIdx, mupdf, pageRotation);
                svg = processSvgContent(svg, idx); // Standardize and namespace IDs
                if (disabledStyleIds?.length) {
                  svg = filterSvgByStyles(svg, disabledStyleIds);
                }
                if (deletedElementIds?.length) {
                  svg = filterSvgByElements(svg, deletedElementIds);
                }
                svg = applyStyleOverridesToSvg(svg, eventData.styleOverrides);
                svgs.push(svg);
              } catch (e) {
                console.error(`[Worker] Error rendering page ${pageIdx} for export:`, e);
                svgs.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${pageWidth}" height="${pageHeight}" viewBox="0 0 ${pageWidth} ${pageHeight}"></svg>`);
              } finally {
                doc.destroy();
              }
            }

            let finalSvg = "";
            let exportWidth = totalWidth;
            let exportHeight = totalHeight;

            if (stitch) {
              const stitched = stitchSVGs(
                svgs,
                numCols,
                pageWidth,
                pageHeight,
                marginPtX,
                marginPtY,
                lineDirection,
                verticalAlignment,
                false,
                eventData.lineOffsets || {}
              );
              finalSvg = stitched;
            } else {
              finalSvg = svgs[0] || `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0"></svg>`;
              exportWidth = pageWidth;
              exportHeight = pageHeight;
            }

            if (exportFormat === "pdf" && isFilteredPdf) {
               ctx.postMessage({ 
                 type: "EXPORT_RESULT", 
                 svg: finalSvg, 
                 svgs: stitch ? undefined : svgs,
                 format: "pdf", 
                 isSvgIntermediate: true, 
                 fileName, 
                 dimensions: { width: exportWidth * (96 / 72), height: exportHeight * (96 / 72) } 
               });
               return;
            }

            const data = encoder.encode(finalSvg);
            ctx.postMessage({ type: "EXPORT_RESULT", data, format: "svg", fileName }, [data.buffer]);
        } finally {
          metadataDoc.destroy();
        }
      }
      break;

    case "RENDER":
      {
        const {
          enabledLayers,
          disabledStyleIds,
          deletedElementIds,
          cols,
          marginPtX,
          marginPtY,
          lineDirection,
          verticalAlignment,
          renderIndividual,
          pageRange,
          gridDimensions,
          pageCount: providedPageCount,
          styleOverrides,
          pageRotation
        } = eventData;

        const metadataDoc = mupdf.Document.openDocument(buffer, srcFormat);
        
        let pagesToRender: number[] = [];
        let rawWidth = gridDimensions ? gridDimensions.width * (72 / 96) : 0;
        let rawHeight = gridDimensions ? gridDimensions.height * (72 / 96) : 0;
        const isRotated = pageRotation === 90 || pageRotation === 270;

        try {
          const pageCount = providedPageCount || metadataDoc.countPages();
          pagesToRender = getPageNumbers(pageRange || "", pageCount, cols);

          if (rawWidth === 0 || rawHeight === 0) {
            let calculatedWidth = 0;
            let calculatedHeight = 0;
            for (const i of pagesToRender) {
              if (i === -1) continue;
              const p = metadataDoc.loadPage(i);
              try {
                const b = p.getBounds();
                calculatedWidth = Math.max(calculatedWidth, Math.abs(b[2] - b[0]));
                calculatedHeight = Math.max(calculatedHeight, Math.abs(b[3] - b[1]));
              } finally {
                p.destroy();
              }
            }
            rawWidth = Math.max(1, calculatedWidth);
            rawHeight = Math.max(1, calculatedHeight);
          }
          const pageWidth = isRotated ? rawHeight : rawWidth;
          const pageHeight = isRotated ? rawWidth : rawHeight;

          const svgs: string[] = [];
          for (let idx = 0; idx < pagesToRender.length; idx++) {
            const pageIdx = pagesToRender[idx];
            if (pageIdx === -1) {
              svgs.push(`<svg width="${pageWidth}" height="${pageHeight}" xmlns="http://www.w3.org/2000/svg"></svg>`);
              continue;
            }

            try {
              let svg = renderWithLayers(metadataDoc, enabledLayers, pageIdx, mupdf, pageRotation);
              svg = processSvgContent(svg, idx); // Process and namespace IDs
              
              if (disabledStyleIds?.length) {
                svg = filterSvgByStyles(svg, disabledStyleIds);
              }
              if (deletedElementIds?.length) {
                svg = filterSvgByElements(svg, deletedElementIds);
              }
              svg = applyStyleOverridesToSvg(svg, styleOverrides);

              svgs.push(svg);
            } catch (err) {
              console.error(`[Worker] Error rendering page ${pageIdx}:`, err);
            }
          }

          if (renderIndividual) {
            ctx.postMessage({ type: "RESULT", svgs, renderIndividual: true, mimeType: "image/svg+xml", sessionId: eventData.sessionId });
          } else {
            const numCols = lineDirection === "row" ? Math.ceil(pagesToRender.length / cols) : cols;
            const numRows = lineDirection === "row" ? cols : Math.ceil(pagesToRender.length / cols);
            const stitched = stitchSVGs(
              svgs,
              numCols,
              pageWidth,
              pageHeight,
              marginPtX,
              marginPtY,
              lineDirection,
              verticalAlignment,
              false,
              eventData.lineOffsets || {}
            );
            ctx.postMessage({
              type: "RESULT",
              svgs: [stitched], // The project view expects an array of svgs, even if it's 1 stitched
              renderIndividual: false,
              mimeType: "image/svg+xml"
            });
          }
        } finally {
          metadataDoc.destroy();
        }
      }
      break;
  }
}
