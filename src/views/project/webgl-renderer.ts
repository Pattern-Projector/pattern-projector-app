import { setSeamBaseWidths } from "@/lib/seam-strokes";
import type { Matrix3x3, Point } from "@/lib/canvas-utils";
import { onlyPageCss } from "@/lib/svg-pages";
import { PDF_TO_CSS_UNITS } from "@/views/project/engine";

export interface MirrorClipLine {
  ax: number;
  ay: number;
  nx: number;
  ny: number;
}

interface WebGLRenderParams {
  workspaceWidth: number;
  workspaceHeight: number;
  patternWidth: number;
  patternHeight: number;
  matrix: Matrix3x3;
  mirroredMatrix: Matrix3x3 | null;
  clipLine: MirrorClipLine | null;
  /** The page shown, in pattern units (see svg-pages.ts): the rest isn't drawn. Null shows it all. */
  page?: { x: number; y: number; w: number; h: number } | null;
  /** The fabric shown: only its pieces are drawn, wherever they are. Null draws the pattern, without its fabrics. */
  fabric?: string | null;
  /** How far past the pattern's edges to rasterize (pattern units), for pieces that have gone over them. */
  bleed?: number;
  theme: string;
  lineWeight: number;
  visible: boolean;
}

interface TileTexture {
  texture: WebGLTexture;
  /** Its size in pixels, and how many smaller levels it has (see buildMinMipmaps). */
  texW: number;
  texH: number;
  maxLod: number;
  /** Which path is drawn at each pixel (see idColor), once a selection needs it. */
  idTexture?: WebGLTexture | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The graphics context lost again within this long of the last time: drawn as an SVG instead. */
const LOST_AGAIN_MS = 30_000;

const VERTEX_SHADER_SRC = `
  attribute vec2 a_unitPos;
  uniform vec4 u_tileRect;
  uniform vec2 u_resolution;
  uniform vec3 u_mRow0;
  uniform vec3 u_mRow1;
  uniform vec3 u_mRow2;
  varying vec2 v_uv;
  varying vec2 v_patternPos;

  void main() {
    vec2 patternPos = u_tileRect.xy + a_unitPos * u_tileRect.zw;
    v_uv = a_unitPos;
    v_patternPos = patternPos;
    vec3 p = vec3(patternPos, 1.0);
    float X = dot(u_mRow0, p);
    float Y = dot(u_mRow1, p);
    float W = dot(u_mRow2, p);
    gl_Position = vec4(
      (2.0 * X) / u_resolution.x - W,
      W - (2.0 * Y) / u_resolution.y,
      0.0,
      W
    );
  }
`;

/**
 * Reads the pattern texture. With min-pooled mipmaps (WebGL 2), a screen pixel takes a few
 * taps along the direction perspective squeezes the pattern most, each read at the level for
 * the least squeezed direction and blended linearly (between pixels and between levels), so
 * edges stay smooth. The darkest tap wins: a line crossing the pixel is never skipped.
 */
const SAMPLE_FLAT = `
  vec4 samplePattern(vec2 uv) {
    return texture2D(u_texture, uv);
  }
`;
const SAMPLE_MIPMAPPED = `
  uniform vec2 u_texSize;
  uniform float u_maxLod;
  const int MAX_TAPS = 8;
  vec4 samplePattern(vec2 uv) {
    vec2 dx = dFdx(uv * u_texSize);
    vec2 dy = dFdy(uv * u_texSize);
    float lx = length(dx);
    float ly = length(dy);
    float major = max(lx, ly);
    float minor = max(min(lx, ly), 1e-6);
    float taps = clamp(ceil(major / minor), 1.0, float(MAX_TAPS));
    // Each tap covers its share of the long direction, so together they leave no gap.
    float lod = clamp(log2(max(major / taps, 1.0)), 0.0, u_maxLod);
    vec2 step = (lx > ly ? dx : dy) / u_texSize / taps;
    vec4 darkest = vec4(1.0);
    float least = 2.0;
    for (int i = 0; i < MAX_TAPS; i++) {
      if (float(i) >= taps) break;
      vec4 c = textureLod(u_texture, uv + step * (float(i) + 0.5 - taps * 0.5), lod);
      float lum = dot(mix(vec3(1.0), c.rgb, c.a), vec3(0.2126, 0.7152, 0.0722));
      if (lum < least) {
        least = lum;
        darkest = c;
      }
    }
    return darkest;
  }
`;

const fragmentShaderSource = (mipmapped: boolean) => `
  precision highp float;
  varying vec2 v_uv;
  varying vec2 v_patternPos;
  uniform sampler2D u_texture;
  uniform sampler2D u_idTexture;
  uniform sampler2D u_selTexture;
  uniform float u_hasSelection;
  uniform float u_hasRecolor;
  uniform vec3 u_recolorRgb;
  uniform vec3 u_highlightRgb;
  uniform float u_hasClip;
  uniform vec2 u_clipOrigin;
  uniform vec2 u_clipNormal;
  uniform float u_hasPage;
  uniform vec4 u_page;
${mipmapped ? SAMPLE_MIPMAPPED : SAMPLE_FLAT}
  void main() {
    // Read before anything's discarded: the level comes from neighbouring pixels.
    vec4 tex = samplePattern(v_uv);
    if (u_hasClip > 0.5) {
      float d = dot(v_patternPos - u_clipOrigin, u_clipNormal);
      if (d < 0.0) {
        discard;
      }
    }
    if (u_hasPage > 0.5) {
      vec2 inPage = (v_patternPos - u_page.xy) / u_page.zw;
      if (inPage.x < 0.0 || inPage.y < 0.0 || inPage.x > 1.0 || inPage.y > 1.0) {
        discard;
      }
    }
    vec3 c = mix(vec3(1.0), tex.rgb, tex.a);
    c = c * c;
    c = clamp((c - 0.5) * 1.5 + 0.5, 0.0, 1.0);
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));

    // Selection: the ID texture says which path each pixel belongs to, the selection texture
    // whether that path is selected. Changing the selection only updates the small selection
    // texture, so nothing is rasterized again. A colour blended from two IDs at an edge fails
    // the check bits and is left alone.
    bool selected = false;
    if (u_hasSelection > 0.5) {
      vec3 idc = floor(texture2D(u_idTexture, v_uv).rgb * 255.0 + 0.5);
      float hi = floor(idc.b / 64.0);
      float id = idc.r * 1024.0 + idc.g * 4.0 + hi;
      float check = idc.b - hi * 64.0;
      float expected = mod(id * 37.0 + floor(id / 64.0) * 11.0, 64.0);
      if (id > 0.5 && abs(check - expected) < 0.5) {
        vec2 at = vec2((mod(id, 512.0) + 0.5) / 512.0, (floor(id / 512.0) + 0.5) / 512.0);
        selected = texture2D(u_selTexture, at).r > 0.5;
      }
    }

    if (selected) {
      float ink = clamp((1.0 - lum) * 3.0, 0.0, 1.0);
      c = u_hasRecolor > 0.5 ? ink * u_highlightRgb : mix(vec3(1.0), u_highlightRgb, ink);
    } else if (u_hasRecolor > 0.5) {
      c = (1.0 - lum) * u_recolorRgb;
    }
    gl_FragColor = vec4(c, 1.0);
  }
`;

/** A shader in GLSL ES 3.00, for WebGL 2 (which has textureLod and dFdx built in). */
function toGlsl300(src: string, stage: "vertex" | "fragment"): string {
  let out = src.replace(/\bvarying\b/g, stage === "vertex" ? "out" : "in").replace(/\btexture2D\(/g, "texture(");
  if (stage === "vertex") out = out.replace(/\battribute\b/g, "in");
  else out = out.replace("precision highp float;", "precision highp float;\n  out vec4 fragColor;").replace(/\bgl_FragColor\b/g, "fragColor");
  return `#version 300 es\n${out}`;
}

/** Draws the unit square over the whole target, for the pooling pass. */
const POOL_VERTEX_SRC = `#version 300 es
  in vec2 a_pos;
  void main() {
    gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
  }
`;

/**
 * One mipmap level from the one above: each pixel is the darkest of the two by two (three at an
 * odd-sized level's last row or column) it covers, not their average, so thin dark lines stay
 * dark however small the pattern gets, instead of fading to grey.
 */
const POOL_FRAGMENT_SRC = `#version 300 es
  precision highp float;
  precision highp int;
  uniform sampler2D u_src;
  uniform ivec2 u_srcSize;
  out vec4 outColor;
  void main() {
    ivec2 dst = ivec2(gl_FragCoord.xy);
    ivec2 last = u_srcSize - 1;
    int spanX = dst.x * 2 + 2 == last.x ? 3 : 2;
    int spanY = dst.y * 2 + 2 == last.y ? 3 : 2;
    vec3 darkest = vec3(1.0);
    float least = 2.0;
    for (int j = 0; j < 3; j++) {
      if (j >= spanY) break;
      for (int i = 0; i < 3; i++) {
        if (i >= spanX) break;
        // Only the level above can be read here (see buildMinMipmaps).
        vec2 at = (vec2(min(dst * 2 + ivec2(i, j), last)) + 0.5) / vec2(u_srcSize);
        vec4 c = textureLod(u_src, at, 0.0);
        vec3 rgb = mix(vec3(1.0), c.rgb, c.a);
        float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
        if (lum < least) {
          least = lum;
          darkest = rgb;
        }
      }
    }
    outColor = vec4(darkest, 1.0);
  }
`;

/** Room past a page's edge (in pattern units) so strokes right on the edge aren't clipped. */
export function pageStrokeMargin(lineWeight: number): number {
  return Math.min(32, Math.max(4, Math.ceil(lineWeight / 2) + 2));
}

/** How many levels below the full size a w × h texture's mipmaps go. */
export function mipLevelCount(w: number, h: number): number {
  return Math.floor(Math.log2(Math.max(1, w, h)));
}

export function getMirrorClipLine(
  p0: Point,
  p1: Point,
  side: "left" | "right"
): MirrorClipLine | null {
  const scale = PDF_TO_CSS_UNITS;
  let ax = p0.x * scale;
  let ay = p0.y * scale;
  let bx = p1.x * scale;
  let by = p1.y * scale;

  if (ay > by || (ay === by && ax > bx)) {
    const tx = ax; ax = bx; bx = tx;
    const ty = ay; ay = by; by = ty;
  }

  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return null;

  let nx: number;
  let ny: number;
  if (Math.abs(dy) >= Math.abs(dx)) {
    nx = side === "left" ? -dy / len : dy / len;
    ny = side === "left" ? dx / len : -dx / len;
  } else {
    nx = side === "left" ? dy / len : -dy / len;
    ny = side === "left" ? -dx / len : dx / len;
  }

  return { ax, ay, nx, ny };
}

export class WebGLPatternRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private quadBuffer: WebGLBuffer | null = null;
  private tiles: TileTexture[] = [];
  private offscreenCanvas: HTMLCanvasElement | null = null;

  private aUnitPos = -1;
  private uTileRect: WebGLUniformLocation | null = null;
  private uResolution: WebGLUniformLocation | null = null;
  private uMRow0: WebGLUniformLocation | null = null;
  private uMRow1: WebGLUniformLocation | null = null;
  private uMRow2: WebGLUniformLocation | null = null;
  private uTexture: WebGLUniformLocation | null = null;
  private blankTexture: WebGLTexture | null = null;
  private uIdTexture: WebGLUniformLocation | null = null;
  private uSelTexture: WebGLUniformLocation | null = null;
  private uHasSelection: WebGLUniformLocation | null = null;
  private uHasRecolor: WebGLUniformLocation | null = null;
  private uRecolorRgb: WebGLUniformLocation | null = null;
  private uHighlightRgb: WebGLUniformLocation | null = null;
  private uHasClip: WebGLUniformLocation | null = null;
  private uClipOrigin: WebGLUniformLocation | null = null;
  private uClipNormal: WebGLUniformLocation | null = null;
  private uHasPage: WebGLUniformLocation | null = null;
  private uPage: WebGLUniformLocation | null = null;
  private uTexSize: WebGLUniformLocation | null = null;
  private uMaxLod: WebGLUniformLocation | null = null;
  /** Set (WebGL 2 only) when the pattern textures get min-pooled mipmaps. */
  private gl2: WebGL2RenderingContext | null = null;
  private poolProgram: WebGLProgram | null = null;
  private poolPos = -1;
  private uPoolSrc: WebGLUniformLocation | null = null;
  private uPoolSrcSize: WebGLUniformLocation | null = null;
  private poolFramebuffer: WebGLFramebuffer | null = null;

  private observer: MutationObserver | null = null;
  private svgRevision = 1;
  private syncedKey = "";
  private pendingKey = "";
  private currentLoadId = 0;
  private textureReady = false;
  /** The last picture of the pattern couldn't be made: it's shown as an SVG instead. */
  private textureFailed = false;
  private destroyed = false;
  private lastParams: WebGLRenderParams | null = null;

  /**
   * A sharper texture for the part of the pattern that's on screen, drawn over the whole-pattern
   * tiles. The tiles are capped at a few thousand pixels, which for a large pattern (a projector
   * file several metres across) is far below a pixel per screen pixel, so lines come out blurry.
   * Once the view settles, the visible region is rasterized again at screen resolution.
   */
  /** See WebGLRenderParams.bleed. */
  private bleed = 0;
  /** See WebGLRenderParams.fabric. */
  private fabric: string | null = null;
  /** The fabric the textures show. */
  private texturedFabric: string | null = null;
  private detail: (TileTexture & { baseKey: string; pxPerUnit: number; texW: number; texH: number; lineWeight: number }) | null = null;
  private detailPendingKey = "";
  private detailTimer: ReturnType<typeof setTimeout> | null = null;
  private detailLoadId = 0;
  private detailCanvas: HTMLCanvasElement | null = null;
  private baseTexScale = 0;
  private detailViewKey = "";
  private baseLayout: { cols: number; rows: number; tileW: number; tileH: number; rect: { x: number; y: number; w: number; h: number } } | null = null;

  /**
   * Highlighting the selected styles / paths without rasterizing the pattern again: an ID
   * texture per tile (built once per pattern, when a selection first needs it) and a small
   * lookup texture of which IDs are selected.
   */
  private selGroups = new Set<string>();
  private selElements = new Set<string>();
  private selTexture: WebGLTexture | null = null;
  private selFlags = new Uint8Array(SEL_TEX_SIZE * SEL_TEX_SIZE);
  private hasSelection = false;
  private idMaps: IdMaps | null = null;
  private idMapsKey = "";
  private idPendingKey = "";
  private idLoadId = 0;
  private detailIdPendingKey = "";
  /** The Styles / Paths panel is open: keep ID textures ready for picking and highlighting. */
  private idsWanted = false;
  private pickFramebuffer: WebGLFramebuffer | null = null;

  constructor(
    private workspace: HTMLElement,
    private patternLayer: HTMLElement,
    private onReady?: () => void,
    /** Min-pooled mipmaps, so lines stay visible where perspective shrinks the pattern. */
    private options: { minMipmaps?: boolean } = {}
  ) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "webgl-pattern-canvas";
    this.canvas.style.cssText =
      "position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; display: none;";

    this.initGL();

    if (typeof MutationObserver !== "undefined") {
      this.observer = new MutationObserver((mutations) => {
        const hasSvgChange = mutations.some(
          (m) => m.target !== this.patternLayer || m.type === "childList"
        );
        if (!hasSvgChange) return;
        this.svgRevision++;
        if (this.lastParams && this.lastParams.visible) {
          this.syncTextureIfNeeded(
            this.lastParams.patternWidth,
            this.lastParams.patternHeight,
            this.lastParams.lineWeight
          );
        }
      });
      this.observer.observe(this.patternLayer, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
    }

    this.canvas.addEventListener("webglcontextlost", this.handleContextLost, false);
    this.canvas.addEventListener("webglcontextrestored", this.handleContextRestored, false);
  }

  /** When the graphics context was last lost (0: not yet). */
  private lastLostAt = 0;
  /** Lost again soon after the last time: drawn as an SVG from then on. */
  private gaveUp = false;

  private handleContextLost = (e: Event) => {
    const now = performance.now();
    this.gaveUp = this.lastLostAt > 0 && now - this.lastLostAt < LOST_AGAIN_MS;
    this.lastLostAt = now;
    this.forgetGLObjects();
    this.workspace.classList.remove("webgl-ready");
    // Lost again soon after coming back: the phone's short of graphics memory, so the pattern's
    // shown as an SVG instead of trying again and again (Firefox on Android can close the tab).
    // A loss now and then (the app was in the background, the computer slept) is recovered from.
    if (this.gaveUp) {
      this.gl = null;
      this.onReady?.();
      return;
    }
    // Asks for the context back.
    e.preventDefault();
  };

  /**
   * Everything made in the lost context is gone with it: nothing is kept to be drawn with or
   * deleted later, and pictures still loading aren't put into it.
   */
  private forgetGLObjects() {
    this.currentLoadId++;
    this.detailLoadId++;
    this.idLoadId++;
    if (this.detailTimer) clearTimeout(this.detailTimer);
    this.detailTimer = null;
    this.textureReady = false;
    this.syncedKey = "";
    this.pendingKey = "";
    this.tiles = [];
    this.detail = null;
    this.detailPendingKey = "";
    this.detailIdPendingKey = "";
    this.detailViewKey = "";
    this.idMapsKey = "";
    this.idPendingKey = "";
    this.selTexture = null;
    this.blankTexture = null;
    this.pickFramebuffer = null;
    this.poolFramebuffer = null;
    this.poolProgram = null;
    this.gl2 = null;
    this.program = null;
    this.quadBuffer = null;
  }

  private handleContextRestored = () => {
    if (this.destroyed || this.gaveUp) return;
    this.syncedKey = "";
    this.pendingKey = "";
    this.initGL();
    if (this.lastParams) {
      this.render(this.lastParams);
    }
  };

  private initGL() {
    let gl2: WebGL2RenderingContext | null = null;
    try {
      const attrs: WebGLContextAttributes = {
        alpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
      };
      // A canvas keeps the first kind of context it gives, so WebGL 2 is asked for only when
      // it's wanted (for the mipmaps).
      if (this.options.minMipmaps) gl2 = this.canvas.getContext("webgl2", attrs) as WebGL2RenderingContext | null;
      this.gl =
        (gl2 as unknown as WebGLRenderingContext | null) ||
        (this.canvas.getContext("webgl", attrs) as WebGLRenderingContext | null) ||
        (this.canvas.getContext("experimental-webgl", attrs) as WebGLRenderingContext | null);
    } catch {
      this.gl = null;
    }

    const gl = this.gl;
    if (!gl || typeof gl.createShader !== "function") {
      this.gl = null;
      return;
    }

    // WebGL 2 draws with the mipmapped shaders; if they don't build there, the plain ones do.
    const program =
      (gl2 && this.linkProgram(gl, toGlsl300(VERTEX_SHADER_SRC, "vertex"), toGlsl300(fragmentShaderSource(true), "fragment"))) ||
      this.linkProgram(gl, VERTEX_SHADER_SRC, fragmentShaderSource(false));
    if (!program) {
      this.gl = null;
      return;
    }
    this.gl2 = null;
    this.poolProgram = null;
    this.poolFramebuffer = null;
    if (gl2 && gl.getUniformLocation(program, "u_maxLod")) {
      const pool = this.linkProgram(gl, POOL_VERTEX_SRC, POOL_FRAGMENT_SRC);
      if (pool) {
        this.gl2 = gl2;
        this.poolProgram = pool;
        this.poolPos = gl.getAttribLocation(pool, "a_pos");
        this.uPoolSrc = gl.getUniformLocation(pool, "u_src");
        this.uPoolSrcSize = gl.getUniformLocation(pool, "u_srcSize");
      }
    }

    this.program = program;
    this.aUnitPos = gl.getAttribLocation(program, "a_unitPos");
    this.uTileRect = gl.getUniformLocation(program, "u_tileRect");
    this.uResolution = gl.getUniformLocation(program, "u_resolution");
    this.uMRow0 = gl.getUniformLocation(program, "u_mRow0");
    this.uMRow1 = gl.getUniformLocation(program, "u_mRow1");
    this.uMRow2 = gl.getUniformLocation(program, "u_mRow2");
    this.uTexture = gl.getUniformLocation(program, "u_texture");
    this.uIdTexture = gl.getUniformLocation(program, "u_idTexture");
    this.uSelTexture = gl.getUniformLocation(program, "u_selTexture");
    this.uHasSelection = gl.getUniformLocation(program, "u_hasSelection");
    this.uHasRecolor = gl.getUniformLocation(program, "u_hasRecolor");
    this.uRecolorRgb = gl.getUniformLocation(program, "u_recolorRgb");
    this.uHighlightRgb = gl.getUniformLocation(program, "u_highlightRgb");
    this.uHasClip = gl.getUniformLocation(program, "u_hasClip");
    this.uClipOrigin = gl.getUniformLocation(program, "u_clipOrigin");
    this.uClipNormal = gl.getUniformLocation(program, "u_clipNormal");
    this.uHasPage = gl.getUniformLocation(program, "u_hasPage");
    this.uPage = gl.getUniformLocation(program, "u_page");
    this.uTexSize = gl.getUniformLocation(program, "u_texSize");
    this.uMaxLod = gl.getUniformLocation(program, "u_maxLod");

    this.quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]),
      gl.STATIC_DRAW
    );
  }

  private linkProgram(gl: WebGLRenderingContext, vertexSrc: string, fragmentSrc: string): WebGLProgram | null {
    const vs = this.compileShader(gl, gl.VERTEX_SHADER, vertexSrc);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, fragmentSrc);
    const program = vs && fs ? gl.createProgram() : null;
    if (program && vs && fs) {
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
    }
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program && !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  /**
   * Uploads a rasterized part of the pattern (opaque, on white) as a texture, with min-pooled
   * mipmaps when there's WebGL 2.
   */
  private uploadPatternTexture(canvas2d: HTMLCanvasElement): { texture: WebGLTexture; maxLod: number } | null {
    const gl = this.gl;
    const tex = gl?.createTexture();
    if (!gl || !tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas2d);
    return { texture: tex, maxLod: this.buildMinMipmaps(tex, canvas2d.width, canvas2d.height) };
  }

  /**
   * Fills in the texture's mipmap levels on the GPU, each from the one above with the pooling
   * shader (darkest, not average). Returns how many levels there are below the full size.
   *
   * Each level is drawn into a separate scratch texture and then copied into place. Drawing
   * straight into one level while reading another of the same texture is allowed by the spec,
   * but Chromium on some phones (a Mali GPU, for one) refuses the draw as reading and writing the
   * same texture, which left every level empty. The result is checked, and if the last level
   * is still empty there are no levels, so the pattern is drawn from its full size alone.
   */
  private buildMinMipmaps(tex: WebGLTexture, w: number, h: number): number {
    const gl = this.gl2;
    if (!gl || !this.poolProgram) return 0;
    let levels = mipLevelCount(w, h);
    if (levels < 1) return 0;
    const size = (n: number, level: number) => Math.max(1, n >> level);

    const scratch = gl.createTexture();
    if (!scratch) return 0;
    gl.bindTexture(gl.TEXTURE_2D, scratch);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size(w, 1), size(h, 1), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.poolFramebuffer ??= gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.poolFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scratch, 0);
    const canDraw = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    // Every level is defined up front, so the texture is complete whatever happens below.
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (let level = 1; level <= levels; level++) {
      gl.texImage2D(gl.TEXTURE_2D, level, gl.RGBA, size(w, level), size(h, level), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    const problems: string[] = [];
    if (canDraw) {
      gl.useProgram(this.poolProgram);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
      gl.enableVertexAttribArray(this.poolPos);
      gl.vertexAttribPointer(this.poolPos, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(this.uPoolSrc, 0);
      for (let level = 1; level <= levels; level++) {
        // Reading the level above: with a filter that isn't mipmapped, only the range's first
        // level is read, so the range is just that one.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, level - 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, level - 1);
        const levelW = size(w, level);
        const levelH = size(h, level);
        gl.viewport(0, 0, levelW, levelH);
        gl.uniform2i(this.uPoolSrcSize, size(w, level - 1), size(h, level - 1));
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        const drawError = gl.getError();
        if (drawError !== gl.NO_ERROR) problems.push(`draw L${level} error ${drawError}`);
        gl.copyTexSubImage2D(gl.TEXTURE_2D, level, 0, 0, 0, 0, levelW, levelH);
        const copyError = gl.getError();
        if (copyError !== gl.NO_ERROR) problems.push(`copy L${level} error ${copyError}`);
      }
    } else {
      problems.push("scratch framebuffer isn't complete");
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, levels);

    // Is the last level drawn? (Empty means see-through: nothing ever wrote to it.) Anything
    // that can't be checked counts as not drawn.
    let drawn = canDraw && problems.length === 0;
    if (drawn) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, levels);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) {
        const px = new Uint8Array(4);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        drawn = px[3] !== 0;
        if (!drawn) problems.push("the last level is still see-through");
      } else {
        drawn = false;
        problems.push("the last level can't be read back");
      }
    }
    while (gl.getError() !== gl.NO_ERROR) {
      // Anything left over is dropped, so it isn't taken for a later call's.
    }
    if (!drawn) {
      console.warn(`[pp-gl] mip levels not built, drawing from full size only: ${problems.join("; ")}`);
      levels = 0;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
    }

    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteTexture(scratch);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 0 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return levels;
  }

  private compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  public isSupported(): boolean {
    return this.gl !== null && this.program !== null;
  }

  /** Whether a new picture of the pattern is still being made. */
  public isSyncing(): boolean {
    return this.pendingKey !== "";
  }

  /**
   * Whether the pattern is drawn here, or will be once its picture is made or the lost context is
   * back. Its SVG is hidden all that time: on a phone, drawing the whole SVG under the projector's
   * perspective can use up the graphics memory and close the tab (Firefox on Android).
   */
  public drawsPattern(): boolean {
    return !this.destroyed && !this.gaveUp && !this.textureFailed && (this.isSupported() || this.lastLostAt > 0);
  }

  public hasTexture(): boolean {
    return this.isSupported() && this.textureReady && this.tiles.length > 0;
  }

  public isLoadingTexture(): boolean {
    return this.isSupported() && this.pendingKey !== "" && !this.textureReady;
  }

  public invalidateTexture() {
    this.svgRevision++;
  }

  private clearTiles() {
    if (this.gl) {
      for (const t of this.tiles) {
        this.gl.deleteTexture(t.texture);
        if (t.idTexture) this.gl.deleteTexture(t.idTexture);
      }
    }
    this.tiles = [];
    this.idMapsKey = "";
    this.idPendingKey = "";
    this.clearDetail();
  }

  private clearDetail() {
    if (this.detail && this.gl) {
      this.gl.deleteTexture(this.detail.texture);
      if (this.detail.idTexture) this.gl.deleteTexture(this.detail.idTexture);
    }
    this.detail = null;
    this.detailIdPendingKey = "";
  }

  /** Identifies what the textures were rasterized from: the SVG, its size and the line weight. */
  private baseKey(patternW: number, patternH: number, lineWeight: number) {
    return `${this.svgRevision}:${Math.round(patternW)}:${Math.round(patternH)}:${lineWeight}:${this.bleed}:${this.fabric ?? ""}`;
  }

  /** Room past the pattern's edges that's rasterized: for strokes on the edge, or for what's gone over it. */
  private margin(lineWeight: number) {
    return Math.max(pageStrokeMargin(lineWeight), this.bleed);
  }

  /** The pattern SVG as a standalone document sized patternW × patternH, styled for the texture. */
  private buildSvgMarkup(svgEl: SVGSVGElement, patternW: number, patternH: number, lineWeight: number): string | null {
    try {
      return new XMLSerializer().serializeToString(this.buildSvgClone(svgEl, patternW, patternH, lineWeight));
    } catch {
      return null;
    }
  }

  /**
   * The ID version of the pattern: every path filled and stroked in its own colour (see
   * idColor), strokes a little wider than drawn so the edges of a line fall inside its ID,
   * and no anti-aliasing on shapes so colours stay exact. `extraWidth` is in pattern units.
   */
  private buildIdMarkup(svgEl: SVGSVGElement, patternW: number, patternH: number, lineWeight: number, extraWidth: number): { markup: string; maps: IdMaps } | null {
    try {
      const clone = this.buildSvgClone(svgEl, patternW, patternH, lineWeight);
      const maps = applyIdColors(clone, lineWeight + extraWidth);
      return { markup: new XMLSerializer().serializeToString(clone), maps };
    } catch {
      return null;
    }
  }

  private buildSvgClone(svgEl: SVGSVGElement, patternW: number, patternH: number, lineWeight: number): SVGSVGElement {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    setSeamBaseWidths(clone);
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
    clone.setAttribute("overflow", "visible");
    clone.setAttribute("width", String(patternW));
    clone.setAttribute("height", String(patternH));
    if (!clone.getAttribute("viewBox")) {
      clone.setAttribute("viewBox", `0 0 ${patternW} ${patternH}`);
    }

    const erodeRadius = Math.max(0, lineWeight - 1);
    if (erodeRadius > 0) {
      const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
      defs.innerHTML = `<filter id="webgl-image-erode" color-interpolation-filters="sRGB"><feMorphology operator="erode" radius="${erodeRadius}"/></filter>`;
      clone.insertBefore(defs, clone.firstChild);
    }

    const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
    styleEl.textContent = `
      :root, svg {
        --line-weight: ${lineWeight}px;
        color: #000000;
        background-color: #ffffff;
        overflow: visible;
      }
      path:not([data-seam-role], [data-wide-stroke]), line:not([data-seam-role], [data-wide-stroke]) {
        stroke-width: ${lineWeight}px !important;
      }
      [data-seam-role="outer"] {
        stroke-width: var(--base-stroke-width) !important;
      }
      [data-seam-role="mask"] {
        stroke-width: calc(var(--base-stroke-width) - ${2 * lineWeight}px) !important;
      }
      ${erodeRadius > 0 ? "image { filter: url(#webgl-image-erode); }" : ""}
      ${onlyPageCss(":root", this.fabric)}
    `;
    clone.insertBefore(styleEl, clone.firstChild);
    return clone;
  }

  private syncTextureIfNeeded(patternW: number, patternH: number, lineWeight: number) {
    if (!this.isSupported() || this.destroyed) return;
    if (patternW <= 0 || patternH <= 0) return;

    const svgEl = this.patternLayer.querySelector("svg");
    if (!svgEl) {
      this.textureReady = false;
      this.syncedKey = "";
      this.pendingKey = "";
      this.workspace.classList.remove("webgl-ready");
      return;
    }

    const key = this.baseKey(patternW, patternH, lineWeight);
    if (this.syncedKey === key || this.pendingKey === key) {
      return;
    }
    this.pendingKey = key;

    const loadId = ++this.currentLoadId;
    const { fabric } = this;

    const serialized = this.buildSvgMarkup(svgEl, patternW, patternH, lineWeight);
    if (serialized === null) {
      this.pendingKey = "";
      return;
    }

    const gl = this.gl!;
    const pad = this.margin(lineWeight);
    const baseRect = { x: -pad, y: -pad, w: patternW + pad * 2, h: patternH + pad * 2 };
    const constrained = this.isConstrainedDevice();
    const maxGlTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, 4096);
    const singleLimit = Math.min(constrained ? 1536 : 2500, maxGlTex);

    const cols = baseRect.w > singleLimit ? 2 : 1;
    const rows = baseRect.h > singleLimit ? 2 : 1;
    const maxTileDim = constrained
      ? Math.min(cols === 1 && rows === 1 ? 1536 : 1280, maxGlTex)
      : cols === 1 && rows === 1 ? Math.min(3072, maxGlTex) : Math.min(2048, maxGlTex);

    const scale = Math.min(
      constrained ? (cols === 1 && rows === 1 ? 1.25 : 1) : (cols === 1 && rows === 1 ? 2 : 1.5),
      (cols * maxTileDim) / Math.max(baseRect.w, 1),
      (rows * maxTileDim) / Math.max(baseRect.h, 1)
    );

    const tileTexW = Math.max(1, Math.min(maxTileDim, Math.round((baseRect.w * scale) / cols)));
    const tileTexH = Math.max(1, Math.min(maxTileDim, Math.round((baseRect.h * scale) / rows)));

    const blob = new Blob([wrapRegion(serialized, baseRect, cols * tileTexW, rows * tileTexH)], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();

    img.onload = () => {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      if (this.destroyed || loadId !== this.currentLoadId || !this.gl) return;

      this.baseTexScale = scale;
      this.baseLayout = { cols, rows, tileW: tileTexW, tileH: tileTexH, rect: baseRect };

      if (!this.offscreenCanvas) {
        this.offscreenCanvas = document.createElement("canvas");
      }
      const canvas2d = this.offscreenCanvas;
      canvas2d.width = tileTexW;
      canvas2d.height = tileTexH;
      const ctx2d = canvas2d.getContext("2d");
      if (!ctx2d) {
        this.pendingKey = "";
        this.textureFailed = true;
        this.onReady?.();
        return;
      }

      this.clearTiles();
      const newTiles: TileTexture[] = [];

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx2d.fillStyle = "#ffffff";
          ctx2d.fillRect(0, 0, tileTexW, tileTexH);
          ctx2d.drawImage(
            img,
            -c * tileTexW,
            -r * tileTexH,
            cols * tileTexW,
            rows * tileTexH
          );

          const uploaded = this.uploadPatternTexture(canvas2d);
          if (!uploaded) continue;

          newTiles.push({
            texture: uploaded.texture,
            texW: tileTexW,
            texH: tileTexH,
            maxLod: uploaded.maxLod,
            x: baseRect.x + (c * baseRect.w) / cols,
            y: baseRect.y + (r * baseRect.h) / rows,
            w: baseRect.w / cols,
            h: baseRect.h / rows,
          });
        }
      }

      // Release 2D canvas backing memory after uploading to GPU
      canvas2d.width = 1;
      canvas2d.height = 1;

      this.tiles = newTiles;
      this.syncedKey = key;
      this.texturedFabric = fabric;
      this.pendingKey = "";
      this.textureReady = newTiles.length > 0;
      this.textureFailed = !this.textureReady;

      if (!this.textureReady) this.onReady?.();
      if (this.textureReady) {
        this.workspace.classList.add("webgl-ready");
        if (this.lastParams) {
          this.drawFrame(this.lastParams);
          this.detailViewKey = "";
          this.scheduleDetail(this.lastParams);
        }
        this.refreshSelection();
        this.onReady?.();
      }
    };

    img.onerror = () => {
      if (loadId === this.currentLoadId) {
        this.pendingKey = "";
        this.textureFailed = true;
        this.onReady?.();
      }
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    img.src = url;
  }

  public render(params: WebGLRenderParams) {
    this.lastParams = params;
    this.bleed = params.bleed ?? 0;
    this.fabric = params.fabric ?? null;
    if (!this.isSupported() || this.destroyed) return;

    if (!params.visible) {
      if (this.canvas.style.display !== "none") {
        this.canvas.style.display = "none";
      }
      return;
    }

    this.syncTextureIfNeeded(params.patternWidth, params.patternHeight, params.lineWeight);

    if (!this.textureReady || this.tiles.length === 0) {
      return;
    }
    // Another page was picked, and its picture isn't ready: the one before stays up until it is.
    if (this.texturedFabric !== this.fabric && this.pendingKey !== "") return;

    this.drawFrame(params);
    this.scheduleDetail(params);
  }

  private maxDpr() {
    return this.isConstrainedDevice() ? 1.25 : 2;
  }

  /** Re-rasterizes the visible region at screen resolution once the view has been still for a moment. */
  private scheduleDetail(params: WebGLRenderParams) {
    const viewKey = [
      ...params.matrix.map((v) => v.toPrecision(6)),
      params.workspaceWidth, params.workspaceHeight,
      this.baseKey(params.patternWidth, params.patternHeight, params.lineWeight),
    ].join(",");
    // render() runs on every frame update; only a change of view restarts the wait.
    if (viewKey === this.detailViewKey) return;
    this.detailViewKey = viewKey;
    if (this.detailTimer) clearTimeout(this.detailTimer);
    this.detailTimer = setTimeout(() => {
      this.detailTimer = null;
      if (this.lastParams) this.updateDetail(this.lastParams);
    }, 300);
  }

  private updateDetail(params: WebGLRenderParams) {
    const gl = this.gl;
    if (!gl || this.destroyed || !this.textureReady || !params.visible) return;
    const { patternWidth: pw, patternHeight: ph, workspaceWidth: sw, workspaceHeight: sh } = params;
    const baseKey = this.baseKey(pw, ph, params.lineWeight);
    if (this.syncedKey !== baseKey) return;

    const plan = planDetailRegion(params.matrix, pw, ph, sw, sh, params.page, this.margin(params.lineWeight), pageStrokeMargin(params.lineWeight));
    if (!plan) return;

    const constrained = this.isConstrainedDevice();
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, this.maxDpr());
    const maxTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, constrained ? 4096 : 8192);
    const maxPixels = constrained ? 6e6 : 12e6;
    let pxPerUnit = plan.pxPerUnit * dpr;
    pxPerUnit = Math.min(
      pxPerUnit,
      maxTex / plan.w,
      maxTex / plan.h,
      Math.sqrt(maxPixels / (plan.w * plan.h))
    );

    // The whole-pattern tiles are already this sharp: nothing to add.
    const baseRes = this.tiles.length ? this.baseResolution() : 0;
    if (pxPerUnit <= baseRes * 1.1) {
      this.clearDetail();
      return;
    }

    // The current detail texture already covers this view at (nearly) this resolution.
    const d = this.detail;
    if (
      d && d.baseKey === baseKey &&
      d.x <= plan.visX && d.y <= plan.visY &&
      d.x + d.w >= plan.visX + plan.visW && d.y + d.h >= plan.visY + plan.visH &&
      d.pxPerUnit >= pxPerUnit * 0.85 && d.pxPerUnit <= pxPerUnit * 2.5
    ) {
      return;
    }

    const texW = Math.max(1, Math.round(plan.w * pxPerUnit));
    const texH = Math.max(1, Math.round(plan.h * pxPerUnit));
    const key = `${baseKey}|${plan.x.toFixed(1)},${plan.y.toFixed(1)},${plan.w.toFixed(1)},${plan.h.toFixed(1)}|${texW}x${texH}`;
    if (key === this.detailPendingKey) return;

    const svgEl = this.patternLayer.querySelector("svg");
    if (!svgEl) return;
    const inner = this.buildSvgMarkup(svgEl, pw, ph, params.lineWeight);
    if (inner === null) return;
    // An outer SVG whose viewBox is the region, so only that part is rasterized.
    const markup = wrapRegion(inner, plan, texW, texH);
    this.detailPendingKey = key;
    const loadId = ++this.detailLoadId;
    const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    const done = () => {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      if (this.detailPendingKey === key) this.detailPendingKey = "";
    };
    img.onload = () => {
      done();
      const gl = this.gl;
      if (this.destroyed || !gl || loadId !== this.detailLoadId) return;
      if (this.syncedKey !== baseKey) return;
      this.detailCanvas ??= document.createElement("canvas");
      const canvas2d = this.detailCanvas;
      canvas2d.width = texW;
      canvas2d.height = texH;
      const ctx2d = canvas2d.getContext("2d");
      if (!ctx2d) return;
      ctx2d.fillStyle = "#ffffff";
      ctx2d.fillRect(0, 0, texW, texH);
      ctx2d.drawImage(img, 0, 0, texW, texH);

      const uploaded = this.uploadPatternTexture(canvas2d);
      if (!uploaded) return;
      canvas2d.width = 1;
      canvas2d.height = 1;
      const next = { texture: uploaded.texture, maxLod: uploaded.maxLod, x: plan.x, y: plan.y, w: plan.w, h: plan.h, baseKey, pxPerUnit, texW, texH, lineWeight: params.lineWeight, idTexture: null as WebGLTexture | null };
      const swapIn = () => {
        if (this.destroyed || !this.gl || loadId !== this.detailLoadId || this.syncedKey !== baseKey) {
          this.gl?.deleteTexture(next.texture);
          if (next.idTexture) this.gl?.deleteTexture(next.idTexture);
          return;
        }
        this.clearDetail();
        this.detail = next;
        if (this.lastParams) this.drawFrame(this.lastParams);
        this.ensureIdTextures();
      };
      // With a selection showing, the new region gets its ID texture before it replaces the
      // old one, so the highlight doesn't blink off while the view settles.
      const selecting = this.idsWanted || this.selGroups.size > 0 || this.selElements.size > 0;
      const idBuilt = selecting ? this.buildIdMarkup(svgEl, pw, ph, params.lineWeight, 1.5 / Math.max(pxPerUnit, 1e-6)) : null;
      if (!idBuilt) {
        swapIn();
        return;
      }
      loadSvgImage(wrapRegion(idBuilt.markup, plan, texW, texH)).then((idImg) => {
        if (this.gl && !this.destroyed) next.idTexture = this.uploadIdCanvas(idImg, texW, texH, 0, 0, texW, texH);
        swapIn();
      }, swapIn);
    };
    img.onerror = done;
    img.src = url;
  }

  /**
   * A region of the pattern (in pattern units), drawn as it's projected (black on white, the
   * hidden layers left out), as pixels: for finding lines in a pattern that's a picture.
   */
  public async rasterizeRegion(
    region: { x: number; y: number; w: number; h: number },
    pxPerUnit: number,
    patternW: number,
    patternH: number,
    lineWeight: number
  ): Promise<ImageData | null> {
    const svgEl = this.patternLayer.querySelector("svg");
    if (!svgEl || region.w <= 0 || region.h <= 0) return null;
    const inner = this.buildSvgMarkup(svgEl, patternW, patternH, lineWeight);
    if (inner === null) return null;
    const texW = Math.max(1, Math.round(region.w * pxPerUnit));
    const texH = Math.max(1, Math.round(region.h * pxPerUnit));
    try {
      const img = await loadSvgImage(wrapRegion(inner, region, texW, texH));
      const canvas2d = document.createElement("canvas");
      canvas2d.width = texW;
      canvas2d.height = texH;
      const ctx2d = canvas2d.getContext("2d", { willReadFrequently: true });
      if (!ctx2d) return null;
      ctx2d.fillStyle = "#ffffff";
      ctx2d.fillRect(0, 0, texW, texH);
      ctx2d.drawImage(img, 0, 0, texW, texH);
      return ctx2d.getImageData(0, 0, texW, texH);
    } catch {
      return null;
    }
  }

  /**
   * Highlights these style groups and paths (data-style-group-id / data-element-id values).
   * Only the small selection texture changes; the pattern isn't rasterized again.
   */
  public setSelection(groupIds: Iterable<string>, elementIds: Iterable<string>) {
    this.selGroups = new Set(Array.from(groupIds, normalizeKey));
    this.selElements = new Set(Array.from(elementIds, normalizeKey));
    this.refreshSelection();
  }

  private refreshSelection() {
    const gl = this.gl;
    if (!gl || this.destroyed) return;
    const any = this.selGroups.size > 0 || this.selElements.size > 0;
    if (!any) {
      if (this.hasSelection) {
        this.hasSelection = false;
        if (this.lastParams) this.drawFrame(this.lastParams);
      }
      if (this.idsWanted) this.ensureIdTextures();
      return;
    }
    if (!this.textureReady) return;
    if (!this.idMaps || this.idMapsKey !== this.syncedKey) {
      // The ID textures come first; this runs again once they're ready.
      this.hasSelection = false;
      this.ensureIdTextures();
      return;
    }

    const flags = this.selFlags;
    flags.fill(0);
    for (const g of this.selGroups) for (const id of this.idMaps.groupMembers.get(g) ?? []) flags[id] = 255;
    for (const e of this.selElements) {
      const id = this.idMaps.elementIndex.get(e);
      if (id !== undefined) flags[id] = 255;
    }
    if (!this.selTexture) {
      this.selTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.selTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.selTexture);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, SEL_TEX_SIZE, SEL_TEX_SIZE, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, flags);
    this.hasSelection = true;
    this.ensureIdTextures();
    if (this.lastParams) this.drawFrame(this.lastParams);
  }

  /**
   * Whether the ID textures should be kept ready (the Styles / Paths panel is open), so the
   * first tap can be picked from them and highlighted without waiting.
   */
  public setIdsWanted(on: boolean) {
    this.idsWanted = on;
    if (on) this.ensureIdTextures();
  }

  /**
   * The path under a point on the workspace (client coordinates), read from the ID textures:
   * the nearest line or text within a finger's reach, else a filled shape under the point.
   * `undefined` when the ID textures aren't ready (the caller hit-tests the SVG instead).
   */
  public pickAt(clientX: number, clientY: number): { elementId: string; groupId: string } | null | undefined {
    const gl = this.gl;
    const p = this.lastParams;
    const maps = this.idMaps;
    if (!gl || !p || !maps || this.idMapsKey !== this.syncedKey) return undefined;
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left, sy = clientY - rect.top;
    const mapper = (m: Matrix3x3) => {
      const inv = invert3x3(m);
      if (!inv) return null;
      return (x: number, y: number) => {
        const w = inv[6] * x + inv[7] * y + inv[8];
        return { x: (inv[0] * x + inv[1] * y + inv[2]) / w, y: (inv[3] * x + inv[4] * y + inv[5]) / w };
      };
    };
    let toPattern = mapper(p.matrix);
    if (!toPattern) return undefined;
    // Mirrored: both passes draw only the kept side of the pattern, the second one reflected. A
    // point the first pass doesn't cover (it's on the far side of the line) is showing the
    // reflection, so read it back through the mirrored matrix to find the same path.
    if (p.clipLine && p.mirroredMatrix) {
      const q = toPattern(sx, sy);
      if ((q.x - p.clipLine.ax) * p.clipLine.nx + (q.y - p.clipLine.ay) * p.clipLine.ny < 0) {
        toPattern = mapper(p.mirroredMatrix) ?? toPattern;
      }
    }
    const pt = toPattern(sx, sy);
    const px1 = toPattern(sx + 1, sy);
    const unitsPerScreenPx = Math.hypot(px1.x - pt.x, px1.y - pt.y);

    // The sharpest ID texture that covers the point.
    const d = this.detail;
    const inside = (t: { x: number; y: number; w: number; h: number }) => pt.x >= t.x && pt.y >= t.y && pt.x < t.x + t.w && pt.y < t.y + t.h;
    let src: { tex: WebGLTexture; x: number; y: number; w: number; h: number; texW: number; texH: number } | null = null;
    if (d && d.idTexture && d.baseKey === this.syncedKey && inside(d)) {
      src = { tex: d.idTexture, x: d.x, y: d.y, w: d.w, h: d.h, texW: d.texW, texH: d.texH };
    } else if (this.baseLayout) {
      const tile = this.tiles.find((t) => t.idTexture && inside(t));
      if (tile) src = { tex: tile.idTexture!, x: tile.x, y: tile.y, w: tile.w, h: tile.h, texW: this.baseLayout.tileW, texH: this.baseLayout.tileH };
    }
    if (!src) return null;

    const texPerUnit = src.texW / src.w;
    const cx = Math.floor((pt.x - src.x) * texPerUnit);
    const cy = Math.floor((pt.y - src.y) * (src.texH / src.h));
    const radius = Math.max(1, Math.min(48, Math.ceil(PICK_RADIUS_PX * unitsPerScreenPx * texPerUnit)));
    const x0 = Math.max(0, cx - radius), y0 = Math.max(0, cy - radius);
    const x1 = Math.min(src.texW - 1, cx + radius), y1 = Math.min(src.texH - 1, cy + radius);
    if (x1 < x0 || y1 < y0) return null;
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const buf = new Uint8Array(w * h * 4);
    this.pickFramebuffer ??= gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, src.tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return undefined;
    }
    gl.readPixels(x0, y0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const id = pickNearestId(buf, w, h, cx - x0, cy - y0, radius, maps.filled);
    if (!id) return null;
    return { elementId: maps.elementOf[id] ?? "", groupId: maps.groupOf[id] ?? "" };
  }

  /** Builds the ID textures for the tiles and the detail texture if a selection needs them. */
  private ensureIdTextures() {
    if (this.destroyed || !this.textureReady || !this.gl) return;
    if (!this.idsWanted && this.selGroups.size === 0 && this.selElements.size === 0) return;
    const svgEl = this.patternLayer.querySelector("svg");
    const p = this.lastParams;
    if (!svgEl || !p || !this.baseLayout) return;
    const baseKey = this.syncedKey;

    if (this.idMapsKey !== baseKey && this.idPendingKey !== baseKey) {
      this.idPendingKey = baseKey;
      const loadId = ++this.idLoadId;
      const layout = this.baseLayout;
      const pw = p.patternWidth, ph = p.patternHeight;
      const built = this.buildIdMarkup(svgEl, pw, ph, p.lineWeight, 1.5 / Math.max(this.baseTexScale, 1e-6));
      if (!built) return;
      loadSvgImage(wrapRegion(built.markup, layout.rect, layout.cols * layout.tileW, layout.rows * layout.tileH)).then((img) => {
        if (this.destroyed || loadId !== this.idLoadId || this.syncedKey !== baseKey || !this.gl) return;
        const textures: (WebGLTexture | null)[] = [];
        for (let r = 0; r < layout.rows; r++) {
          for (let c = 0; c < layout.cols; c++) {
            textures.push(this.uploadIdCanvas(img, layout.tileW, layout.tileH, -c * layout.tileW, -r * layout.tileH, layout.cols * layout.tileW, layout.rows * layout.tileH));
          }
        }
        this.tiles.forEach((t, i) => {
          if (t.idTexture) this.gl!.deleteTexture(t.idTexture);
          t.idTexture = textures[i] ?? null;
        });
        this.idMaps = built.maps;
        this.idMapsKey = baseKey;
        this.idPendingKey = "";
        this.refreshSelection();
      }, () => {
        if (loadId === this.idLoadId) this.idPendingKey = "";
      });
    }

    const d = this.detail;
    if (d && d.baseKey === baseKey && !d.idTexture) {
      const key = `${baseKey}|${d.x},${d.y},${d.w},${d.h}|${d.texW}x${d.texH}`;
      if (this.detailIdPendingKey === key) return;
      this.detailIdPendingKey = key;
      const inner = this.buildIdMarkup(svgEl, p.patternWidth, p.patternHeight, d.lineWeight, 1.5 / Math.max(d.pxPerUnit, 1e-6));
      if (!inner) return;
      const markup = wrapRegion(inner.markup, d, d.texW, d.texH);
      loadSvgImage(markup).then((img) => {
        if (this.destroyed || this.detail !== d || !this.gl) return;
        d.idTexture = this.uploadIdCanvas(img, d.texW, d.texH, 0, 0, d.texW, d.texH);
        this.detailIdPendingKey = "";
        if (this.lastParams) this.drawFrame(this.lastParams);
      }, () => {
        if (this.detail === d) this.detailIdPendingKey = "";
      });
    }
  }

  /** Draws (part of) an ID image into a canvas and uploads it as an unfiltered texture. */
  private uploadIdCanvas(img: HTMLImageElement, w: number, h: number, dx: number, dy: number, dw: number, dh: number): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;
    this.offscreenCanvas ??= document.createElement("canvas");
    const canvas2d = this.offscreenCanvas;
    canvas2d.width = w;
    canvas2d.height = h;
    const ctx2d = canvas2d.getContext("2d");
    if (!ctx2d) return null;
    ctx2d.imageSmoothingEnabled = false;
    ctx2d.fillStyle = "#000000";
    ctx2d.fillRect(0, 0, w, h);
    ctx2d.drawImage(img, dx, dy, dw, dh);
    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // Nearest: blending two IDs would make a third.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas2d);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    canvas2d.width = 1;
    canvas2d.height = 1;
    return tex;
  }

  /** Texture pixels per pattern unit of the whole-pattern tiles. */
  private baseResolution(): number {
    return this.baseTexScale;
  }

  private isConstrainedDevice(): boolean {
    if (typeof navigator === "undefined") return false;
    const mem = (navigator as any).deviceMemory;
    const cores = navigator.hardwareConcurrency;
    // Firefox doesn't say how much memory there is, and on Android it loses the graphics
    // context (then closes the tab) with the bigger pictures, even on a recent phone.
    const unknownAndroid = typeof mem !== "number" && /Android/i.test(navigator.userAgent);
    return unknownAndroid || (typeof mem === "number" && mem <= 2) || (typeof cores === "number" && cores <= 4);
  }

  private drawFrame(params: WebGLRenderParams) {
    const gl = this.gl;
    const program = this.program;
    if (!gl || !program || !this.textureReady || this.tiles.length === 0) return;

    if (this.canvas.style.display !== "block") {
      this.canvas.style.display = "block";
    }

    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, this.maxDpr());
    const targetW = Math.max(1, Math.round(params.workspaceWidth * dpr));
    const targetH = Math.max(1, Math.round(params.workspaceHeight * dpr));
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    gl.viewport(0, 0, targetW, targetH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.enableVertexAttribArray(this.aUnitPos);
    gl.vertexAttribPointer(this.aUnitPos, 2, gl.FLOAT, false, 0, 0);

    gl.uniform2f(this.uResolution, params.workspaceWidth, params.workspaceHeight);

    // Selection colour: the app's purple (#7341a8), or its dark-theme purple (#c3a2e6).
    if (params.theme === "green" || params.theme === "dark") {
      gl.uniform3f(this.uHighlightRgb, 0.765, 0.635, 0.902);
    } else {
      gl.uniform3f(this.uHighlightRgb, 0.451, 0.255, 0.659);
    }
    if (params.theme === "green") {
      gl.uniform1f(this.uHasRecolor, 1.0);
      gl.uniform3f(this.uRecolorRgb, 0.0, 1.0, 0.0);
    } else if (params.theme === "dark") {
      gl.uniform1f(this.uHasRecolor, 1.0);
      gl.uniform3f(this.uRecolorRgb, 1.0, 1.0, 1.0);
    } else {
      gl.uniform1f(this.uHasRecolor, 0.0);
      gl.uniform3f(this.uRecolorRgb, 1.0, 1.0, 1.0);
    }

    if (params.clipLine) {
      gl.uniform1f(this.uHasClip, 1.0);
      gl.uniform2f(this.uClipOrigin, params.clipLine.ax, params.clipLine.ay);
      gl.uniform2f(this.uClipNormal, params.clipLine.nx, params.clipLine.ny);
    } else {
      gl.uniform1f(this.uHasClip, 0.0);
    }
    if (params.page && params.page.w > 0 && params.page.h > 0) {
      // Not `margin`: room for what's gone past the whole drawing would show the page beside this one.
      const pad = pageStrokeMargin(params.lineWeight);
      gl.uniform1f(this.uHasPage, 1.0);
      gl.uniform4f(this.uPage, params.page.x - pad, params.page.y - pad, params.page.w + pad * 2, params.page.h + pad * 2);
    } else {
      gl.uniform1f(this.uHasPage, 0.0);
    }

    gl.uniform1i(this.uTexture, 0);
    gl.uniform1i(this.uIdTexture, 1);
    gl.uniform1i(this.uSelTexture, 2);
    // Every sampler needs a texture, even when nothing is selected, or the driver logs a warning on each draw.
    const blank = this.getBlankTexture(gl);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, blank);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.hasSelection && this.selTexture ? this.selTexture : blank);
    gl.activeTexture(gl.TEXTURE0);

    this.drawPass(gl, params.matrix);

    if (params.mirroredMatrix) {
      this.drawPass(gl, params.mirroredMatrix);
    }
  }

  /** A 1×1 black texture for the samplers that have nothing to read. */
  private getBlankTexture(gl: WebGLRenderingContext): WebGLTexture | null {
    if (!this.blankTexture) {
      this.blankTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.blankTexture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    return this.blankTexture;
  }

  private drawPass(gl: WebGLRenderingContext, m: Matrix3x3) {
    gl.uniform3f(this.uMRow0, m[0], m[1], m[2]);
    gl.uniform3f(this.uMRow1, m[3], m[4], m[5]);
    gl.uniform3f(this.uMRow2, m[6], m[7], m[8]);

    const p = this.lastParams;
    const d = this.detail && p && this.detail.baseKey === this.baseKey(p.patternWidth, p.patternHeight, p.lineWeight) ? this.detail : null;
    for (const tile of d ? [...this.tiles, d] : this.tiles) {
      const highlight = this.hasSelection && !!tile.idTexture;
      if (highlight) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, tile.idTexture!);
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.uniform1f(this.uHasSelection, highlight ? 1.0 : 0.0);
      gl.bindTexture(gl.TEXTURE_2D, tile.texture);
      gl.uniform4f(this.uTileRect, tile.x, tile.y, tile.w, tile.h);
      gl.uniform2f(this.uTexSize, tile.texW, tile.texH);
      gl.uniform1f(this.uMaxLod, tile.maxLod);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  public destroy() {
    this.destroyed = true;
    this.currentLoadId++;
    this.detailLoadId++;
    this.idLoadId++;
    if (this.detailTimer) clearTimeout(this.detailTimer);
    if (this.selTexture && this.gl) this.gl.deleteTexture(this.selTexture);
    this.selTexture = null;
    if (this.blankTexture && this.gl) this.gl.deleteTexture(this.blankTexture);
    this.blankTexture = null;
    if (this.pickFramebuffer && this.gl) this.gl.deleteFramebuffer(this.pickFramebuffer);
    this.pickFramebuffer = null;
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.canvas.removeEventListener("webglcontextlost", this.handleContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.handleContextRestored);
    this.clearTiles();
    if (this.gl) {
      if (this.quadBuffer) this.gl.deleteBuffer(this.quadBuffer);
      if (this.program) this.gl.deleteProgram(this.program);
      if (this.poolProgram) this.gl.deleteProgram(this.poolProgram);
      if (this.poolFramebuffer) this.gl.deleteFramebuffer(this.poolFramebuffer);
      // Let go of the graphics memory now. On phones the next view (the edit view) can run out of
      // it while this one is waiting to be cleaned up.
      this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
    this.gl = null;
    this.workspace.classList.remove("webgl-ready");
  }
}

/**
 * The part of the pattern to rasterize for the current view: what's on screen plus a margin
 * for panning, clipped to the pattern, in pattern units; and the screen pixels per pattern unit
 * there (the largest, where perspective stretches the pattern most). `m` maps pattern units to
 * workspace pixels. Null when the pattern is off screen.
 */
export function planDetailRegion(
  m: Matrix3x3,
  patternW: number,
  patternH: number,
  screenW: number,
  screenH: number,
  /** The page shown: nothing outside it is drawn, so nothing outside it needs detail. */
  page?: { x: number; y: number; w: number; h: number } | null,
  /** Extra pattern units past the pattern's edge: for strokes on it, or for what's gone over it. */
  margin = 0,
  /** Extra pattern units past the page's edge, so strokes on it aren't clipped. */
  pageMargin = margin,
): { x: number; y: number; w: number; h: number; visX: number; visY: number; visW: number; visH: number; pxPerUnit: number } | null {
  const inv = invert3x3(m);
  if (!inv) return null;
  const toPattern = (x: number, y: number) => {
    const w = inv[6] * x + inv[7] * y + inv[8];
    if (!(w > 1e-9)) return null;
    return { x: (inv[0] * x + inv[1] * y + inv[2]) / w, y: (inv[3] * x + inv[4] * y + inv[5]) / w };
  };
  const toScreen = (x: number, y: number) => {
    const w = m[6] * x + m[7] * y + m[8];
    if (!(w > 1e-9)) return null;
    return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
  };

  const left = Math.max(0 - margin, page ? page.x - pageMargin : -Infinity), top = Math.max(0 - margin, page ? page.y - pageMargin : -Infinity);
  const right = Math.min(patternW + margin, page ? page.x + page.w + pageMargin : Infinity), bottom = Math.min(patternH + margin, page ? page.y + page.h + pageMargin : Infinity);
  const corners = [toPattern(0, 0), toPattern(screenW, 0), toPattern(screenW, screenH), toPattern(0, screenH)];
  let x0 = left, y0 = top, x1 = right, y1 = bottom;
  if (corners.every((c) => c)) {
    x0 = Math.min(...corners.map((c) => c!.x));
    x1 = Math.max(...corners.map((c) => c!.x));
    y0 = Math.min(...corners.map((c) => c!.y));
    y1 = Math.max(...corners.map((c) => c!.y));
  }
  const visX = Math.max(left, x0), visY = Math.max(top, y0);
  const visX1 = Math.min(right, x1), visY1 = Math.min(bottom, y1);
  if (visX1 <= visX || visY1 <= visY) return null;

  const mx = (x1 - x0) * 0.15, my = (y1 - y0) * 0.15;
  const x = Math.max(left, x0 - mx), y = Math.max(top, y0 - my);
  const w = Math.min(right, x1 + mx) - x, h = Math.min(bottom, y1 + my) - y;

  // Screen pixels per pattern unit, sampled across the visible part.
  let pxPerUnit = 0;
  const step = Math.max(visX1 - visX, visY1 - visY) / 100;
  for (const fx of [0, 0.5, 1]) {
    for (const fy of [0, 0.5, 1]) {
      const px = visX + (visX1 - visX) * fx, py = visY + (visY1 - visY) * fy;
      const a = toScreen(px, py), b = toScreen(px + step, py), c = toScreen(px, py + step);
      if (!a || !b || !c) continue;
      pxPerUnit = Math.max(pxPerUnit, Math.hypot(b.x - a.x, b.y - a.y) / step, Math.hypot(c.x - a.x, c.y - a.y) / step);
    }
  }
  if (!(pxPerUnit > 0) || !isFinite(pxPerUnit)) return null;
  return { x, y, w, h, visX, visY, visW: visX1 - visX, visH: visY1 - visY, pxPerUnit };
}

function invert3x3(m: Matrix3x3): Matrix3x3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!det || !isFinite(det)) return null;
  const k = 1 / det;
  return [
    A * k, -(b * i - c * h) * k, (b * f - c * e) * k,
    B * k, (a * i - c * g) * k, -(a * f - c * d) * k,
    C * k, -(a * h - b * g) * k, (a * e - b * d) * k,
  ] as Matrix3x3;
}

