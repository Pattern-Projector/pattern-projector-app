import { withoutCleanUpDraft } from "@/lib/clean-up-draft";

export type PdfPageSize = "a0" | "a4" | "letter" | "all";
export type PdfTilingStyle = "trim" | "trimless";
export type PdfOrientation = "portrait" | "landscape";

export interface PdfExportOptions {
  pageSize?: PdfPageSize;
  tilingStyle?: PdfTilingStyle;
  orientation?: PdfOrientation;
  margin?: number;
}

const PAGE_DIMENSIONS_PT: Record<Exclude<PdfPageSize, "all">, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },       // 210 x 297 mm
  letter: { width: 612, height: 792 },          // 8.5 x 11 in
  a0: { width: 2383.94, height: 3370.39 },      // 841 x 1189 mm
};

function drawTileGuides(
  doc: any,
  info: {
    pageW: number;
    pageH: number;
    margin: number;
    tileW: number;
    tileH: number;
    row: number;
    col: number;
    rows: number;
    cols: number;
    pageNum: number;
    totalPages: number;
    fileName: string;
    pageSize: PdfPageSize;
    tilingStyle: PdfTilingStyle;
  }
) {
  const { margin, tileW, tileH, row, col, rows, cols, pageNum, totalPages, fileName, pageSize, tilingStyle } = info;

  doc.setDrawColor(180, 180, 180);
  doc.setLineWidth(0.5);

  if (tilingStyle === "trimless") {
    doc.setLineDashPattern([4, 4], 0);
    doc.rect(margin, margin, tileW, tileH);
    doc.setLineDashPattern([], 0);
  } else {
    doc.setLineDashPattern([], 0);
    doc.rect(margin, margin, tileW, tileH);

    const markLen = 8;
    doc.line(margin - markLen, margin, margin + markLen, margin);
    doc.line(margin, margin - markLen, margin, margin + markLen);
    doc.line(margin + tileW - markLen, margin, margin + tileW + markLen, margin);
    doc.line(margin + tileW, margin - markLen, margin + tileW, margin + markLen);
    doc.line(margin - markLen, margin + tileH, margin + markLen, margin + tileH);
    doc.line(margin, margin + tileH - markLen, margin, margin + tileH + markLen);
    doc.line(margin + tileW - markLen, margin + tileH, margin + tileW + markLen, margin + tileH);
    doc.line(margin + tileW, margin + tileH - markLen, margin + tileW, margin + tileH + markLen);
  }

  doc.setFontSize(8);
  doc.setTextColor(120, 120, 120);
  const styleLabel = tilingStyle === "trimless" ? "Trimless" : "Trim";
  const headerText = `${fileName} | Page ${pageNum} of ${totalPages} [Row ${row + 1}, Col ${col + 1}] | ${pageSize.toUpperCase()} (${styleLabel})`;
  doc.text(headerText, margin, Math.max(10, margin - 6));

  const dSize = 7;
  const midY = margin + tileH / 2;
  const midX = margin + tileW / 2;
  doc.setDrawColor(140, 140, 140);
  doc.setFontSize(6);

  if (col < cols - 1) {
    doc.line(margin + tileW, midY - dSize, margin + tileW - dSize, midY);
    doc.line(margin + tileW - dSize, midY, margin + tileW, midY + dSize);
    doc.text(`R${row + 1}C${col + 1}`, margin + tileW - 20, midY + 2);
  }
  if (col > 0) {
    doc.line(margin, midY - dSize, margin + dSize, midY);
    doc.line(margin + dSize, midY, margin, midY + dSize);
    doc.text(`R${row + 1}C${col + 1}`, margin + 5, midY + 2);
  }
  if (row < rows - 1) {
    doc.line(midX - dSize, margin + tileH, midX, margin + tileH - dSize);
    doc.line(midX, margin + tileH - dSize, midX + dSize, margin + tileH);
  }
  if (row > 0) {
    doc.line(midX - dSize, margin, midX, margin + dSize);
    doc.line(midX, margin + dSize, midX + dSize, margin);
  }

  if (pageNum === 1 && totalPages > 1) {
    const sqX = margin + 12;
    const sqY = margin + 12;
    const in2 = 144;
    const cm5 = (50 / 25.4) * 72;

    doc.setDrawColor(60, 60, 60);
    doc.setLineWidth(0.8);
    doc.setLineDashPattern([], 0);
    doc.rect(sqX, sqY, in2, in2);

    doc.setLineWidth(0.4);
    doc.rect(sqX, sqY, cm5, cm5);

    // English on purpose: the PDF's built-in fonts can't draw every language's letters.
    doc.setFontSize(7);
    doc.setTextColor(60, 60, 60);
    doc.text("TEST SQUARE", sqX + 8, sqY + 22);
    doc.text("Outer: 2 in x 2 in", sqX + 8, sqY + 40);
    doc.text("Inner: 5 cm x 5 cm", sqX + 8, sqY + 58);
    doc.text("Print at 100% scale", sqX + 8, sqY + 76);
  }
}

