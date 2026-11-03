import type { Matrix3x3, Point } from "@/lib/canvas-utils";
import { PDF_TO_CSS_UNITS } from "@/views/project/engine";

export interface MirrorClipLine {
  ax: number;
  ay: number;
  nx: number;
  ny: number;
}

export interface WebGLRenderParams {
  workspaceWidth: number;
  workspaceHeight: number;
  patternWidth: number;
  patternHeight: number;
  matrix: Matrix3x3;
  mirroredMatrix: Matrix3x3 | null;
  clipLine: MirrorClipLine | null;
  theme: string;
  lineWeight: number;
  visible: boolean;
}

interface TileTexture {
  texture: WebGLTexture;
  x: number;
  y: number;
  w: number;
  h: number;
}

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

const FRAGMENT_SHADER_SRC = `
  precision highp float;
  varying vec2 v_uv;
  varying vec2 v_patternPos;
  uniform sampler2D u_texture;
  uniform float u_hasRecolor;
  uniform vec3 u_recolorRgb;
  uniform vec3 u_highlightRgb;
  uniform float u_hasClip;
  uniform vec2 u_clipOrigin;
  uniform vec2 u_clipNormal;

  void main() {
    if (u_hasClip > 0.5) {
      float d = dot(v_patternPos - u_clipOrigin, u_clipNormal);
      if (d < 0.0) {
        discard;
      }
    }
    vec4 tex = texture2D(u_texture, v_uv);
    vec3 c = mix(vec3(1.0), tex.rgb, tex.a);
    // Selected lines are drawn in a magenta marker colour (see SELECTION_MARKER_HEX) so they
    // keep a colour after the dark/green themes reduce everything else to one hue.
    // Magenta blended with white or black keeps r == b, which real purples/pinks don't.
    float marker = smoothstep(0.08, 0.35, min(c.r, c.b) - c.g) * clamp(1.0 - abs(c.r - c.b) * 6.0, 0.0, 1.0);
    c = c * c;
    c = clamp((c - 0.5) * 1.5 + 0.5, 0.0, 1.0);
    if (u_hasRecolor > 0.5) {
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = (1.0 - lum) * u_recolorRgb;
      c = mix(c, u_highlightRgb, marker);
    }
    gl_FragColor = vec4(c, 1.0);
  }
`;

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
  private uHasRecolor: WebGLUniformLocation | null = null;
  private uRecolorRgb: WebGLUniformLocation | null = null;
  private uHighlightRgb: WebGLUniformLocation | null = null;
  private uHasClip: WebGLUniformLocation | null = null;
  private uClipOrigin: WebGLUniformLocation | null = null;
  private uClipNormal: WebGLUniformLocation | null = null;

  private observer: MutationObserver | null = null;
  private svgRevision = 1;
  private syncedKey = "";
  private pendingKey = "";
  private currentLoadId = 0;
  private textureReady = false;
  private destroyed = false;
  private lastParams: WebGLRenderParams | null = null;

  /**
   * A sharper texture for the part of the pattern that's on screen, drawn over the whole-pattern
   * tiles. The tiles are capped at a few thousand pixels, which for a large pattern (a projector
   * file several metres across) is far below a pixel per screen pixel, so lines come out blurry.
   * Once the view settles, the visible region is rasterized again at screen resolution.
   */
  private detail: (TileTexture & { baseKey: string; pxPerUnit: number }) | null = null;
  private detailPendingKey = "";
  private detailTimer: ReturnType<typeof setTimeout> | null = null;
  private detailLoadId = 0;
  private detailCanvas: HTMLCanvasElement | null = null;
  private baseTexScale = 0;
  private detailViewKey = "";

  constructor(
    private workspace: HTMLElement,
    private patternLayer: HTMLElement,
    private onReady?: () => void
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

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.textureReady = false;
    this.syncedKey = "";
    this.pendingKey = "";
    this.tiles = [];
    this.workspace.classList.remove("webgl-ready");
  };

  private handleContextRestored = () => {
    this.syncedKey = "";
    this.pendingKey = "";
    this.initGL();
    if (this.lastParams) {
      this.render(this.lastParams);
    }
  };

  private initGL() {
    try {
      const attrs: WebGLContextAttributes = {
        alpha: true,
        antialias: true,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false,
      };
      this.gl =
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

    const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      this.gl = null;
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      this.gl = null;
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      this.gl = null;
      return;
    }

    this.program = program;
    this.aUnitPos = gl.getAttribLocation(program, "a_unitPos");
    this.uTileRect = gl.getUniformLocation(program, "u_tileRect");
    this.uResolution = gl.getUniformLocation(program, "u_resolution");
    this.uMRow0 = gl.getUniformLocation(program, "u_mRow0");
    this.uMRow1 = gl.getUniformLocation(program, "u_mRow1");
    this.uMRow2 = gl.getUniformLocation(program, "u_mRow2");
    this.uTexture = gl.getUniformLocation(program, "u_texture");
    this.uHasRecolor = gl.getUniformLocation(program, "u_hasRecolor");
    this.uRecolorRgb = gl.getUniformLocation(program, "u_recolorRgb");
    this.uHighlightRgb = gl.getUniformLocation(program, "u_highlightRgb");
    this.uHasClip = gl.getUniformLocation(program, "u_hasClip");
    this.uClipOrigin = gl.getUniformLocation(program, "u_clipOrigin");
    this.uClipNormal = gl.getUniformLocation(program, "u_clipNormal");

    this.quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]),
      gl.STATIC_DRAW
    );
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
      }
    }
    this.tiles = [];
    this.clearDetail();
  }

  private clearDetail() {
    if (this.detail && this.gl) this.gl.deleteTexture(this.detail.texture);
    this.detail = null;
  }

  /** Identifies what the textures were rasterized from: the SVG, its size and the line weight. */
  private baseKey(patternW: number, patternH: number, lineWeight: number) {
    return `${this.svgRevision}:${Math.round(patternW)}:${Math.round(patternH)}:${lineWeight}`;
  }

  /** The pattern SVG as a standalone document sized patternW × patternH, styled for the texture. */
  private buildSvgMarkup(svgEl: SVGSVGElement, patternW: number, patternH: number, lineWeight: number): string | null {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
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
      }
      path:not([data-seam-role]), line:not([data-seam-role]) {
        stroke-width: ${lineWeight}px !important;
      }
      [data-seam-role="outer"] {
        stroke-width: var(--base-stroke-width) !important;
      }
      [data-seam-role="mask"] {
        stroke-width: calc(var(--base-stroke-width) - ${2 * lineWeight}px) !important;
      }
      ${erodeRadius > 0 ? "image { filter: url(#webgl-image-erode); }" : ""}
    `;
    clone.insertBefore(styleEl, clone.firstChild);

    try {
      return new XMLSerializer().serializeToString(clone);
    } catch {
      return null;
    }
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

    const serialized = this.buildSvgMarkup(svgEl, patternW, patternH, lineWeight);
    if (serialized === null) {
      this.pendingKey = "";
      return;
    }

    const blob = new Blob([serialized], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const img = new Image();

    img.onload = () => {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      if (this.destroyed || loadId !== this.currentLoadId || !this.gl) return;

      const gl = this.gl;
      const constrained = this.isConstrainedDevice();
      const maxGlTex = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096, 4096);
      const singleLimit = Math.min(constrained ? 1536 : 2500, maxGlTex);

      const cols = patternW > singleLimit ? 2 : 1;
      const rows = patternH > singleLimit ? 2 : 1;
      const maxTileDim = constrained
        ? Math.min(cols === 1 && rows === 1 ? 1536 : 1280, maxGlTex)
        : cols === 1 && rows === 1 ? Math.min(3072, maxGlTex) : Math.min(2048, maxGlTex);

      const scale = Math.min(
        constrained ? (cols === 1 && rows === 1 ? 1.25 : 1) : (cols === 1 && rows === 1 ? 2 : 1.5),
        (cols * maxTileDim) / Math.max(patternW, 1),
        (rows * maxTileDim) / Math.max(patternH, 1)
      );

      this.baseTexScale = scale;
      const tileTexW = Math.max(1, Math.min(maxTileDim, Math.round((patternW * scale) / cols)));
      const tileTexH = Math.max(1, Math.min(maxTileDim, Math.round((patternH * scale) / rows)));

      if (!this.offscreenCanvas) {
        this.offscreenCanvas = document.createElement("canvas");
      }
      const canvas2d = this.offscreenCanvas;
      canvas2d.width = tileTexW;
      canvas2d.height = tileTexH;
      const ctx2d = canvas2d.getContext("2d");
      if (!ctx2d) {
        this.pendingKey = "";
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

          const tex = gl.createTexture();
          if (!tex) continue;
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas2d);

          newTiles.push({
            texture: tex,
            x: (c * patternW) / cols,
            y: (r * patternH) / rows,
            w: patternW / cols,
            h: patternH / rows,
          });
        }
      }

      // Release 2D canvas backing memory after uploading to GPU
      canvas2d.width = 1;
      canvas2d.height = 1;

      this.tiles = newTiles;
      this.syncedKey = key;
      this.pendingKey = "";
      this.textureReady = newTiles.length > 0;

      if (this.textureReady) {
        this.workspace.classList.add("webgl-ready");
        if (this.lastParams) {
          this.drawFrame(this.lastParams);
          this.detailViewKey = "";
          this.scheduleDetail(this.lastParams);
        }
        this.onReady?.();
      }
    };

    img.onerror = () => {
      if (loadId === this.currentLoadId) {
        this.pendingKey = "";
        this.onReady?.();
      }
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    };

    img.src = url;
  }

  public render(params: WebGLRenderParams) {
    this.lastParams = params;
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

    const plan = planDetailRegion(params.matrix, pw, ph, sw, sh);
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
    const markup =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${texW}" height="${texH}" ` +
      `viewBox="${plan.x} ${plan.y} ${plan.w} ${plan.h}" preserveAspectRatio="none">` +
      inner.replace(/^<\?xml[^>]*>\s*/, "") +
      `</svg>`;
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

      const tex = gl.createTexture();
      if (!tex) return;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas2d);
      canvas2d.width = 1;
      canvas2d.height = 1;
      this.clearDetail();
      this.detail = { texture: tex, x: plan.x, y: plan.y, w: plan.w, h: plan.h, baseKey, pxPerUnit };
      if (this.lastParams) this.drawFrame(this.lastParams);
    };
    img.onerror = done;
    img.src = url;
  }

  /** Texture pixels per pattern unit of the whole-pattern tiles. */
  private baseResolution(): number {
    return this.baseTexScale;
  }

  private isConstrainedDevice(): boolean {
    if (typeof navigator === "undefined") return false;
    const mem = (navigator as any).deviceMemory;
    const cores = navigator.hardwareConcurrency;
    return (typeof mem === "number" && mem <= 2) || (typeof cores === "number" && cores <= 4);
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

    // Selection colour in the dark themes (the app's dark-theme purple, #c084fc).
    gl.uniform3f(this.uHighlightRgb, 0.753, 0.518, 0.988);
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

    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.uTexture, 0);

    this.drawPass(gl, params.matrix);

    if (params.mirroredMatrix) {
      this.drawPass(gl, params.mirroredMatrix);
    }
  }

  private drawPass(gl: WebGLRenderingContext, m: Matrix3x3) {
    gl.uniform3f(this.uMRow0, m[0], m[1], m[2]);
    gl.uniform3f(this.uMRow1, m[3], m[4], m[5]);
    gl.uniform3f(this.uMRow2, m[6], m[7], m[8]);

    const p = this.lastParams;
    const d = this.detail && p && this.detail.baseKey === this.baseKey(p.patternWidth, p.patternHeight, p.lineWeight) ? this.detail : null;
    for (const tile of d ? [...this.tiles, d] : this.tiles) {
      gl.bindTexture(gl.TEXTURE_2D, tile.texture);
      gl.uniform4f(this.uTileRect, tile.x, tile.y, tile.w, tile.h);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  public destroy() {
    this.destroyed = true;
    this.currentLoadId++;
    this.detailLoadId++;
    if (this.detailTimer) clearTimeout(this.detailTimer);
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
  screenH: number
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

  const corners = [toPattern(0, 0), toPattern(screenW, 0), toPattern(screenW, screenH), toPattern(0, screenH)];
  let x0 = 0, y0 = 0, x1 = patternW, y1 = patternH;
  if (corners.every((c) => c)) {
    x0 = Math.min(...corners.map((c) => c!.x));
    x1 = Math.max(...corners.map((c) => c!.x));
    y0 = Math.min(...corners.map((c) => c!.y));
    y1 = Math.max(...corners.map((c) => c!.y));
  }
  const visX = Math.max(0, x0), visY = Math.max(0, y0);
  const visX1 = Math.min(patternW, x1), visY1 = Math.min(patternH, y1);
  if (visX1 <= visX || visY1 <= visY) return null;

  const mx = (x1 - x0) * 0.15, my = (y1 - y0) * 0.15;
  const x = Math.max(0, x0 - mx), y = Math.max(0, y0 - my);
  const w = Math.min(patternW, x1 + mx) - x, h = Math.min(patternH, y1 + my) - y;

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
