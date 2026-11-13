/**
 * The photo import's drawing, on the GPU, in one canvas: the photo under the calibration grid's
 * lines, then the straightened and cleaned-up photo to zoom round. Straightening and the clean
 * background are done here too, so they're quick on a phone; Save reads the pixels back.
 *
 * Pictures made here (straightened, cleaned) are kept top row first: row y is at gl_FragCoord.y,
 * so they read back the right way up.
 */
import { mmul, type Matrix3x3, type ScreenLine } from "./canvas-utils";
import { canvasScale, enhanceInPixels, type ImageEnhanceSettings, type UnwarpPlan } from "./image-unwarp";

/** A rectangle in CSS pixels (on screen) or in pixels (of a picture). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A picture drawn on the GPU, and the framebuffer that draws into it. */
interface Target {
  tex: WebGLTexture;
  fb: WebGLFramebuffer;
  w: number;
  h: number;
}

type TargetName = "straight" | "a" | "b" | "small" | "smallTmp";

type Uniforms = Record<string, number | number[] | WebGLTexture>;

// One triangle that covers the whole target; the fragment shaders work from gl_FragCoord.
const COVER_VS = `
attribute vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

// Draws a picture through a perspective map from gl_FragCoord to the picture's 0–1 coordinates.
// Only the part u_part (left, top, right, bottom) shows. Outside it, and under see-through parts of
// the picture, is u_back (white for the straightened photo, nothing on screen).
const WARP_FS = `
precision highp float;
uniform sampler2D u_tex;
uniform mat3 u_map;
uniform vec4 u_back;
uniform vec4 u_part;
void main() {
  vec3 h = u_map * vec3(gl_FragCoord.xy, 1.0);
  vec2 uv = h.xy / (abs(h.z) < 1e-9 ? 1e-9 : h.z);
  vec4 c = texture2D(u_tex, uv);
  bool inside = h.z > 0.0 && all(greaterThanEqual(uv, u_part.xy)) && all(lessThanEqual(uv, u_part.zw));
  gl_FragColor = inside ? c + (1.0 - c.a) * u_back : u_back;
}
`;

// The average of each u_factor × u_factor block, for a smaller copy to blur.
const SHRINK_FS = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_srcSize;
uniform float u_factor;
uniform float u_taps;
void main() {
  vec2 base = (gl_FragCoord.xy - 0.5) * u_factor;
  float stride = u_factor / u_taps;
  vec4 sum = vec4(0.0);
  for (int j = 0; j < 16; j++) {
    if (float(j) >= u_taps) break;
    for (int i = 0; i < 16; i++) {
      if (float(i) >= u_taps) break;
      sum += texture2D(u_tex, (base + (vec2(float(i), float(j)) + 0.5) * stride) / u_srcSize);
    }
  }
  gl_FragColor = sum / (u_taps * u_taps);
}
`;