/**
 * Converts SVG strings to a high-quality PDF using jsPDF and svg2pdf.js.
 * This ensures that CSS styles (like hidden lines) are correctly respected.
 */
/**
 * Removes hidden styles and paths from an SVG page before it becomes a PDF. The export marks them
 * hidden with CSS (display: none), which browsers honour but svg2pdf.js ignores, so without this
 * they were still printed.
 */
export function removeHiddenSvgElements(
  svg: string,
  hiddenStyleGroupIds: string[],
  hiddenElementIds: string[]
): string {
  if (!hiddenStyleGroupIds.length && !hiddenElementIds.length) return svg;
  const groups = new Set(hiddenStyleGroupIds.map((id) => id.split(":::")[0].replace("#", "")));
  const elements = new Set(hiddenElementIds);
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (doc.querySelector("parsererror")) return svg;
  doc.querySelectorAll("[data-style-group-id], [data-element-id]").forEach((el) => {
    const group = el.getAttribute("data-style-group-id")?.replace("#", "");
    const id = el.getAttribute("data-element-id");
    if ((group && groups.has(group)) || (id && elements.has(id))) el.remove();
  });
  return new XMLSerializer().serializeToString(doc.documentElement);
}

export async function convertSvgsToPdf(
  svgs: string | string[], 
  width: number, 
  height: number, 
  fileName: string,
  pdfOptions?: PdfExportOptions
): Promise<Uint8Array> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([
    import("jspdf"),
    import("svg2pdf.js"),
  ]);

  const svgArray = Array.isArray(svgs) ? svgs : [svgs];
  const pageSize = pdfOptions?.pageSize || "all";
  const tilingStyle = pdfOptions?.tilingStyle || "trimless";
  const orientation = pdfOptions?.orientation || "portrait";

  if (pageSize === "all" || svgArray.length > 1) {
    const doc = new jsPDF({
      orientation: width > height ? "l" : "p",
      unit: "pt",
      format: [width, height],
      compress: true
    });

    const parser = new DOMParser();

    for (let i = 0; i < svgArray.length; i++) {
      if (i > 0) doc.addPage([width, height], width > height ? "l" : "p");
      
      let svgStr = svgArray[i];
      svgStr = svgStr.replace(/stroke-width="([^"]+)"/g, (match, val) => {
        const parsed = parseFloat(val);
        return isNaN(parsed) ? 'stroke-width="0"' : match;
      });
      const svgDoc = parser.parseFromString(svgStr, "image/svg+xml");
      const element = svgDoc.documentElement;
      
      await svg2pdf(element, doc, {
        x: 0,
        y: 0,
        width,
        height
      });
    }
    return new Uint8Array(doc.output("arraybuffer"));
  }

  // Tiled PDF generation for a single pattern SVG
  const parser = new DOMParser();
  let svgStr = svgArray[0];
  svgStr = svgStr.replace(/stroke-width="([^"]+)"/g, (match, val) => {
    const parsed = parseFloat(val);
    return isNaN(parsed) ? 'stroke-width="0"' : match;
  });
  const svgDoc = parser.parseFromString(svgStr, "image/svg+xml");
  const svgEl = svgDoc.documentElement;

  let minX = 0;
  let minY = 0;
  let vbW = width;
  let vbH = height;

  const vb = svgEl.getAttribute("viewBox");
  if (vb) {
    const parts = vb.split(/[\s,]+/).map(parseFloat);
    if (parts.length === 4 && !parts.some(isNaN)) {
      minX = parts[0];
      minY = parts[1];
      vbW = parts[2];
      vbH = parts[3];
    }
  }

  let scale = 72 / 96;
  const wAttr = svgEl.getAttribute("width");
  if (wAttr) {
    if (wAttr.endsWith("pt")) {
      scale = parseFloat(wAttr) / vbW;
    } else if (wAttr.endsWith("in")) {
      scale = (parseFloat(wAttr) * 72) / vbW;
    } else if (wAttr.endsWith("mm")) {
      scale = ((parseFloat(wAttr) / 25.4) * 72) / vbW;
    } else if (wAttr.endsWith("cm")) {
      scale = ((parseFloat(wAttr) / 2.54) * 72) / vbW;
    }
  }
  if (!scale || isNaN(scale) || scale <= 0) {
    scale = 72 / 96;
  }

  const patternW_pt = vbW * scale;
  const patternH_pt = vbH * scale;

  const dims = PAGE_DIMENSIONS_PT[pageSize] || PAGE_DIMENSIONS_PT.a4;
  const pageW = orientation === "landscape" ? Math.max(dims.width, dims.height) : Math.min(dims.width, dims.height);
  const pageH = orientation === "landscape" ? Math.min(dims.width, dims.height) : Math.max(dims.width, dims.height);

  const margin = typeof pdfOptions?.margin === "number" ? pdfOptions.margin : 28.35;
  const tileW_pt = Math.max(50, pageW - 2 * margin);
  const tileH_pt = Math.max(50, pageH - 2 * margin);

  const cols = Math.max(1, Math.ceil(patternW_pt / tileW_pt));
  const rows = Math.max(1, Math.ceil(patternH_pt / tileH_pt));
  const totalPages = cols * rows;

  const doc = new jsPDF({
    orientation: orientation === "landscape" ? "l" : "p",
    unit: "pt",
    format: [pageW, pageH],
    compress: true
  });

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const pageNum = r * cols + c + 1;
      if (pageNum > 1) {
        doc.addPage([pageW, pageH], orientation === "landscape" ? "l" : "p");
      }

      const cropX = minX + (c * tileW_pt) / scale;
      const cropY = minY + (r * tileH_pt) / scale;
      const cropW = tileW_pt / scale;
      const cropH = tileH_pt / scale;

      const tileSvg = svgEl.cloneNode(true) as SVGSVGElement;
      tileSvg.setAttribute("viewBox", `${cropX} ${cropY} ${cropW} ${cropH}`);
      tileSvg.setAttribute("width", `${tileW_pt}`);
      tileSvg.setAttribute("height", `${tileH_pt}`);

      await svg2pdf(tileSvg, doc, {
        x: margin,
        y: margin,
        width: tileW_pt,
        height: tileH_pt
      });

      drawTileGuides(doc, {
        pageW,
        pageH,
        margin,
        tileW: tileW_pt,
        tileH: tileH_pt,
        row: r,
        col: c,
        rows,
        cols,
        pageNum,
        totalPages,
        fileName,
        pageSize,
        tilingStyle
      });
    }
  }

  return new Uint8Array(doc.output("arraybuffer"));
}

