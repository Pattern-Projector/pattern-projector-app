export interface RotateCursorInfo {
  svg: string;
  hotX: number;
  hotY: number;
  width: number;
  height: number;
}

/**
 * Generates an SVG cursor for rotation interactions.
 * Features a circular dual-arrow icon with a white contrast stroke
 * and dark inner stroke for high visibility on all canvas backgrounds.
 */
export function getRotateCursorSvg(): RotateCursorInfo {
  const width = 24;
  const height = 24;
  const hotX = 12;
  const hotY = 12;

  const shadowColor = "#ffffff";
  const strokeColor = "#111827";

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none">
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" stroke="${shadowColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M8 16H3v5" stroke="${shadowColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" stroke="${shadowColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M21 3v5h-5" stroke="${shadowColor}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M8 16H3v5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M21 3v5h-5" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `.replace(/\s+/g, " ").trim();

  return { svg, hotX, hotY, width, height };
}

export function getRotateCursor(): string {
  const info = getRotateCursorSvg();
  const encoded = encodeURIComponent(info.svg);
  return `url("data:image/svg+xml,${encoded}") ${info.hotX} ${info.hotY}, crosshair`;
}
