import { ProjectSettings, Line, Matrix3x3, transformPoint, transformPointSafe, mmul, getPatternToMatMatrix, getPerspectiveMatrix, PDF_TO_CSS_UNITS, getFlipAlongLineMatrix } from "@/views/project/engine";
import { getMirrorClipLine } from "@/views/project/webgl-renderer";

const MIRROR_BUTTON_OFFSET = 28;
const MIRROR_BUTTON_RADIUS = 11;
// Larger invisible hit area so the small buttons stay easy to tap.
const MIRROR_BUTTON_HIT_RADIUS = 18;

/**
 * Screen positions for the two "mirror this side" buttons beside a guideline's midpoint.
 * The sides come from the same test the mirror uses (getMirrorClipLine), so each button sits on
 * the half of the pattern it keeps, however the pattern is rotated or flipped on screen.
 */
export function getMirrorSideButtons(
  line: Line,
  matrix: Matrix3x3
): { side: "left" | "right"; x: number; y: number; ux: number; uy: number }[] {
  const clip = getMirrorClipLine(line.points[0], line.points[1], "left");
  if (!clip) return [];
  const mid = {
    x: (line.points[0].x + line.points[1].x) / 2,
    y: (line.points[0].y + line.points[1].y) / 2,
  };
  const m = transformPointSafe(mid, matrix);
  const probe = transformPointSafe({ x: mid.x + clip.nx * 10, y: mid.y + clip.ny * 10 }, matrix);
  if (!m || !probe) return [];
  const len = Math.hypot(probe.x - m.x, probe.y - m.y);
  if (len < 1e-6) return [];
  const dx = (probe.x - m.x) / len;
  const dy = (probe.y - m.y) / len;
  return [
    { side: "left", x: m.x + dx * MIRROR_BUTTON_OFFSET, y: m.y + dy * MIRROR_BUTTON_OFFSET, ux: -dx, uy: -dy },
    { side: "right", x: m.x - dx * MIRROR_BUTTON_OFFSET, y: m.y - dy * MIRROR_BUTTON_OFFSET, ux: dx, uy: dy },
  ];
}

function renderMirrorSideButton(
  b: { side: "left" | "right"; x: number; y: number; ux: number; uy: number },
  active: boolean
): string {
  // An arrow pointing across the line: "fold this side over".
  const px = -b.uy;
  const py = b.ux;
  const tip = { x: b.x + b.ux * 5, y: b.y + b.uy * 5 };
  const l = { x: b.x - b.ux * 3.5 + px * 4.5, y: b.y - b.uy * 3.5 + py * 4.5 };
  const r = { x: b.x - b.ux * 3.5 - px * 4.5, y: b.y - b.uy * 3.5 - py * 4.5 };
  const title = active ? "Turn mirror off" : "Mirror this side over the line";
  return `<g class="mirror-side-btn ${active ? "active" : ""}" data-mirror-side="${b.side}" role="button" aria-label="${title}">` +
    `<title>${title}</title>` +
    `<circle class="mirror-side-hit" cx="${b.x}" cy="${b.y}" r="${MIRROR_BUTTON_HIT_RADIUS}" />` +
    `<circle class="mirror-side-circle" cx="${b.x}" cy="${b.y}" r="${MIRROR_BUTTON_RADIUS}" />` +
    `<polygon class="mirror-side-icon" points="${tip.x},${tip.y} ${l.x},${l.y} ${r.x},${r.y}" />` +
    `</g>`;
}

export interface GuidelineContext {
  isPanning: boolean;
  workspaceRect: { width: number; height: number };
  totalW: number;
  totalH: number;
  isSVG: boolean;
}

export function getTransformedLineAngle(line: Line, settings: ProjectSettings, ctx: GuidelineContext): number {
  
  const U_old = getPatternToMatMatrix(settings, ctx.totalW, ctx.totalH);
  const p0 = transformPoint(line.points[0], U_old);
  const p1 = transformPoint(line.points[1], U_old);

  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  let a = (Math.atan2(-dy, dx) * 180) / Math.PI;
  if (a < 0) a += 360;
  if (a === 360) a = 0;
  return Math.round(a);
}

