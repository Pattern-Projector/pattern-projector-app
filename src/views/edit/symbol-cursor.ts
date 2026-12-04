import { DEFAULT_STAMP_SIZE, EDIT_ANNOTATION_COLOR } from "./engine/state";

/**
 * How big the symbols' marks are drawn, as a share of the symbol's size. Shared by the stamp and
 * the cursor that shows it, so they're the same size.
 */
export const SYMBOL_INK = {
  /** A circle's width (the circle, and the circle with a cross). */
  circle: 800 / 960,
  /** A cross's width. */
  cross: 526 / 960,
  /** A star's outer radius. */
  starRadius: 0.375,
};

/**
 * The size a stamp is, from how big it's drawn (its width, in pattern units), so scaling one
 * sets the size the next is placed at. Each mark is a share of its size wide (the buttonhole 0.8).
 */
export function stampSizeFromWidth(icon: string, width: number): number {
  if (icon === "svg-buttonhole") return width / 0.8;
  if (icon === "add_circle" || icon === "radio_button_unchecked") return width / SYMBOL_INK.circle;
  if (icon === "close") return width / SYMBOL_INK.cross;
  // A star is as wide as its two side points are apart.
  if (icon === "star") return width / (2 * SYMBOL_INK.starRadius * Math.cos(Math.PI / 10));
  return width;
}

interface SymbolCursorInfo {
  svg: string;
  hotX: number;
  hotY: number;
  width: number;
  height: number;
}

/**
 * Generates an SVG cursor for the given symbol, matching its placement size on screen.
 *
 * @param icon The symbol icon name (e.g. "svg-buttonhole", "close", "radio_button_unchecked", "add_circle", "star")
 * @param stampSize The symbol's base size in project units
 * @param zoom The current canvas zoom scale (defaults to 1)
 * @param rotation Which way round the symbol will be placed, in degrees clockwise (defaults to 0)
 */
export function getSymbolCursorSvg(
  icon: string,
  stampSize: number = DEFAULT_STAMP_SIZE,
  zoom: number = 1,
  rotation: number = 0
): SymbolCursorInfo {
  const effectiveIcon = icon && icon !== "svg-custom" ? icon : "svg-buttonhole";
  const size = Math.max(1, stampSize || DEFAULT_STAMP_SIZE);
  const z = Math.max(0.01, zoom || 1);
  const rawScreenSize = size * z;
  // Browser CSS cursors clamp/fail if dimension exceeds 128x128. Clamp to [8, 128] for safe CSS cursor rendering.
  const screenSize = Math.min(128, Math.max(8, Math.round(rawScreenSize)));
  const color = EDIT_ANNOTATION_COLOR;
  const shadowColor = "rgba(255, 255, 255, 0.85)";

  let body = "";
  let width = screenSize;
  let height = screenSize;

  if (effectiveIcon === "svg-buttonhole") {
    // In gestures.ts:
    // halfLen = size * 0.4 -> total line length = size * 0.8
    // halfCap = halfLen * 0.5 = size * 0.2 -> cap height = size * 0.4
    const hl = Math.max(2, Math.round(screenSize * 0.4));
    const hc = Math.max(1, Math.round(hl * 0.5));
    const pad = 4;
    width = hl * 2 + pad * 2;
    height = hc * 2 + pad * 2;
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    const sw = 1.5;
    const bsw = 3.5;

    body = `
      <line x1="${cx - hl}" y1="${cy}" x2="${cx + hl}" y2="${cy}" stroke="${shadowColor}" stroke-width="${bsw}" stroke-linecap="round" />
      <line x1="${cx - hl}" y1="${cy - hc}" x2="${cx - hl}" y2="${cy + hc}" stroke="${shadowColor}" stroke-width="${bsw}" stroke-linecap="round" />
      <line x1="${cx + hl}" y1="${cy - hc}" x2="${cx + hl}" y2="${cy + hc}" stroke="${shadowColor}" stroke-width="${bsw}" stroke-linecap="round" />
      <line x1="${cx - hl}" y1="${cy}" x2="${cx + hl}" y2="${cy}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />
      <line x1="${cx - hl}" y1="${cy - hc}" x2="${cx - hl}" y2="${cy + hc}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />
      <line x1="${cx + hl}" y1="${cy - hc}" x2="${cx + hl}" y2="${cy + hc}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />
    `;
  } else if (effectiveIcon === "close") {
    // Cross ("X")
    const r = Math.max(2, Math.round((screenSize * SYMBOL_INK.cross) / 2));
    const pad = 4;
    width = r * 2 + pad * 2;
    height = r * 2 + pad * 2;
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    const sw = Math.max(1.5, Math.min(4, Math.round(screenSize * 0.09)));
    const bsw = sw + 2;

    body = `
      <line x1="${cx - r}" y1="${cy - r}" x2="${cx + r}" y2="${cy + r}" stroke="${shadowColor}" stroke-width="${bsw}" stroke-linecap="round" />
      <line x1="${cx - r}" y1="${cy + r}" x2="${cx + r}" y2="${cy - r}" stroke="${shadowColor}" stroke-width="${bsw}" stroke-linecap="round" />
      <line x1="${cx - r}" y1="${cy - r}" x2="${cx + r}" y2="${cy + r}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />
      <line x1="${cx - r}" y1="${cy + r}" x2="${cx + r}" y2="${cy - r}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />
    `;
  } else if (effectiveIcon === "radio_button_unchecked") {
    // Circle outline
    const r = Math.max(2, Math.round((screenSize * SYMBOL_INK.circle) / 2));
    const pad = 4;
    width = r * 2 + pad * 2;
    height = r * 2 + pad * 2;
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    const sw = Math.max(1.5, Math.min(4, Math.round(screenSize * 0.08)));
    const bsw = sw + 2;

    body = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${shadowColor}" stroke-width="${bsw}" />
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="${sw}" />
    `;
  } else if (effectiveIcon === "add_circle") {
    // Circle with a plus across it
    const r = Math.max(2, Math.round((screenSize * SYMBOL_INK.circle) / 2));
    const pad = 4;
    width = r * 2 + pad * 2;
    height = r * 2 + pad * 2;
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    const sw = Math.max(1.5, Math.min(4, Math.round(screenSize * 0.08)));
    const bsw = sw + 2;
    // The plus runs out to the edge of the circle.
    const pr = r;

    body = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${shadowColor}" stroke-width="${bsw}" />
      <line x1="${cx - pr}" y1="${cy}" x2="${cx + pr}" y2="${cy}" stroke="${shadowColor}" stroke-width="${bsw}" stroke-linecap="round" />
      <line x1="${cx}" y1="${cy - pr}" x2="${cx}" y2="${cy + pr}" stroke="${shadowColor}" stroke-width="${bsw}" stroke-linecap="round" />
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="${sw}" />
      <line x1="${cx - pr}" y1="${cy}" x2="${cx + pr}" y2="${cy}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />
      <line x1="${cx}" y1="${cy - pr}" x2="${cx}" y2="${cy + pr}" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" />
    `;
  } else if (effectiveIcon === "star") {
    // 5-pointed star
    const R = Math.max(3, Math.round(screenSize * SYMBOL_INK.starRadius));
    const r = Math.round(R * 0.42);
    const pad = 4;
    width = R * 2 + pad * 2;
    height = R * 2 + pad * 2;
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);

    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < 10; i++) {
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? R : r;
      pts.push({
        x: Math.round((cx + rad * Math.cos(angle)) * 10) / 10,
        y: Math.round((cy + rad * Math.sin(angle)) * 10) / 10,
      });
    }
    const pointsStr = pts.map((p) => `${p.x},${p.y}`).join(" ");

    body = `
      <polygon points="${pointsStr}" fill="${color}" stroke="${shadowColor}" stroke-width="2" stroke-linejoin="round" />
    `;
  } else {
    // Fallback: circle outline with center dot
    const r = Math.max(2, Math.round((screenSize * SYMBOL_INK.circle) / 2));
    const pad = 4;
    width = r * 2 + pad * 2;
    height = r * 2 + pad * 2;
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    body = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="2" />
      <circle cx="${cx}" cy="${cy}" r="2" fill="${color}" />
    `;
  }

  // Turned the way it will be placed, on a square big enough for it at any angle.
  if (rotation % 360 !== 0) {
    const side = Math.ceil(Math.hypot(width, height));
    const dx = Math.round((side - width) / 2);
    const dy = Math.round((side - height) / 2);
    body = `<g transform="rotate(${rotation} ${side / 2} ${side / 2}) translate(${dx} ${dy})">${body}</g>`;
    width = side;
    height = side;
  }

  const hotX = Math.round(width / 2);
  const hotY = Math.round(height / 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`.replace(/\s+/g, " ").trim();

  return { svg, hotX, hotY, width, height };
}