export async function downloadBlob(blob: Blob, fileName: string) {
  const { isNativePlatform, createNativeFile, blobToBase64 } = await import("@/lib/native-file-picker");
  if (isNativePlatform()) {
    try {
      const base64 = await blobToBase64(blob);
      await createNativeFile(fileName, blob.type || "application/octet-stream", base64);
      return;
    } catch (err: any) {
      if (err?.message?.includes("cancel") || err === "User cancelled file save") {
        return;
      }
      console.warn("Native file save failed, falling back to download link:", err);
    }
  }

  const isMobile =
    typeof navigator !== "undefined" &&
    (/iPad|iPhone|iPod|Android/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
  if (isMobile && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
    try {
      const shareFile = new File([blob], fileName, { type: blob.type || "application/octet-stream" });
      if (navigator.canShare({ files: [shareFile] })) {
        await navigator.share({ files: [shareFile] });
        return;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function exportSvgContent(
  svgContent: string, 
  format: "pdf" | "svg", 
  fileName: string, 
  loadAfterExport?: boolean,
  pdfOptions?: PdfExportOptions
) {
  // The file's to share: the pattern as it is until an unfinished clean-up's applied.
  const shared = withoutCleanUpDraft(svgContent);
  let blob: Blob;
  if (format === "svg") {
    blob = new Blob([shared], { type: "image/svg+xml" });
  } else {
    const parser = new DOMParser();
    const doc = parser.parseFromString(shared, "image/svg+xml");
    const svgEl = doc.querySelector("svg");
    let width = 1000;
    let height = 1000;
    
    if (svgEl) {
      const vb = svgEl.getAttribute("viewBox");
      if (vb) {
        const parts = vb.split(/[\s,]+/);
        if (parts.length === 4) {
          width = parseFloat(parts[2]);
          height = parseFloat(parts[3]);
        }
      } else {
        const w = svgEl.getAttribute("width");
        const h = svgEl.getAttribute("height");
        if (w && h) {
          width = parseFloat(w);
          height = parseFloat(h);
        }
      }
    }
    
    try {
      const pdfData = await convertSvgsToPdf(shared, width, height, fileName, pdfOptions);
      blob = new Blob([pdfData as any], { type: "application/pdf" });
    } catch (err: any) {
      console.error("PDF Export failed:", err);
      return;
    }
  }

  const ext = format === "pdf" ? ".pdf" : ".svg";
  const fullFileName = fileName + ext;
  await downloadBlob(blob, fullFileName);

  const file = new File([blob], fullFileName, { type: blob.type });

  if (loadAfterExport) {
    const { state } = await import("@/state");
    const { invalidateLoadViewCache } = await import("@/views/load");
    if (format === "svg" && state.view === "project") {
      const { savePattern } = await import("@/lib/save");
      const PrepEngine = await import("@/views/import/engine");
      const Engine = await import("@/views/project/engine");
      const res = await savePattern({
        projectId: state.currentProjectId,
        svg: svgContent,
        name: fullFileName,
        silent: true,
        workingCopyOnly: true,
      });
      state.currentProjectId = res.projectId;
      state.fileData = file;
      state.currentFileName = fullFileName;
      state.thumbnail = res.record?.thumbnail || "";
      state.currentSvg = svgContent;
      if (PrepEngine.cachedPrepData) {
        PrepEngine.cachedPrepData.fileName = fullFileName;
      }
      await Engine.saveSettings();
      invalidateLoadViewCache();
    } else {
      const { handleFileSelection } = await import("@/lib/file-utils");
      handleFileSelection(file, () => {
        invalidateLoadViewCache();
        state.triggerNotify();
      });
    }
  } else if (format === "svg") {
    const { savePattern } = await import("@/lib/save");
    const { invalidateLoadViewCache } = await import("@/views/load");
    await savePattern({
      svg: shared,
      name: fullFileName,
      silent: true,
      workingCopyOnly: true,
    });
    invalidateLoadViewCache();
  }
}