/** The selection lookup texture is SEL_TEX_SIZE² entries: one per path ID. */
const SEL_TEX_SIZE = 512;
/** IDs fit in 18 bits of the colour; the other 6 are a check (see idColor). */
export const MAX_PATH_IDS = SEL_TEX_SIZE * SEL_TEX_SIZE - 1;

interface IdMaps {
  /** data-element-id → path ID. */
  elementIndex: Map<string, number>;
  /** data-style-group-id → the path IDs in it. */
  groupMembers: Map<string, number[]>;
  /** Path ID → its data-element-id / data-style-group-id. */
  elementOf: string[];
  groupOf: string[];
  /** Path ID → 1 for filled shapes (tried after lines and text when picking). */
  filled: Uint8Array;
}

const normalizeKey = (k: string) => k.replace("#", "");

/** The check bits stored with an ID; the shader computes the same. */
function idCheck(id: number): number {
  return (id * 37 + Math.floor(id / 64) * 11) % 64;
}

/** A path ID as a colour: 18 bits of ID and 6 check bits (so blended edge colours are rejected). */
export function idColor(id: number): [number, number, number] {
  return [(id >> 10) & 255, (id >> 2) & 255, ((id & 3) << 6) | idCheck(id)];
}

/** Reverses idColor; null for colours that fail the check (e.g. an edge blending two IDs). */
export function decodeIdColor(r: number, g: number, b: number): number | null {
  const id = r * 1024 + g * 4 + (b >> 6);
  return id > 0 && (b & 63) === idCheck(id) ? id : null;
}