export function getSymbolCursor(
  icon: string,
  stampSize: number = DEFAULT_STAMP_SIZE,
  zoom: number = 1,
  rotation: number = 0
): string {
  const info = getSymbolCursorSvg(icon, stampSize, zoom, rotation);
  const encoded = encodeURIComponent(info.svg);
  return `url("data:image/svg+xml,${encoded}") ${info.hotX} ${info.hotY}, crosshair`;
}

/**
 * The cursor for the notch tool: a notch (a narrow triangle, its base on the line and its point
 * going in) the size it will be placed, with a small cross where its base will go.
 */
export function getNotchCursor(zoom: number = 1, notchLength: number = 28, notchWidth: number = 12): string {
  const z = Math.max(0.01, zoom || 1);
  const len = Math.min(48, Math.max(10, Math.round(notchLength * z)));
  const half = Math.min(20, Math.max(3, Math.round((notchWidth * z) / 2)));
  const pad = 5;
  const arm = 5;
  const width = Math.max(half, arm) * 2 + pad * 2;
  const height = len + arm + pad * 2;
  const cx = Math.round(width / 2);
  const cy = pad + arm;
  const tri = `${cx - half},${cy} ${cx + half},${cy} ${cx},${cy + len}`;
  const cross = (stroke: string, w: number) =>
    `<line x1="${cx - arm}" y1="${cy}" x2="${cx + arm}" y2="${cy}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" />` +
    `<line x1="${cx}" y1="${cy - arm}" x2="${cx}" y2="${cy + arm}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" />`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<polygon points="${tri}" fill="${EDIT_ANNOTATION_COLOR}" stroke="rgba(255, 255, 255, 0.85)" stroke-width="2" stroke-linejoin="round" />` +
    cross("rgba(255, 255, 255, 0.85)", 3.5) +
    cross(EDIT_ANNOTATION_COLOR, 1.5) +
    `</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${cx} ${cy}, crosshair`;
}
