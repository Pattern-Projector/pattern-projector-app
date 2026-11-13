import { ProjectSettings, Line, Matrix3x3, transformPoint, transformPointSafe, mmul, getPatternToMatMatrix, getPerspectiveMatrix, getZoomedOutView } from "@/views/project/engine";
import { getMirrorClipLine } from "@/views/project/webgl-renderer";
import { t } from "@/lib/i18n";
import { ICONS } from "@/lib/icon-data";

const MIRROR_BUTTON_OFFSET = 30;
const MIRROR_BUTTON_RADIUS = 13;
const MIRROR_ICON_SIZE = 18;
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

/** How a button's arc arrow is drawn: which way it turns and how far it's rotated (degrees). */
export function getMirrorSideIcon(ux: number, uy: number): { glyph: "mirror_side_left" | "mirror_side_right"; rotation: number } {
  // The arrow points along (ux, uy), across the line. Unturned, mirror_side_right points right and
  // mirror_side_left points left, both arcing up; pick the one (and turn) whose arc stays nearest
  // to up on screen, so the pair on either side of a line arc the same way, like a fold.
  const phi = Math.atan2(uy, ux);
  const right = { glyph: "mirror_side_right" as const, rotation: phi, bow: { x: Math.sin(phi), y: -Math.cos(phi) } };
  const left = { glyph: "mirror_side_left" as const, rotation: phi + Math.PI, bow: { x: -Math.sin(phi), y: Math.cos(phi) } };
  const eps = 1e-6;
  const pick = Math.abs(right.bow.y - left.bow.y) > eps
    ? (right.bow.y < left.bow.y ? right : left)
    : (right.bow.x >= left.bow.x ? right : left);
  return { glyph: pick.glyph, rotation: (pick.rotation * 180) / Math.PI };
}

function renderMirrorSideButton(
  b: { side: "left" | "right"; x: number; y: number; ux: number; uy: number },
  active: boolean
): string {
  // An arc arrow over toward the line: "fold this side over".
  const { glyph, rotation } = getMirrorSideIcon(b.ux, b.uy);
  const [, body] = ICONS[glyph];
  const scale = MIRROR_ICON_SIZE / 256;
  // The arc's middle in the 256 grid (the glyphs aren't centred on it).
  const cx = glyph === "mirror_side_left" ? 124 : 132;
  const title = escapeAttr(active ? t("Project.turnOffMirror") : t("Guideline.mirrorSide"));
  return `<g class="mirror-side-btn ${active ? "active" : ""}" data-mirror-side="${b.side}" role="button" aria-label="${title}">` +
    `<title>${title}</title>` +
    `<circle class="mirror-side-hit" cx="${b.x}" cy="${b.y}" r="${MIRROR_BUTTON_HIT_RADIUS}" />` +
    `<circle class="mirror-side-circle" cx="${b.x}" cy="${b.y}" r="${MIRROR_BUTTON_RADIUS}" />` +
    `<g class="mirror-side-icon" data-icon="${glyph}" transform="translate(${b.x} ${b.y}) rotate(${rotation}) scale(${scale}) translate(${-cx} -136)">${body}</g>` +
    `</g>`;
}

interface GuidelineContext {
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
    // Same overview as the pattern: rotated and flipped as on the mat.
    combinedMatrix = getZoomedOutView(settings, ctx.workspaceRect, ctx.totalW, ctx.totalH).matrix;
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
    // Only the guideline tool shows a selection: another tool leaves the line unselected.
    const isSelected = settings.showGuideline && index === settings.selectedLineIndex;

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

      // Length and angle are editable boxes beside the arrow end (src/components/measure-inputs).

      // Mirror buttons on each side of the line. (Not gated on isDrawing: that flag is set when a
      // line is drawn or dragged but never cleared, so it would hide them for good.)
      if (settings.showGuideline && !settings.isZoomedOut) {
        getMirrorSideButtons(line, combinedMatrix).forEach((b) => {
          const active = !!settings.isMirroring && settings.mirroredLineIndex === index && (settings.mirrorSide || "left") === b.side;
          paths += renderMirrorSideButton(b, active);
        });
      }
    }
  });

  return { display: "block", innerHTML: paths };
}

/** Text that's safe inside a double-quoted attribute or an element of an SVG string. */
function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
