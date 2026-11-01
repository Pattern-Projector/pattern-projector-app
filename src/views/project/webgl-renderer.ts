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

    const key = `${this.svgRevision}:${Math.round(patternW)}:${Math.round(patternH)}:${lineWeight}`;
    if (this.syncedKey === key || this.pendingKey === key) {
      return;
    }
    this.pendingKey = key;

    const loadId = ++this.currentLoadId;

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

    let serialized = "";
    try {
      serialized = new XMLSerializer().serializeToString(clone);
    } catch {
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

    const maxDpr = this.isConstrainedDevice() ? 1.25 : 2;
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, maxDpr);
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

    for (const tile of this.tiles) {
      gl.bindTexture(gl.TEXTURE_2D, tile.texture);
      gl.uniform4f(this.uTileRect, tile.x, tile.y, tile.w, tile.h);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
  }

  public destroy() {
    this.destroyed = true;
    this.currentLoadId++;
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