// A Gaussian blur along u_dir.
const BLUR_FS = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_size;
uniform vec2 u_dir;
uniform float u_sigma;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 d = u_dir / u_size;
  vec4 sum = texture2D(u_tex, uv);
  float total = 1.0;
  float reach = ceil(3.0 * u_sigma);
  for (int i = 1; i <= 32; i++) {
    float x = float(i);
    if (x > reach) break;
    float w = exp(-0.5 * x * x / (u_sigma * u_sigma));
    sum += w * (texture2D(u_tex, uv + d * x) + texture2D(u_tex, uv - d * x));
    total += 2.0 * w;
  }
  gl_FragColor = sum / total;
}
`;

// The darkest pixel within u_reach along u_dir: dark lines spread.
const ERODE_FS = `
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_size;
uniform vec2 u_dir;
uniform float u_reach;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 d = u_dir / u_size;
  vec4 m = texture2D(u_tex, uv);
  for (int i = 1; i <= 64; i++) {
    float x = float(i);
    if (x > u_reach) break;
    m = min(m, min(texture2D(u_tex, uv + d * x), texture2D(u_tex, uv - d * x)));
  }
  gl_FragColor = m;
}
`;

// Divides the photo by its blurred background (shadows and paper colour even out, thin lines
// stay), then adds contrast.
const CLEAN_FS = `
precision highp float;
uniform sampler2D u_tex;
uniform sampler2D u_bg;
uniform vec2 u_size;
uniform vec2 u_bgScale;
uniform float u_slope;
uniform float u_intercept;
float divide(float c, float b) { return c <= 0.0 ? 0.0 : (b <= 0.0 ? 1.0 : min(1.0, c / b)); }
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec3 c = texture2D(u_tex, uv).rgb;
  vec3 b = texture2D(u_bg, uv * u_bgScale).rgb;
  vec3 d = vec3(divide(c.r, b.r), divide(c.g, b.g), divide(c.b, b.b));
  gl_FragColor = vec4(clamp(d * u_slope + u_intercept, 0.0, 1.0), 1.0);
}
`;

// Lines on screen, as triangles in device pixels.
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

/** All of a picture, for u_part. */
const WHOLE = [0, 0, 1, 1];

/** From the photo as turned (0–1) to the photo as imported, a quarter turn at a time. */
function unturn(turns: number): Matrix3x3 {
  let m: Matrix3x3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let i = 0; i < turns % 4; i++) m = mmul([0, 1, 0, -1, 0, 1, 0, 0, 1], m);
  return m;
}

/** From a rectangle to 0–1 across it. */
const intoRect = (r: Rect): Matrix3x3 => [1 / r.w, 0, -r.x / r.w, 0, 1 / r.h, -r.y / r.h, 0, 0, 1];

/** "#rgb" or "#rrggbb" as 0–1 channels; black otherwise. */
function parseHex(color: string): [number, number, number] {
  let hex = color.trim().replace(/^#/, "");
  if (hex.length === 3) hex = hex.replace(/./g, (c) => c + c);
  const n = /^[0-9a-f]{6}$/i.test(hex) ? parseInt(hex, 16) : 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class PhotoGL {
  readonly canvas: HTMLCanvasElement;
  /** The biggest picture this GPU can draw into, a side. */
  readonly maxSide: number;
  /** The photo as uploaded (as imported, not turned), once it's been given. */
  photoSize: { width: number; height: number } | null = null;
  /** Called when the GPU comes back after losing everything (the view draws again). */
  onRestored: (() => void) | null = null;

  private gl: WebGLRenderingContext;
  private readonly gl2: boolean;
  private programs = new Map<string, WebGLProgram>();
  private cover: WebGLBuffer | null = null;
  private lineBuffer: WebGLBuffer | null = null;
  private photo: WebGLTexture | null = null;
  private photoSource: TexImageSource | null = null;
  private targets: Record<TargetName, Target | null> = {
    straight: null, a: null, b: null, small: null, smallTmp: null,
  };
  private result: Target | null = null;
  private straightFor: { plan: UnwarpPlan; turns: number } | null = null;
  private resultKey = "";

  /** A canvas drawn with WebGL, or null where there's no WebGL. */
  static create(): PhotoGL | null {
    const canvas = document.createElement("canvas");
    const options: WebGLContextAttributes = { antialias: true, premultipliedAlpha: true, alpha: true };
    let gl2 = true;
    let gl = canvas.getContext("webgl2", options) as WebGLRenderingContext | null;
    if (!gl || typeof gl.createShader !== "function") {
      gl2 = false;
      gl = canvas.getContext("webgl", options) as WebGLRenderingContext | null;
    }
    if (!gl || typeof gl.createShader !== "function") return null;
    try {
      return new PhotoGL(canvas, gl, gl2);
    } catch (err) {
      console.error("Couldn't start WebGL for the photo", err);
      return null;
    }
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGLRenderingContext, gl2: boolean) {
    this.canvas = canvas;
    this.gl = gl;
    this.gl2 = gl2;
    const limit = Math.min(
      gl.getParameter(gl.MAX_TEXTURE_SIZE),
      gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
      ...(gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array)
    );
    this.maxSide = Math.max(1024, Math.min(8192, limit || 4096));
    this.setUp();
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => {
      this.programs.clear();
      for (const k of Object.keys(this.targets) as TargetName[]) this.targets[k] = null;
      this.photo = null;
      this.result = null;
      this.straightFor = null;
      this.resultKey = "";
      this.setUp();
      if (this.photoSource) this.setPhoto(this.photoSource);
      this.onRestored?.();
    });
  }

  private setUp() {
    const gl = this.gl;
    const sources: Record<string, [string, string]> = {
      warp: [COVER_VS, WARP_FS],
      shrink: [COVER_VS, SHRINK_FS],
      blur: [COVER_VS, BLUR_FS],
      erode: [COVER_VS, ERODE_FS],
      clean: [COVER_VS, CLEAN_FS],
      line: [LINE_VS, LINE_FS],
    };
    for (const [name, [vs, fs]] of Object.entries(sources)) this.programs.set(name, this.link(vs, fs));
    this.cover = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cover);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.lineBuffer = gl.createBuffer();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  }

  private link(vsSource: string, fsSource: string): WebGLProgram {
    const gl = this.gl;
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

  private get lost() {
    return this.gl.isContextLost();
  }

  /** Smooth when shrunk (with mipmaps where WebGL 2 allows them); smooth or square pixels when enlarged. */
  private setFilter(tex: WebGLTexture, mipmaps: boolean, magnify: number) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (mipmaps && this.gl2) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mipmaps && this.gl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magnify);
  }

  private newTexture(): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return tex;
  }

  /** The named picture at this size, made (or made again) if it isn't. */
  private target(name: TargetName, w: number, h: number): Target {
    const gl = this.gl;
    const old = this.targets[name];
    if (old && old.w === w && old.h === h) {
      this.setFilter(old.tex, false, gl.LINEAR);
      return old;
    }
    if (old) {
      gl.deleteTexture(old.tex);
      gl.deleteFramebuffer(old.fb);
    }
    const tex = this.newTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const made = { tex, fb, w, h };
    this.targets[name] = made;
    return made;
  }

  /** Draws one program over a whole target (or the screen, for null). */
  private run(name: string, into: Target | null, uniforms: Uniforms) {
    const gl = this.gl;
    const program = this.programs.get(name)!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, into ? into.fb : null);
    gl.viewport(0, 0, into ? into.w : this.canvas.width, into ? into.h : this.canvas.height);
    gl.useProgram(program);
    let unit = 0;
    for (const [key, value] of Object.entries(uniforms)) {
      const loc = gl.getUniformLocation(program, key);
      if (!loc) continue;
      if (typeof value === "number") gl.uniform1f(loc, value);
      else if (Array.isArray(value)) {
        if (value.length === 9) gl.uniformMatrix3fv(loc, false, [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => value[i]));
        else if (value.length === 4) gl.uniform4fv(loc, value);
        else gl.uniform2fv(loc, value);
      } else {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value);
        gl.uniform1i(loc, unit++);
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cover);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disableVertexAttribArray(1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** The photo, as imported. A big one is shrunk to fit on the GPU. */
  setPhoto(source: TexImageSource) {
    this.photoSource = source;
    if (this.lost) return;
    const gl = this.gl;
    const natW = (source as HTMLImageElement).naturalWidth || (source as ImageBitmap).width;
    const natH = (source as HTMLImageElement).naturalHeight || (source as ImageBitmap).height;
    const k = canvasScale(natW, natH, this.maxSide);
    const w = Math.max(1, Math.floor(natW * k));
    const h = Math.max(1, Math.floor(natH * k));
    let upload = source;
    if (k < 1) {
      const shrunk = document.createElement("canvas");
      shrunk.width = w;
      shrunk.height = h;
      shrunk.getContext("2d")!.drawImage(source as CanvasImageSource, 0, 0, w, h);
      upload = shrunk;
    }
    if (this.photo) gl.deleteTexture(this.photo);
    this.photo = this.newTexture();
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, upload);
    this.setFilter(this.photo, true, gl.LINEAR);
    this.photoSize = { width: w, height: h };
    this.straightFor = null;
    this.resultKey = "";
  }

  /** Straightens the photo (once per plan): the rectangle at its true size, white round it. */
  straighten(plan: UnwarpPlan, turns: number) {
    if (!this.photo || this.lost) return;
    if (this.straightFor?.plan === plan && this.straightFor.turns === turns && this.targets.straight) return;
    const out = this.target("straight", plan.pixelW, plan.pixelH);
    this.gl.disable(this.gl.BLEND);
    this.run("warp", out, { u_tex: this.photo, u_map: mmul(unturn(turns), plan.toPhoto), u_back: [1, 1, 1, 1], u_part: WHOLE });
    this.straightFor = { plan, turns };
    this.resultKey = "";
  }

  /** Cleans up the straightened photo (once per setting). */
  clean(enhance: Partial<ImageEnhanceSettings>, plan: UnwarpPlan) {
    const straight = this.targets.straight;
    if (!straight || this.lost) return;
    const px = enhanceInPixels(enhance, plan);
    const key = JSON.stringify(px);
    if (key === this.resultKey && this.result) return;
    const gl = this.gl;
    gl.disable(gl.BLEND);
    const { w, h } = straight;
    const size = [w, h];
    let current = straight;

    if (px.sigma > 0) {
      // The background is found on a smaller copy: the blur is wide, and the background smooth.
      const factor = Math.min(32, Math.max(1, Math.floor(px.sigma / 4)));
      const sw = Math.ceil(w / factor);
      const sh = Math.ceil(h / factor);
      const small = this.target("small", sw, sh);
      const tmp = this.target("smallTmp", sw, sh);
      this.run("shrink", small, { u_tex: straight.tex, u_srcSize: size, u_factor: factor, u_taps: Math.min(16, Math.max(1, Math.ceil(factor / 2))) });
      const sigma = Math.min(10, px.sigma / factor);
      this.run("blur", tmp, { u_tex: small.tex, u_size: [sw, sh], u_dir: [1, 0], u_sigma: sigma });
      this.run("blur", small, { u_tex: tmp.tex, u_size: [sw, sh], u_dir: [0, 1], u_sigma: sigma });
      const cleaned = this.target("a", w, h);
      this.run("clean", cleaned, {
        u_tex: straight.tex,
        u_bg: small.tex,
        u_size: size,
        u_bgScale: [w / (factor * sw), h / (factor * sh)],
        u_slope: px.slope,
        u_intercept: px.intercept,
      });
      current = cleaned;
    }
    const reach = Math.round(px.erode);
    if (reach > 0) {
      const across = this.target("b", w, h);
      const out = current === this.targets.a ? this.target("straight", w, h) : this.target("a", w, h);
      // The straightened photo is only drawn over when it's been cleaned already: straighten again next time.
      if (out === this.targets.straight) this.straightFor = null;
      this.run("erode", across, { u_tex: current.tex, u_size: size, u_dir: [1, 0], u_reach: Math.min(64, reach) });
      this.run("erode", out, { u_tex: across.tex, u_size: size, u_dir: [0, 1], u_reach: Math.min(64, reach) });
      current = out;
    }
    // Zoomed in, the result shows its own pixels: what will be saved.
    this.setFilter(current.tex, true, gl.NEAREST);
    this.result = current;
    this.resultKey = key;
  }

  /** Sizes the canvas to the space it's in, in CSS pixels. */
  resize(width: number, height: number) {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  /** From the canvas's device pixels (gl_FragCoord, y up) to its CSS pixels (y down). */
  private fromDevice(): Matrix3x3 {
    const dpr = window.devicePixelRatio || 1;
    return [1 / dpr, 0, 0, 0, -1 / dpr, this.canvas.height / dpr, 0, 0, 1];
  }

  private clear() {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Calibrate: the photo (turned) filling `box`, and the grid's lines over it. */
  drawPhoto(box: Rect, turns: number, lines: ScreenLine[]) {
    if (this.lost) return;
    this.clear();
    if (this.photo && box.w > 0 && box.h > 0) {
      const map = mmul(unturn(turns), mmul(intoRect(box), this.fromDevice()));
      this.run("warp", null, { u_tex: this.photo, u_map: map, u_back: [0, 0, 0, 0], u_part: WHOLE });
    }
    this.drawLines(lines);
  }

  /** Enhance: the result (or the part `crop` of it, in its pixels) filling `screen`. */
  drawResult(screen: Rect, crop: Rect | null) {
    if (this.lost) return;
    this.clear();
    const r = this.result;
    if (!r || screen.w <= 0 || screen.h <= 0) return;
    const part = crop ?? { x: 0, y: 0, w: r.w, h: r.h };
    const [left, top, right, bottom] = [part.x / r.w, part.y / r.h, (part.x + part.w) / r.w, (part.y + part.h) / r.h];
    const toTexture: Matrix3x3 = [right - left, 0, left, 0, bottom - top, top, 0, 0, 1];
    const map = mmul(toTexture, mmul(intoRect(screen), this.fromDevice()));
    this.run("warp", null, { u_tex: r.tex, u_map: map, u_back: [0, 0, 0, 0], u_part: [left, top, right, bottom] });
  }

  private drawLines(lines: ScreenLine[]) {
    if (!lines.length) return;
    const gl = this.gl;
    const dpr = window.devicePixelRatio || 1;
    const data = new Float32Array(lines.length * 6 * 6);
    let o = 0;
    for (const l of lines) {
      const x1 = l.x1 * dpr, y1 = l.y1 * dpr, x2 = l.x2 * dpr, y2 = l.y2 * dpr;
      const len = Math.hypot(x2 - x1, y2 - y1) || 1;
      const half = (l.width * dpr) / 2;
      const nx = (-(y2 - y1) / len) * half;
      const ny = ((x2 - x1) / len) * half;
      const [r, g, b] = parseHex(l.color);
      const a = l.opacity;
      for (const [x, y] of [[x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x2 + nx, y2 + ny], [x2 + nx, y2 + ny], [x1 - nx, y1 - ny], [x2 - nx, y2 - ny]]) {
        data.set([x, y, r * a, g * a, b * a, a], o);
        o += 6;
      }
    }
    const program = this.programs.get("line")!;
    gl.useProgram(program);
    gl.uniform2f(gl.getUniformLocation(program, "u_size"), this.canvas.width, this.canvas.height);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const colorLoc = gl.getAttribLocation(program, "a_color");
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(colorLoc);
    gl.vertexAttribPointer(colorLoc, 4, gl.FLOAT, false, 24, 8);
    gl.drawArrays(gl.TRIANGLES, 0, lines.length * 6);
    gl.disableVertexAttribArray(colorLoc);
  }

  /** The result's pixels (or the part `crop` of them) as a JPEG data URL, for saving. */
  toDataUrl(crop: Rect | null): string {
    const r = this.result;
    if (!r || this.lost) throw new Error("Nothing to save");
    const gl = this.gl;
    const part = crop ?? { x: 0, y: 0, w: r.w, h: r.h };
    const pixels = new Uint8Array(part.w * part.h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.fb);
    gl.readPixels(part.x, part.y, part.w, part.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const out = document.createElement("canvas");
    out.width = part.w;
    out.height = part.h;
    out.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), part.w, part.h), 0, 0);
    const url = out.toDataURL("image/jpeg", 0.92);
    out.width = out.height = 0;
    return url;
  }

  /** Lets go of the GPU's memory. */
  dispose() {
    const gl = this.gl;
    if (!this.lost) {
      for (const t of Object.values(this.targets)) {
        if (!t) continue;
        gl.deleteTexture(t.tex);
        gl.deleteFramebuffer(t.fb);
      }
      if (this.photo) gl.deleteTexture(this.photo);
    }
    this.photoSource = null;
    this.onRestored = null;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.remove();
  }
}
