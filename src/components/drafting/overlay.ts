import { type ProjectSettings, type Rectangle, PDF_TO_CSS_UNITS } from "@/views/project/engine";
import {
  type DraftingText,
  draftingTextBox,
  draftingTextToPattern,
  DRAFTING_TEXT_FONT,
  DRAFTING_TEXT_LINE_HEIGHT,
} from "@/views/project/engine";
import { mmul, getPatternToMatMatrix, getPerspectiveMatrix, transformPoint, transformPointSafe, getZoomedOutView, type Matrix3x3 } from "@/views/project/engine";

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
  // Drafted shapes can always be tapped, like guidelines: the first tap selects one (and opens
  // the drafting toolbar), then it can be dragged or edited. A selection only counts while the
  // drafting toolbar is open; other tools close it without clearing the index.
  const interactable = !ctx.isPanning;
  const toolbarOpen = settings.showDraftingToolbar;
  const { isPanning, totalW, totalH } = ctx;
  let innerHTML = "";
  
  const patternW_px = totalW * PDF_TO_CSS_UNITS;
  const patternH_px = totalH * PDF_TO_CSS_UNITS;

  let combinedMatrix: Matrix3x3;
  if (settings.isZoomedOut) {
    // Same overview as the pattern: rotated and flipped as on the mat.
    combinedMatrix = getZoomedOutView(settings, ctx.workspaceRect, ctx.totalW, ctx.totalH).matrix;
  } else {
    const U_old = getPatternToMatMatrix(settings, ctx.totalW, ctx.totalH);
    const calMatrix = getPerspectiveMatrix(settings.points, settings.width, settings.height);
    combinedMatrix = mmul(calMatrix, U_old);
  }

  settings.rectangles.forEach((rect, index) => {
    const isSelected = toolbarOpen && settings.selectedRectangleIndex === index;
    const strokeColor = isSelected ? "var(--primary-contrast)" : "black";
    // Fixed, like drafted lines' default: the Line Width setting is for the pattern's lines only.
    const strokeWidth = 2;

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
      // Width and height are editable boxes along the edges (src/components/measure-inputs).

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
    const isSelected = toolbarOpen && settings.selectedDraftingLineIndex === index;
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
    const isSelected = toolbarOpen && settings.selectedDraftingTextIndex === index;
    const A = getDraftingTextScreenMatrix(textItem, combinedMatrix);
    if (!A) return;
    const box = draftingTextBox(textItem);
    const isEditing = draftingTextEditState.index === index;
    const fs = textItem.fontSize;
    const textColor = isSelected ? "var(--primary-contrast)" : "black";
    const hitPointerEvents = interactable ? "all" : "none";

    // The text in its own frame (pattern units), placed on screen by one matrix, so it zooms,
    // rotates and keystones with the pattern.
    innerHTML += `<g class="drafting-text-hit-target" data-drafting-text-index="${index}" transform="matrix(${A.join(" ")})" style="pointer-events: ${hitPointerEvents}; cursor: ${isSelected ? "move" : "pointer"};">`;
    innerHTML += `<rect x="${box.x0}" y="${box.y0}" width="${box.x1 - box.x0}" height="${box.y1 - box.y0}" fill="rgba(0,0,0,0)" stroke="none" style="pointer-events: ${hitPointerEvents};"/>`;
    if (!isEditing) {
      innerHTML += `<text x="0" y="0" font-size="${fs}" font-family="${DRAFTING_TEXT_FONT}" fill="${textColor}" text-anchor="middle" dominant-baseline="middle" style="pointer-events: none; ${!isSelected && ctx.themeFilter && ctx.themeFilter !== "none" ? `filter: ${ctx.themeFilter};` : ""}">`;
      box.lines.forEach((line, i) => {
        innerHTML += `<tspan x="0" ${i > 0 ? `dy="${DRAFTING_TEXT_LINE_HEIGHT}em"` : ""}>${escapeXml(line) || " "}</tspan>`;
      });
      innerHTML += `</text>`;
    }
    innerHTML += `</g>`;

    if (isSelected && interactable) {
      const toScreen = (x: number, y: number) => ({ x: A[0] * x + A[2] * y + A[4], y: A[1] * x + A[3] * y + A[5] });
      const c = [toScreen(box.x0, box.y0), toScreen(box.x1, box.y0), toScreen(box.x1, box.y1), toScreen(box.x0, box.y1)];
      innerHTML += `<polygon class="drafting-text-outline" points="${c.map((p) => `${p.x},${p.y}`).join(" ")}" fill="none" stroke="var(--primary-contrast)" stroke-width="1.5" stroke-dasharray="5 4" style="pointer-events: none;"/>`;

      if (!isEditing) {
        // Lollipop: a stick out of the top edge with a round handle that turns the text.
        const top = toScreen((box.x0 + box.x1) / 2, box.y0);
        const mid = toScreen((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2);
        let ux = top.x - mid.x, uy = top.y - mid.y;
        const ul = Math.hypot(ux, uy) || 1;
        ux /= ul; uy /= ul;
        const knob = { x: top.x + ux * TEXT_LOLLIPOP_LENGTH, y: top.y + uy * TEXT_LOLLIPOP_LENGTH };
        innerHTML += `<line x1="${top.x}" y1="${top.y}" x2="${knob.x}" y2="${knob.y}" stroke="var(--primary-contrast)" stroke-width="1.5" style="pointer-events: none;"/>`;
        innerHTML += `<g class="drafting-text-rotate" data-drafting-text-index="${index}" style="pointer-events: auto; cursor: grab;">` +
          `<title>Rotate</title>` +
          `<circle cx="${knob.x}" cy="${knob.y}" r="20" fill="rgba(0,0,0,0)" stroke="none"/>` +
          `<circle cx="${knob.x}" cy="${knob.y}" r="8" fill="var(--bg-header)" stroke="var(--primary-contrast)" stroke-width="2"/>` +
          `</g>`;
        // Corners resize (the font size), around the middle of the box.
        c.forEach((p, corner) => {
          innerHTML += `<g class="drafting-text-scale" data-drafting-text-index="${index}" data-corner="${corner}" style="pointer-events: auto; cursor: ${corner % 2 === 0 ? "nwse-resize" : "nesw-resize"};">` +
            `<title>Resize</title>` +
            `<circle cx="${p.x}" cy="${p.y}" r="18" fill="rgba(0,0,0,0)" stroke="none"/>` +
            `<rect x="${p.x - 5}" y="${p.y - 5}" width="10" height="10" rx="2" fill="var(--bg-header)" stroke="var(--primary-contrast)" stroke-width="2"/>` +
            `</g>`;
        });
      }
    }
  });

  return { display: "block", innerHTML };
}

