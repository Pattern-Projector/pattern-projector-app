import { type ProjectSettings, type Rectangle, PDF_TO_CSS_UNITS } from "@/views/project/engine";
import {
  type DraftingText,
  draftingTextBox,
  draftingTextToPattern,
  DRAFTING_TEXT_FONT,
  DRAFTING_TEXT_LINE_HEIGHT,
} from "@/views/project/engine";
import { mmul, getPatternToMatMatrix, getPerspectiveMatrix, transformPoint, transformPointSafe, getZoomedOutView, getActiveMirror, getFlipAlongLineMatrix, type Matrix3x3 } from "@/views/project/engine";
import { draftingLinePathD, draftingSegmentCount, draftingLineHalfway, type PenNode } from "@/views/project/engine";
import { getMirrorClipLine } from "@/views/project/webgl-renderer";

export interface DraftingOverlayContext {
  isPanning: boolean;
  workspaceRect: DOMRect;
  totalW: number;
  totalH: number;
  isSVG: boolean;
  themeFilter?: string;
}

/** How far the move grip sits from the middle of a selected line, in screen pixels. */
const MOVE_GRIP_GAP = 34;
/** Four arrows out from the centre (a move cursor), 16px across, centred on 0,0. */
const MOVE_ARROWS_D =
  "M0-8l3 3h-2v4h4v-2l3 3-3 3v-2h-4v4h2l-3 3-3-3h2v-4h-4v2l-3-3 3-3v2h4v-4h-2z";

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
  // Not while mirrored: drafted marks are shown (reflected with the pattern) but not edited.
  const toolbarOpen = settings.showDraftingToolbar;
  // With the pen out, taps put down points, even on top of other shapes.
  const penMode = toolbarOpen && settings.draftingMode === "line";
  const interactable = !ctx.isPanning && !getActiveMirror(settings) && !penMode;
  const { isPanning, totalW, totalH } = ctx;

  const patternW_px = totalW * PDF_TO_CSS_UNITS;
  const patternH_px = totalH * PDF_TO_CSS_UNITS;

  /** Pattern to screen, optionally reflected first (in pattern space) like the mirrored pattern. */
  const viewMatrix = (reflect?: Matrix3x3): Matrix3x3 => {
    if (settings.isZoomedOut) {
      // Same overview as the pattern: rotated and flipped as on the mat.
      const zoomOut = getZoomedOutView(settings, ctx.workspaceRect, ctx.totalW, ctx.totalH).matrix;
      return reflect ? mmul(zoomOut, reflect) : zoomOut;
    }
    const U_old = getPatternToMatMatrix(settings, ctx.totalW, ctx.totalH, reflect);
    const calMatrix = getPerspectiveMatrix(settings.points, settings.width, settings.height);
    return mmul(calMatrix, U_old);
  };

  const mirror = getActiveMirror(settings);
  if (!mirror) return { display: "block", innerHTML: drawShapes(viewMatrix()) };

  // Mirrored: the marks go with the pattern. The kept side shows them as drawn; the other side
  // shows the kept side's marks reflected across the line, and marks drawn on that side are
  // hidden (as the pattern there is), until the mirror is turned off.
  const main = viewMatrix();
  const keep = mirrorHalfPlanes(mirror.line.points, mirror.side, main);
  if (!keep) return { display: "block", innerHTML: drawShapes(main) };
  const reflected = viewMatrix(getFlipAlongLineMatrix(mirror.line.points));
  const poly = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x},${p.y}`).join(" ");
  return {
    display: "block",
    innerHTML:
      `<defs>` +
      `<clipPath id="drafting-mirror-keep"><polygon points="${poly(keep.kept)}"/></clipPath>` +
      `<clipPath id="drafting-mirror-reflect"><polygon points="${poly(keep.replaced)}"/></clipPath>` +
      `</defs>` +
      `<g clip-path="url(#drafting-mirror-keep)">${drawShapes(main)}</g>` +
      `<g class="drafting-mirrored" clip-path="url(#drafting-mirror-reflect)">${drawShapes(reflected)}</g>`,
  };

  function drawShapes(combinedMatrix: Matrix3x3): string {
  let innerHTML = "";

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

    // Selected, its inside moves it; with the rectangle tool on, only its edges do, so a press
    // inside draws the next rectangle.
    const insideMoves = isSelected && settings.draftingMode !== "rectangle";
    const hitFill = insideMoves ? "rgba(0,0,0,0)" : "none";
    const hitPointerEvents = interactable ? (insideMoves ? "all" : "stroke") : "none";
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
    const isPen = settings.penLineIndex === index;
    const isSelected = toolbarOpen && (settings.selectedDraftingLineIndex === index || isPen);
    const strokeColor = isSelected ? "var(--primary-contrast)" : "black";
    const strokeWidth = line.lineWeight || 2;
    const toScreen = (p: { x: number; y: number }) => transformPointSafe(p, combinedMatrix);
    const pathD = draftingLinePathD(line, toScreen);
    const lineInteractable = interactable;

    if (pathD) {
      const hitPointerEvents = lineInteractable && !isPen ? "stroke" : "none";
      const hitCursor = isSelected ? "grab" : "pointer";
      innerHTML += `<path class="drafting-line-hit-target" data-drafting-line-index="${index}" d="${pathD}" fill="none" stroke="rgba(0,0,0,0)" stroke-width="32" style="pointer-events: ${hitPointerEvents}; cursor: ${hitCursor}; stroke: rgba(0,0,0,0) !important; stroke-width: 32px !important;" />`;
      innerHTML += `<path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${strokeWidth}" stroke-linejoin="round" style="pointer-events: none; ${!isSelected && ctx.themeFilter && ctx.themeFilter !== "none" ? `filter: ${ctx.themeFilter};` : ""}" />`;
    }

    // A node's handles: a thin line out to a round knob on each side that has one.
    const handlesOf = (n: PenNode, i: number, draggable: boolean) => {
      const at = toScreen(n);
      if (!at) return "";
      let out = "";
      for (const which of ["in", "out"] as const) {
        const h = n[which];
        const sh = h && toScreen(h);
        if (!sh) continue;
        out += `<line x1="${at.x}" y1="${at.y}" x2="${sh.x}" y2="${sh.y}" stroke="var(--primary-contrast)" stroke-width="1" style="pointer-events: none;"/>`;
        out += draggable
          ? `<g class="drafting-line-handle" data-drafting-line-index="${index}" data-drafting-line-part="${which}:${i}" style="pointer-events: auto; cursor: grab;">` +
            `<title>Drag to reshape the curve</title>` +
            `<circle cx="${sh.x}" cy="${sh.y}" r="16" fill="rgba(0,0,0,0)" stroke="none"/>` +
            `<circle cx="${sh.x}" cy="${sh.y}" r="5" fill="var(--bg-header)" stroke="var(--primary-contrast)" stroke-width="2"/>` +
            `</g>`
          : `<circle cx="${sh.x}" cy="${sh.y}" r="4" fill="var(--bg-header)" stroke="var(--primary-contrast)" stroke-width="1.5" style="pointer-events: none;"/>`;
      }
      return out;
    };

    if (isPen) {
      // Drawing: its nodes, and the first one ringed once tapping it would close the shape.
      // Taps put down nodes, so none of this takes taps.
      line.nodes.forEach((n, i) => {
        const sp = toScreen(n);
        if (!sp) return;
        const closable = i === 0 && line.nodes.length >= 3;
        innerHTML += `<circle class="${closable ? "drafting-pen-close" : "drafting-pen-point"}" cx="${sp.x}" cy="${sp.y}" r="${closable ? 9 : 5}" fill="${closable ? "var(--bg-header)" : "var(--primary-contrast)"}" stroke="var(--primary-contrast)" stroke-width="2" style="pointer-events: none;"/>`;
      });
      return;
    }

    if (!(isSelected && lineInteractable)) return;

    // Selected: drag a node to move it (its handles come too). Pull on a segment to curve it;
    // that segment's two control points then show, to fine-tune it.
    if (draftingSegmentState.line === index && draftingSegmentState.segment >= 0 && draftingSegmentState.segment < draftingSegmentCount(line)) {
      const k = draftingSegmentState.segment;
      const a = line.nodes[k], b = line.nodes[(k + 1) % line.nodes.length];
      innerHTML += handlesOf({ x: a.x, y: a.y, out: a.out }, k, true);
      innerHTML += handlesOf({ x: b.x, y: b.y, in: b.in }, (k + 1) % line.nodes.length, true);
    }
    // The move grip: beside the middle of the line, across from its length (which sits on the
    // side that's up on screen; see measure-inputs). Dragging the line itself curves it.
    const half = draftingLineHalfway(line);
    const mid = toScreen(half.point);
    const ahead = toScreen({ x: half.point.x + half.tangent.x * 0.01, y: half.point.y + half.tangent.y * 0.01 });
    if (mid && ahead && line.nodes.length >= 2) {
      const tx = ahead.x - mid.x, ty = ahead.y - mid.y;
      const tl = Math.hypot(tx, ty) || 1;
      let nx = -ty / tl, ny = tx / tl;
      if (ny < 0) { nx = -nx; ny = -ny; }
      const gx = mid.x + nx * MOVE_GRIP_GAP, gy = mid.y + ny * MOVE_GRIP_GAP;
      innerHTML += `<g class="drafting-line-move" data-drafting-line-index="${index}" style="pointer-events: auto; cursor: move;">` +
        `<title>Drag to move the line</title>` +
        `<circle cx="${gx}" cy="${gy}" r="20" fill="rgba(0,0,0,0)" stroke="none"/>` +
        `<circle cx="${gx}" cy="${gy}" r="14" fill="var(--bg-header)" stroke="var(--primary-contrast)" stroke-width="2"/>` +
        `<path transform="translate(${gx} ${gy})" d="${MOVE_ARROWS_D}" fill="var(--primary-contrast)" stroke="none"/>` +
        `</g>`;
    }

    line.nodes.forEach((n, i) => {
      const sp = toScreen(n);
      if (!sp) return;
      const smooth = !!(n.in || n.out);
      innerHTML += `<g class="drafting-line-handle" data-drafting-line-index="${index}" data-drafting-line-part="point:${i}" style="pointer-events: auto; cursor: crosshair;">` +
        `<title>Drag to move</title>` +
        `<circle cx="${sp.x}" cy="${sp.y}" r="18" fill="rgba(0,0,0,0)" stroke="none"/>` +
        (smooth
          ? `<circle cx="${sp.x}" cy="${sp.y}" r="7" fill="var(--primary-contrast)" stroke="var(--bg-header)" stroke-width="2"/>`
          : `<rect x="${sp.x - 6}" y="${sp.y - 6}" width="12" height="12" fill="var(--primary-contrast)" stroke="var(--bg-header)" stroke-width="2"/>`) +
        `</g>`;
    });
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

  return innerHTML;
  }
}