export function renderGuidelinesOverlay(settings: ProjectSettings, ctx: GuidelineContext): { display: string; innerHTML: string } {
  if (settings.isCalibrating) {
    return { display: "none", innerHTML: "" };
  }
  
  
  let combinedMatrix: Matrix3x3;
  if (settings.isZoomedOut) {
    const patternW_px = ctx.totalW * PDF_TO_CSS_UNITS;
    const patternH_px = ctx.totalH * PDF_TO_CSS_UNITS;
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

  let paths = "";
  settings.lines.forEach((line, index) => {
    const p0 = transformPointSafe(line.points[0], combinedMatrix);
    const p1 = transformPointSafe(line.points[1], combinedMatrix);
    if (!p0 || !p1) return;
    const isSelected = (index === settings.selectedLineIndex);

    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const angle = Math.atan2(dy, dx);
    const flatAngle = angle + Math.PI / 2;

    const arrowEnd = (line.arrowEndIndex !== 0) ? 1 : 0;
    const pArrow = arrowEnd === 1 ? p1 : p0;
    const pFlat = arrowEnd === 1 ? p0 : p1;
    const arrowAngle = arrowEnd === 1 ? angle : angle + Math.PI;

    paths += `<line class="line-hit-target" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" data-line-index="${index}" stroke="rgba(0,0,0,0)" stroke-width="48" style="pointer-events: stroke; cursor: pointer; stroke: rgba(0,0,0,0) !important; stroke-width: 48px !important;" />`;
    paths += `<line class="line-main ${isSelected ? "selected" : ""}" x1="${p0.x}" y1="${p0.y}" x2="${p1.x}" y2="${p1.y}" style="pointer-events: none;" />`;

    if (isSelected) {
      const fx1 = pFlat.x + 16 * Math.cos(flatAngle);
      const fy1 = pFlat.y + 16 * Math.sin(flatAngle);
      const fx2 = pFlat.x - 16 * Math.cos(flatAngle);
      const fy2 = pFlat.y - 16 * Math.sin(flatAngle);
      paths += `<line class="selected" x1="${fx1}" y1="${fy1}" x2="${fx2}" y2="${fy2}" style="stroke-dasharray: none;" />`;

      const ax1 = pArrow.x + 16 * Math.cos(flatAngle);
      const ay1 = pArrow.y + 16 * Math.sin(flatAngle);
      const ax2 = pArrow.x - 16 * Math.cos(flatAngle);
      const ay2 = pArrow.y - 16 * Math.sin(flatAngle);
      paths += `<line class="selected" x1="${ax1}" y1="${ay1}" x2="${ax2}" y2="${ay2}" style="stroke-dasharray: none;" />`;

      const cosA = Math.cos(arrowAngle);
      const sinA = Math.sin(arrowAngle);
      const v0x = pArrow.x;
      const v0y = pArrow.y;
      const v1x = pArrow.x - 16 * cosA - 8 * sinA;
      const v1y = pArrow.y - 16 * sinA + 8 * cosA;
      const v2x = pArrow.x - 16 * cosA + 8 * sinA;
      const v2y = pArrow.y - 16 * sinA - 8 * cosA;
      paths += `<polygon class="arrowhead selected" points="${v0x},${v0y} ${v1x},${v1y} ${v2x},${v2y}" />`;

      paths += `<circle class="handle selected" cx="${p0.x}" cy="${p0.y}" r="24" data-line-index="${index}" data-handle-index="0" style="fill: rgba(0,0,0,0); stroke: rgba(0,0,0,0); pointer-events: all; cursor: pointer;" />`;
      paths += `<circle class="handle selected" cx="${p1.x}" cy="${p1.y}" r="24" data-line-index="${index}" data-handle-index="1" style="fill: rgba(0,0,0,0); stroke: rgba(0,0,0,0); pointer-events: all; cursor: pointer;" />`;

      const text = `${line.distance}${line.unit} ${getTransformedLineAngle(line, settings, ctx)}°`;
      paths += `<text class="guideline-text" x="${pArrow.x}" y="${pArrow.y - 20}" text-anchor="middle">${text}</text>`;

      // Mirror buttons on each side of the line. (Not gated on isDrawing: that flag is set when a
      // line is drawn or dragged but never cleared, so it would hide them for good.)
      if (settings.showGuideline && !settings.isZoomedOut) {
        getMirrorSideButtons(line, combinedMatrix).forEach((b) => {
          const active = !!settings.isMirroring && (settings.mirrorSide || "left") === b.side;
          paths += renderMirrorSideButton(b, active);
        });
      }
    }
  });

  return { display: "block", innerHTML: paths };
}
