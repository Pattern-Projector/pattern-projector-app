/**
 * Straight lines on screen drawn with WebGL: the calibration grid's (thousands of them while a
 * corner's dragged, quicker on the GPU than as SVG). Shared by the grid's own canvas and the photo
 * import's.
 */
import type { ScreenLine } from "./canvas-utils";

/** A shader program; `a_pos` is always attribute 0. */
export function linkProgram(gl: WebGLRenderingContext, vsSource: string, fsSource: string): WebGLProgram {
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    return shader;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vsSource));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fsSource));
  gl.bindAttribLocation(program, 0, "a_pos");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "program");
  return program;
}

/** A colour ("#rgb", "#rrggbb", "rgb(…)" or "rgba(…)") as 0–1 red, green, blue and alpha; black otherwise. */
export function parseColor(color: string): [number, number, number, number] {
  const c = color.trim();
  const rgb = c.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i);
  if (rgb) {
    const a = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    return [+rgb[1] / 255, +rgb[2] / 255, +rgb[3] / 255, a];
  }
  let hex = c.replace(/^#/, "");
  if (hex.length === 3) hex = hex.replace(/./g, (d) => d + d);
  const n = /^[0-9a-f]{6}$/i.test(hex) ? parseInt(hex, 16) : 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}

// Lines as triangles in device pixels, in premultiplied colour.
const LINE_VS = `
attribute vec2 a_pos;
attribute vec4 a_color;
uniform vec2 u_size;
varying vec4 v_color;
void main() {
  v_color = a_color;
  gl_Position = vec4(a_pos.x / u_size.x * 2.0 - 1.0, 1.0 - a_pos.y / u_size.y * 2.0, 0.0, 1.0);
}
`;
const LINE_FS = `
precision mediump float;
varying vec4 v_color;
void main() { gl_FragColor = v_color; }
`;

/** Draws lines into whatever's bound (the screen), blended over what's there. */
export class GLLines {
  private program: WebGLProgram;
  private buffer: WebGLBuffer;
  private colorLoc: number;

  constructor(private gl: WebGLRenderingContext) {
    this.program = linkProgram(gl, LINE_VS, LINE_FS);
    this.buffer = gl.createBuffer()!;
    this.colorLoc = gl.getAttribLocation(this.program, "a_color");
  }

  /** Lines in CSS pixels, on a canvas of `dpr` device pixels to each. */
  draw(lines: ScreenLine[], dpr: number) {
    if (!lines.length) return;
    const gl = this.gl;
    const data = new Float32Array(lines.length * 6 * 6);
    let o = 0;
    for (const l of lines) {
      const x1 = l.x1 * dpr, y1 = l.y1 * dpr, x2 = l.x2 * dpr, y2 = l.y2 * dpr;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const half = (l.width * dpr) / 2;
      const nx = (-(y2 - y1) / len) * half;
      const ny = ((x2 - x1) / len) * half;
      const [r, g, b, alpha] = parseColor(l.color);
      const a = l.opacity * alpha;
      for (const [x, y] of [[x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x2 + nx, y2 + ny], [x2 + nx, y2 + ny], [x1 - nx, y1 - ny], [x2 - nx, y2 - ny]]) {
        data.set([x, y, r * a, g * a, b * a, a], o);
        o += 6;
      }
    }
    gl.useProgram(this.program);
    gl.uniform2f(gl.getUniformLocation(this.program, "u_size"), gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(this.colorLoc);
    gl.vertexAttribPointer(this.colorLoc, 4, gl.FLOAT, false, 24, 8);
    gl.drawArrays(gl.TRIANGLES, 0, lines.length * 6);
    gl.disableVertexAttribArray(this.colorLoc);
  }
}
