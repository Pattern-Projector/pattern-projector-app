import { EDIT_ANNOTATION_COLOR } from "./engine/state";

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
 * @param stampSize The symbol's base size in project units (defaults to 20)
 * @param zoom The current canvas zoom scale (defaults to 1)
 */
export function getSymbolCursorSvg(
  icon: string,
  stampSize: number = 20,
  zoom: number = 1
): SymbolCursorInfo {
  const effectiveIcon = icon && icon !== "svg-custom" ? icon : "svg-buttonhole";
  const size = Math.max(1, stampSize || 20);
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
    const r = Math.max(2, Math.round((screenSize * 0.7) / 2));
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
    const r = Math.max(2, Math.round((screenSize * 0.76) / 2));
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
    // Circle with plus
    const r = Math.max(2, Math.round((screenSize * 0.76) / 2));
    const pad = 4;
    width = r * 2 + pad * 2;
    height = r * 2 + pad * 2;
    const cx = Math.round(width / 2);
    const cy = Math.round(height / 2);
    const sw = Math.max(1.5, Math.min(4, Math.round(screenSize * 0.08)));
    const bsw = sw + 2;
    const pr = Math.round(r * 0.55);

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
    const R = Math.max(3, Math.round((screenSize * 0.8) / 2));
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
    const r = Math.max(2, Math.round((screenSize * 0.76) / 2));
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

  const hotX = Math.round(width / 2);
  const hotY = Math.round(height / 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`.replace(/\s+/g, " ").trim();

  return { svg, hotX, hotY, width, height };
}

export function getSymbolCursor(
  icon: string,
  stampSize: number = 20,
  zoom: number = 1
): string {
  const info = getSymbolCursorSvg(icon, stampSize, zoom);
  const encoded = encodeURIComponent(info.svg);
  return `url("data:image/svg+xml,${encoded}") ${info.hotX} ${info.hotY}, crosshair`;
}