/**
 * The screen on each side of the mirror line, as two big polygons: the side whose pattern is
 * kept (shown as drawn) and the side that's replaced by the reflection.
 */
function mirrorHalfPlanes(
  points: [{ x: number; y: number }, { x: number; y: number }],
  side: "left" | "right",
  m: Matrix3x3,
): { kept: { x: number; y: number }[]; replaced: { x: number; y: number }[] } | null {
  const clip = getMirrorClipLine(points[0], points[1], side);
  if (!clip) return null;
  const a = transformPointSafe(points[0], m);
  const b = transformPointSafe(points[1], m);
  // A point just inside the kept side (the clip normal points into it), to tell which screen side.
  const k = transformPointSafe({ x: clip.ax + clip.nx * 10, y: clip.ay + clip.ny * 10 }, m);
  if (!a || !b || !k) return null;
  let ux = b.x - a.x, uy = b.y - a.y;
  const len = Math.hypot(ux, uy);
  if (len < 1e-6) return null;
  ux /= len; uy /= len;
  let vx = -uy, vy = ux;
  if ((k.x - a.x) * vx + (k.y - a.y) * vy < 0) { vx = -vx; vy = -vy; }
  const L = 1e5;
  const half = (sx: number, sy: number) => [
    { x: a.x - ux * L, y: a.y - uy * L },
    { x: a.x + ux * L, y: a.y + uy * L },
    { x: a.x + ux * L + sx * L, y: a.y + uy * L + sy * L },
    { x: a.x - ux * L + sx * L, y: a.y - uy * L + sy * L },
  ];
  return { kept: half(vx, vy), replaced: half(-vx, -vy) };
}

const TEXT_LOLLIPOP_LENGTH = 28;

/** Which drafted text is being typed into on the pattern (its SVG text is hidden meanwhile). */
export const draftingTextEditState = { index: -1 };

/**
 * The segment of the selected drafted line whose control points are showing: the one last
 * pulled into a curve or tapped. (Only one at a time, so a line with many curves stays tidy.)
 */
export const draftingSegmentState = { line: -1, segment: -1 };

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
