import { GLLines } from "@/lib/gl-lines";
import type { ScreenLine } from "@/lib/canvas-utils";

/**
 * The calibration grid's lines in a WebGL canvas over the grid, so dragging a corner doesn't
 * rebuild thousands of SVG lines. Null where there's no WebGL (the grid keeps them in its SVG).
 */
export function createGridLinesCanvas() {
  const canvas = document.createElement("canvas");
  canvas.className = "calibrate-grid-canvas";
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false }) as WebGLRenderingContext | null;
  if (!gl || typeof gl.createShader !== "function") return null;
  let lines: GLLines;
  try {
    lines = new GLLines(gl);
  } catch (err) {
    console.error("Couldn't draw the grid with WebGL", err);
    return null;
  }
  let last: { lines: ScreenLine[]; width: number; height: number } | null = null;

  const draw = (gridLines: ScreenLine[], width: number, height: number) => {
    last = { lines: gridLines, width, height };
    if (gl.isContextLost()) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    lines.draw(gridLines, dpr);
  };

  // The GPU lost everything (another app needed it): draw again when it's back.
  const onLost = (e: Event) => e.preventDefault();
  const onRestored = () => {
    lines = new GLLines(gl);
    if (last) draw(last.lines, last.width, last.height);
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  return {
    canvas,
    draw,
    destroy: () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    },
  };
}

  /** Colours the SVG gets from CSS (currentColor, var(--…)), as the canvas needs them. */
export function resolveLineColors(lines: ScreenLine[], svg: SVGSVGElement) {
    const resolved = new Map<string, string>();
    const style = () => getComputedStyle(svg);
    const resolve = (c: string) => {
      if (c === "currentColor") return style().color;
      const v = c.match(/^var\((--[\w-]+)\)$/);
      return v ? style().getPropertyValue(v[1]).trim() || style().color : c;
    };
    return lines.map((l) => {
      if (!resolved.has(l.color)) resolved.set(l.color, resolve(l.color));
      return { ...l, color: resolved.get(l.color)! };
    });
  }