const TEXT_LOLLIPOP_LENGTH = 28;

/** Which drafted text is being typed into on the pattern (its SVG text is hidden meanwhile). */
export const draftingTextEditState = { index: -1 };

/**
 * The 2D matrix [a b c d e f] from a text's own frame (see draftingTextBox) to the screen.
 * Taken at the text's anchor, so under keystone it's exact there and close across the text.
 */
export function getDraftingTextScreenMatrix(t: DraftingText, m: Matrix3x3): [number, number, number, number, number, number] | null {
  const d = Math.max(1, t.fontSize);
  const o = transformPointSafe(draftingTextToPattern(t, { x: 0, y: 0 }), m);
  const px = transformPointSafe(draftingTextToPattern(t, { x: d, y: 0 }), m);
  const py = transformPointSafe(draftingTextToPattern(t, { x: 0, y: d }), m);
  if (!o || !px || !py) return null;
  return [(px.x - o.x) / d, (px.y - o.y) / d, (py.x - o.x) / d, (py.y - o.y) / d, o.x, o.y];
}

/** The pattern-to-screen matrix the drafting overlay draws with. */
export function getDraftingViewMatrix(settings: ProjectSettings, ctx: { workspaceRect: { width: number; height: number }; totalW: number; totalH: number }): Matrix3x3 {
  if (settings.isZoomedOut) {
    return getZoomedOutView(settings, ctx.workspaceRect as DOMRect, ctx.totalW, ctx.totalH).matrix;
  }
  const U_old = getPatternToMatMatrix(settings, ctx.totalW, ctx.totalH);
  const calMatrix = getPerspectiveMatrix(settings.points, settings.width, settings.height);
  return mmul(calMatrix, U_old);
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