/** The paint a property ends up with: the element's own style or attribute, else an ancestor's. */
function resolvedPaint(el: Element, prop: "fill" | "stroke"): string | null {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;!]+)`);
  for (let n: Element | null = el; n && n.nodeType === 1; n = n.parentElement) {
    const fromStyle = n.getAttribute("style")?.match(re)?.[1]?.trim();
    if (fromStyle) return fromStyle;
    const attr = n.getAttribute(prop);
    if (attr) return attr.trim();
  }
  return null;
}

/**
 * Turns a pattern clone into its ID map: each data-element-id gets its own colour (fill only
 * where the path is filled), everything else draws nothing, strokes are `strokeWidth` wide and
 * undashed, images are left out, and shapes aren't anti-aliased.
 */
export function applyIdColors(svg: SVGSVGElement, strokeWidth: number): IdMaps {
  const elementIndex = new Map<string, number>();
  const groupMembers = new Map<string, number[]>();
  const elementOf: string[] = [""];
  const groupOf: string[] = [""];
  const filledFlags: number[] = [0];
  let next = 1;
  for (const el of Array.from(svg.querySelectorAll("[data-element-id]"))) {
    // Shapes inside masks and other definitions keep their colours: they only shape other content.
    if (el.closest("defs, mask, clipPath, pattern, marker, symbol")) continue;
    const key = normalizeKey(el.getAttribute("data-element-id") || "");
    let id = elementIndex.get(key);
    if (id === undefined) {
      if (next > MAX_PATH_IDS) continue;
      id = next++;
      elementIndex.set(key, id);
      const group = el.getAttribute("data-style-group-id");
      const g = group ? normalizeKey(group) : "";
      if (g) {
        const list = groupMembers.get(g);
        if (list) list.push(id);
        else groupMembers.set(g, [id]);
      }
      elementOf[id] = key;
      groupOf[id] = g;
      filledFlags[id] = 0;
    }
    const [r, g, b] = idColor(id);
    const c = `rgb(${r},${g},${b})`;
    const filled = resolvedPaint(el, "fill") !== "none";
    const isText = el.tagName.toLowerCase() === "text";
    if (filled && !isText && el.getAttribute("data-seam-role") !== "mask") filledFlags[id] = 1;
    const paint = `;stroke:${c}!important;fill:${filled ? c : "none"}!important;opacity:1!important;stroke-opacity:1!important;fill-opacity:1!important;stroke-dasharray:none!important;filter:none!important`;
    el.setAttribute("style", (el.getAttribute("style") || "") + paint);
    el.querySelectorAll("tspan").forEach((t) => {
      t.setAttribute("style", (t.getAttribute("style") || "") + `;stroke:${c}!important;fill:${c}!important`);
    });
  }
  const style = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = `
    svg { shape-rendering: crispEdges; text-rendering: optimizeSpeed; background-color: transparent !important; overflow: visible !important; }
    :not([data-element-id]):not([data-element-id] *):not(mask):not(mask *):not(clipPath):not(clipPath *) { fill: none !important; stroke: none !important; }
    [data-element-id]:not([data-seam-role], [data-wide-stroke]) { stroke-width: ${strokeWidth}px !important; }
    image { visibility: hidden !important; }
  `;
  svg.appendChild(style);
  return { elementIndex, groupMembers, elementOf, groupOf, filled: Uint8Array.from(filledFlags) };
}

function loadSvgImage(markup: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    img.onload = () => {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      resolve(img);
    };
    img.onerror = () => {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      reject(new Error("SVG image failed to load"));
    };
    img.src = url;
  });
}

/** An outer SVG whose viewBox is `r` (pattern units), so only that region is rasterized. */
function wrapRegion(inner: string, r: { x: number; y: number; w: number; h: number }, texW: number, texH: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${texW}" height="${texH}" ` +
    `viewBox="${r.x} ${r.y} ${r.w} ${r.h}" preserveAspectRatio="none">` +
    inner.replace(/^<\?xml[^>]*>\s*/, "") +
    `</svg>`
  );
}

/** How far from a tap (screen pixels) a line can be and still be picked, for fingers. */
const PICK_RADIUS_PX = 14;

/**
 * The path ID nearest (cx, cy) in an RGBA block read from an ID texture: lines and text
 * within `radius` first, then a filled shape right under the point (within 2 texels).
 */
export function pickNearestId(buf: Uint8Array, w: number, h: number, cx: number, cy: number, radius: number, filled: Uint8Array): number | null {
  let bestLine = 0, bestLineD = Infinity, bestFill = 0, bestFillD = Infinity;
  const r2 = radius * radius;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx, dy = y - cy, d = dx * dx + dy * dy;
      if (d > r2) continue;
      const i = (y * w + x) * 4;
      const id = decodeIdColor(buf[i], buf[i + 1], buf[i + 2]);
      if (!id) continue;
      if (filled[id]) {
        if (d < bestFillD) { bestFillD = d; bestFill = id; }
      } else if (d < bestLineD) {
        bestLineD = d; bestLine = id;
      }
    }
  }
  if (bestLine) return bestLine;
  return bestFill && bestFillD <= 4 ? bestFill : null;
}
