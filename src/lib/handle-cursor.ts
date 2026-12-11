interface CursorSvgInfo {
  svg: string;
  hotX: number;
  hotY: number;
  width: number;
  height: number;
}

const CURSOR_SIZE = 24;
const CURSOR_HOTSPOT = 12;
const SHADOW_COLOR = "#ffffff";
const STROKE_COLOR = "#111827";

function wrapCursorSvg(body: string): CursorSvgInfo {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${CURSOR_SIZE}" height="${CURSOR_SIZE}" viewBox="0 0 ${CURSOR_SIZE} ${CURSOR_SIZE}" fill="none">
      ${body}
    </svg>
  `.replace(/\s+/g, " ").trim();
  return { svg, hotX: CURSOR_HOTSPOT, hotY: CURSOR_HOTSPOT, width: CURSOR_SIZE, height: CURSOR_SIZE };
}

function formatCssCursor(info: CursorSvgInfo, fallback: string): string {
  const encoded = encodeURIComponent(info.svg);
  return `url("data:image/svg+xml,${encoded}") ${info.hotX} ${info.hotY}, ${fallback}`;
}

/**
 * Generates an SVG cursor for rotation interactions, matching the curved-arc
 * handle icon with a white contrast outline and dark inner stroke.
 */
export function getRotateCursorSvg(): CursorSvgInfo {
  // Matches drawSelectionBox's rotate mark: arc from -150deg through 60deg to -30deg (r=6, center=12,12)
  // plus filled arrowhead at (-30deg) pointing counter-clockwise.
  const arc = "M 6.8 9 A 6 6 0 1 0 17.2 9";
  const head = "M 15.45 5.97 L 19.8 7.5 L 14.6 10.5 Z";
  return wrapCursorSvg(`
    <path d="${arc}" stroke="${SHADOW_COLOR}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${head}" fill="${SHADOW_COLOR}" stroke="${SHADOW_COLOR}" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="${arc}" stroke="${STROKE_COLOR}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="${head}" fill="${STROKE_COLOR}"/>
  `);
}

export function getRotateCursor(): string {
  return formatCssCursor(getRotateCursorSvg(), "crosshair");
}

/**
 * Generates an SVG cursor for move-handle interactions, matching the four-way
 * arrow handle icon.
 */
export function getMoveCursorSvg(): CursorSvgInfo {
  const lines = "M 6 12 H 18 M 12 6 V 18";
  const heads = [
    "M 12 3 L 9.5 6.5 L 14.5 6.5 Z",
    "M 21 12 L 17.5 9.5 L 17.5 14.5 Z",
    "M 12 21 L 9.5 17.5 L 14.5 17.5 Z",
    "M 3 12 L 6.5 9.5 L 6.5 14.5 Z",
  ].join(" ");
  return wrapCursorSvg(`
    <path d="${lines}" stroke="${SHADOW_COLOR}" stroke-width="4" stroke-linecap="round"/>
    <path d="${heads}" fill="${SHADOW_COLOR}" stroke="${SHADOW_COLOR}" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="${lines}" stroke="${STROKE_COLOR}" stroke-width="2" stroke-linecap="round"/>
    <path d="${heads}" fill="${STROKE_COLOR}"/>
  `);
}

export function getMoveCursor(): string {
  return formatCssCursor(getMoveCursorSvg(), "move");
}

/**
 * Generates an SVG cursor for top-right resize-handle interactions, matching the
 * diagonal two-way "/" arrow handle icon.
 */
export function getResizeCursorSvg(): CursorSvgInfo {
  const line = "M 7 17 L 17 7";
  const heads = [
    "M 19.5 4.5 L 14.5 5.5 L 18.5 9.5 Z",
    "M 4.5 19.5 L 9.5 18.5 L 5.5 14.5 Z",
  ].join(" ");
  return wrapCursorSvg(`
    <path d="${line}" stroke="${SHADOW_COLOR}" stroke-width="4" stroke-linecap="round"/>
    <path d="${heads}" fill="${SHADOW_COLOR}" stroke="${SHADOW_COLOR}" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="${line}" stroke="${STROKE_COLOR}" stroke-width="2" stroke-linecap="round"/>
    <path d="${heads}" fill="${STROKE_COLOR}"/>
  `);
}

export function getResizeCursor(): string {
  return formatCssCursor(getResizeCursorSvg(), "nesw-resize");
}
