import { type ProjectSettings, type Rectangle, PDF_TO_CSS_UNITS } from "@/views/project/engine";
import { mmul, getPatternToMatMatrix, getPerspectiveMatrix, transformPoint, transformPointSafe, type Matrix3x3 } from "@/views/project/engine";

export interface DraftingOverlayContext {
  isPanning: boolean;
  workspaceRect: DOMRect;
  totalW: number;
  totalH: number;
  isSVG: boolean;
  themeFilter?: string;
}

export function renderDraftingOverlay(
  settings: ProjectSettings,
  ctx: DraftingOverlayContext
): { display: string; innerHTML: string } {
  if (settings.isCalibrating) {
    return { display: "none", innerHTML: "" };
  }
  const interactable = settings.showDraftingToolbar && !ctx.isPanning;
  const { isPanning, totalW, totalH } = ctx;
  let innerHTML = "";
  
  const patternW_px = totalW * PDF_TO_CSS_UNITS;
  const patternH_px = totalH * PDF_TO_CSS_UNITS;

  let combinedMatrix: Matrix3x3;
  if (settings.isZoomedOut) {
    const fitScale = Math.min((ctx.workspaceRect.width - 60) / patternW_px, (ctx.workspaceRect.height - 160) / patternH_px);
    const T1: Matrix3x3 = [1, 0, ctx.workspaceRect.width / 2, 0, 1, ctx.workspaceRect.height / 2 + 40, 0, 0, 1];
    const S: Matrix3x3 = [fitScale, 0, 0, 0, fitScale, 0, 0, 0, 1];
    const T2: Matrix3x3 = [1, 0, -patternW_px / 2, 0, 1, -patternH_px / 2, 0, 0, 1];
    const S_pdf: Matrix3x3 = [PDF_TO_CSS_UNITS, 0, 0, 0, 0, 0, 0, 1];
    combinedMatrix = mmul(T1, mmul(S, mmul(T2, S_pdf)));
  } else {
    const U_old = getPatternToMatMatrix(settings, ctx.totalW, ctx.totalH);
    const calMatrix = getPerspectiveMatrix(settings.points, settings.width, settings.height);
    combinedMatrix = mmul(calMatrix, U_old);
  }

  const getDimensionText = (val_px: number, unit: "in" | "cm") => {
    let num = val_px / 96;
    if (unit === "cm") {
      num *= 2.54;
    }
    return `${num.toFixed(1)}${unit}`;
  };

  settings.rectangles.forEach((rect, index) => {
    const isSelected = settings.selectedRectangleIndex === index;
    const strokeColor = isSelected ? "var(--primary-contrast)" : "black";
    const strokeWidth = settings.lineWeight || 2;

    const p1 = { x: rect.x, y: rect.y };
    const p2 = { x: rect.x + rect.w, y: rect.y };
    const p3 = { x: rect.x + rect.w, y: rect.y + rect.h };
    const p4 = { x: rect.x, y: rect.y + rect.h };
    const pCenter = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };

    const tp1 = transformPointSafe(p1, combinedMatrix);
    const tp2 = transformPointSafe(p2, combinedMatrix);
    const tp3 = transformPointSafe(p3, combinedMatrix);
    const tp4 = transformPointSafe(p4, combinedMatrix);
    const tpc = transformPointSafe(pCenter, combinedMatrix);
    if (!tp1 || !tp2 || !tp3 || !tp4 || !tpc) return;

    const hitFill = isSelected ? "rgba(0,0,0,0)" : "none";
    const hitPointerEvents = interactable ? (isSelected ? "all" : "stroke") : "none";
    const hitCursor = isSelected ? "move" : "pointer";

    // Draw the invisible hit target (thick stroke for easy clicking, filled if selected for center drag)
    innerHTML += `<polygon 
      class="rect-hit-target"
      data-rect-index="${index}"
      points="${tp1.x},${tp1.y} ${tp2.x},${tp2.y} ${tp3.x},${tp3.y} ${tp4.x},${tp4.y}"
      fill="${hitFill}"
      stroke="rgba(0,0,0,0)"
      stroke-width="48"
      style="pointer-events: ${hitPointerEvents}; cursor: ${hitCursor}; stroke: rgba(0,0,0,0) !important; stroke-width: 48px !important;"
    />`;

    // Draw the visible rectangle
    innerHTML += `<polygon 
      points="${tp1.x},${tp1.y} ${tp2.x},${tp2.y} ${tp3.x},${tp3.y} ${tp4.x},${tp4.y}"
      fill="${isSelected ? "var(--bg-hover)" : "none"}"
      stroke="${strokeColor}"
      stroke-width="${strokeWidth}"
      style="pointer-events: none; ${!isSelected && ctx.themeFilter && ctx.themeFilter !== 'none' ? `filter: ${ctx.themeFilter};` : ''}"
    />`;

    // Only render handles and labels if selected and interactable
    if (isSelected && interactable) {
      // Dimension labels
      const labelW = getDimensionText(rect.w, rect.unit);
      const labelH = getDimensionText(rect.h, rect.unit);
      
      const midTop = transformPointSafe({ x: rect.x + rect.w / 2, y: rect.y }, combinedMatrix);
      const midRight = transformPointSafe({ x: rect.x + rect.w, y: rect.y + rect.h / 2 }, combinedMatrix);

      if (midTop && midRight) {
        innerHTML += `
          <text class="drafting-text" x="${midTop.x}" y="${midTop.y - 10}" text-anchor="middle" style="pointer-events: none; fill: var(--primary-contrast); font-weight: 600;">${labelW}</text>
          <text class="drafting-text" x="${midRight.x + 10}" y="${midRight.y}" text-anchor="start" alignment-baseline="middle" style="pointer-events: none; fill: var(--primary-contrast); font-weight: 600;">${labelH}</text>
        `;
      }

      // Handles: 0=TL, 1=TR, 2=BR, 3=BL, 4=Center
      const handleRadius = "8";
      const handles = [
        { id: 0, cx: tp1.x, cy: tp1.y, cursor: "nwse-resize" },
        { id: 1, cx: tp2.x, cy: tp2.y, cursor: "nesw-resize" },
        { id: 2, cx: tp3.x, cy: tp3.y, cursor: "nwse-resize" },
        { id: 3, cx: tp4.x, cy: tp4.y, cursor: "nesw-resize" }
      ];

      handles.forEach(h => {
        innerHTML += `<circle 
          class="rect-handle"
          data-rect-index="${index}"
          data-rect-handle-index="${h.id}"
          cx="${h.cx}" 
          cy="${h.cy}" 
          r="${handleRadius}"
          fill="var(--bg-header)"
          stroke="var(--primary-contrast)"
          stroke-width="2"
          style="pointer-events: auto; cursor: ${h.cursor};"
        />`;
      });
    }
  });

  settings.draftingLines.forEach((line, index) => {
    const isSelected = settings.selectedDraftingLineIndex === index;
    const strokeColor = isSelected ? "var(--primary-contrast)" : "black";
    const strokeWidth = line.lineWeight || 2;

    const p1 = { x: line.x1, y: line.y1 };
    const p2 = { x: line.x2, y: line.y2 };
    
    // Calculate or use existing control point
    const cx = line.cx !== undefined ? line.cx : (line.x1 + line.x2) / 2;
    const cy = line.cy !== undefined ? line.cy : (line.y1 + line.y2) / 2;
    const pc = { x: cx, y: cy };

    const tp1 = transformPointSafe(p1, combinedMatrix);
    const tp2 = transformPointSafe(p2, combinedMatrix);
    const tpc = transformPointSafe(pc, combinedMatrix);
    if (!tp1 || !tp2 || !tpc) return;

    const hitPointerEvents = interactable ? "stroke" : "none";
    const hitCursor = isSelected ? "move" : "pointer";
    const pathD = `M ${tp1.x} ${tp1.y} Q ${tpc.x} ${tpc.y} ${tp2.x} ${tp2.y}`;

    // Hit target
    innerHTML += `<path
      class="drafting-line-hit-target"
      data-drafting-line-index="${index}"
      d="${pathD}"
      fill="none"
      stroke="rgba(0,0,0,0)"
      stroke-width="32"
      style="pointer-events: ${hitPointerEvents}; cursor: ${hitCursor}; stroke: rgba(0,0,0,0) !important; stroke-width: 32px !important;"
    />`;

    // Visible line
    innerHTML += `<path
      d="${pathD}"
      fill="none"
      stroke="${strokeColor}"
      stroke-width="${strokeWidth}"
      style="pointer-events: none; ${!isSelected && ctx.themeFilter && ctx.themeFilter !== 'none' ? `filter: ${ctx.themeFilter};` : ''}"
    />`;

    if (isSelected && interactable) {
      const handleRadius = "8";
      const handles = [
        { id: 0, cx: tp1.x, cy: tp1.y },
        { id: 1, cx: tp2.x, cy: tp2.y },
        { id: 2, cx: tpc.x, cy: tpc.y, isCenter: true } // Control point
      ];

      handles.forEach(h => {
        innerHTML += `<circle 
          class="drafting-line-handle"
          data-drafting-line-index="${index}"
          data-drafting-line-handle-index="${h.id}"
          cx="${h.cx}" 
          cy="${h.cy}" 
          r="${handleRadius}"
          fill="var(--bg-header)"
          stroke="var(--primary-contrast)"
          stroke-width="2"
          style="pointer-events: auto; cursor: crosshair;"
        />`;
      });
    }
  });

  settings.draftingTexts.forEach((textItem, index) => {
    const isSelected = settings.selectedDraftingTextIndex === index;
    const strokeColor = isSelected ? "var(--primary-contrast)" : "transparent";
    const textColor = isSelected ? "var(--primary-contrast)" : "black";

    const p = { x: textItem.x, y: textItem.y };
    const tp = transformPointSafe(p, combinedMatrix);
    if (!tp) return;

    // zoomScale approximation
    const zoomScale = combinedMatrix[0] / PDF_TO_CSS_UNITS; 
    const fontSize = textItem.fontSize * zoomScale;

    const hitPointerEvents = interactable ? "all" : "none";
    const hitCursor = isSelected ? "move" : "pointer";
    
    innerHTML += `<g
      class="drafting-text-hit-target"
      data-drafting-text-index="${index}"
      style="pointer-events: ${hitPointerEvents}; cursor: ${hitCursor};"
    >`;

    // Subtle background when selected for easier dragging
    if (isSelected) {
      innerHTML += `<rect x="${tp.x - fontSize*2}" y="${tp.y - fontSize}" width="${fontSize*4}" height="${fontSize*2}" fill="rgba(0,0,0,0)" style="pointer-events: all;"/>`;
      innerHTML += `<circle cx="${tp.x}" cy="${tp.y}" r="${fontSize/2}" fill="var(--bg-hover)" style="pointer-events: none;" />`;
    }

    innerHTML += `<text
      x="${tp.x}" y="${tp.y}"
      font-size="${fontSize}px"
      fill="${textColor}"
      stroke="${strokeColor}"
      stroke-width="0.5"
      alignment-baseline="middle"
      text-anchor="middle"
      style="${!isSelected && ctx.themeFilter && ctx.themeFilter !== 'none' ? `filter: ${ctx.themeFilter};` : ''}"
    >${textItem.text}</text>`;

    innerHTML += `</g>`;
  });

  return { display: "block", innerHTML };
}
