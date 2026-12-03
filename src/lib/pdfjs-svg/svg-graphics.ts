// Copied from pattern-svg-converter (src/pdfjs-svg). Change it there, test it against the
// corpus with `npm run compare`, then copy it here.
/**
 * SvgGraphics: turns a pdf.js operator list into an SVG document.
 *
 * This is the SVG backend pdf.js shipped until v4 (src/display/svg.js), rebuilt against the
 * operator list of the pinned pdf.js version (see ops.ts) and the CanvasGraphics semantics of
 * that version. It follows MuPDF's SVG conventions so Pattern Projector can use it unchanged:
 *
 *  - unitless user units = PDF points; root width/height/viewBox = the page in points, origin 0,0
 *  - text stays <text> (positioned per glyph so spacing matches the PDF in any font)
 *  - optional content is wrapped in <g inkscape:groupmode="layer" inkscape:label="…">;
 *    content of hidden layers is left out
 *  - stroke colour, width, dashes, caps and joins are kept. Where the transformation is a
 *    plain scale/rotation (nearly always), coordinates are baked into page space, so
 *    stroke-width is the line's real width in points and identical lines share one style.
 *
 * Not supported (drawn approximately): text used as a clip, mesh shadings (solid average
 * colour), knockout groups, transfer functions.
 */
import { OPS, DrawOPS, ImageKind, TextRenderingMode } from "./ops.js";
import { encodePng, encodeJpeg, looksPhotographic, base64 } from "./png.js";
import { mergeGridBoxes } from "./grid.js";

type M = [number, number, number, number, number, number];
const IDENTITY: M = [1, 0, 0, 1, 0, 0];

const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const inv = (m: M): M => {
  const d = m[0] * m[3] - m[1] * m[2];
  if (!d) return IDENTITY;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
const isIdentity = (m: M) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;

/** Scale factor if `m` is a similarity (uniform scale + rotation, optionally mirrored), else 0. */
function conformalScale(m: M): number {
  const [a, b, c, d] = m;
  const s = Math.hypot(a, b);
  const t = Math.hypot(c, d);
  if (s === 0 || Math.abs(s - t) > 1e-6 * s) return 0;
  if (Math.abs(a * c + b * d) > 1e-6 * s * t) return 0;
  return s;
}

/** Compact number: at most `digits` decimals, no trailing zeros, no leading zero. */
function f(n: number, digits = 3): string {
  if (!isFinite(n)) return "0";
  let s = n.toFixed(digits);
  if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
  if (s === "-0") return "0";
  if (s.startsWith("0.")) return s.slice(1);
  if (s.startsWith("-0.")) return "-" + s.slice(2);
  return s;
}
const fm = (m: M) => `matrix(${m.map((v, i) => f(v, i < 4 ? 6 : 3)).join(" ")})`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** A character worth keeping as text: not U+FFFD or private-use (those draw as boxes). */
const isReadable = (c: string) => !/^[\uFFFD\uE000-\uF8FF]$/u.test(c) && !/^[\u{F0000}-\u{10FFFF}]$/u.test(c) && !/^\s$/.test(c);
// Characters XML 1.0 allows in text.
const XML_OK = /^[\t\n\r -퟿-�\u{10000}-\u{10FFFF}]$/u;

const LINE_CAP = ["butt", "round", "square"];
const LINE_JOIN = ["miter", "round", "bevel"];
const BLEND: Record<string, string> = {
  "source-over": "normal", multiply: "multiply", screen: "screen", overlay: "overlay", darken: "darken",
  lighten: "lighten", "color-dodge": "color-dodge", "color-burn": "color-burn", "hard-light": "hard-light",
  "soft-light": "soft-light", difference: "difference", exclusion: "exclusion", hue: "hue",
  saturation: "saturation", color: "color", luminosity: "luminosity",
};

/** A <g> the output has open: clip, soft mask, transparency group or layer. */
interface Container { key: string; open: string }

/** A fill/stroke paint: a colour, or an SVG paint server built per use. */
type Paint =
  | { kind: "color"; color: string }
  | { kind: "none" }
  | { kind: "shading"; ir: any; matrix: M | null; base: M }
  | { kind: "tiling"; ir: any; base: M };

class GState {
  ctm: M = IDENTITY;
  fill: Paint = { kind: "color", color: "#000000" };
  stroke: Paint = { kind: "color", color: "#000000" };
  fillAlpha = 1;
  strokeAlpha = 1;
  blend = "normal";
  lineWidth = 1;
  lineCap = 0;
  lineJoin = 0;
  miterLimit = 10;
  dash: number[] = [];
  dashPhase = 0;
  containers: Container[] = [];
  // Text state, as in pdf.js CanvasExtraState.
  font: any = null;
  fontSize = 0;
  fontDirection = 1;
  fontMatrix: number[] = [0.001, 0, 0, 0.001, 0, 0];
  charSpacing = 0;
  wordSpacing = 0;
  textHScale = 1;
  leading = 0;
  textRise = 0;
  textRenderingMode = 0;
  textMatrix: M | null = null;
  textMatrixScale = 1;
  x = 0;
  y = 0;
  lineX = 0;
  lineY = 0;
  clone(): GState {
    const s = Object.assign(new GState(), this);
    return s;
  }
}

/** Where output goes: the page body, or a <mask>/<pattern> being captured. */
interface Frame { body: string[]; open: Container[] }

interface PdfjsObjs {
  get(id: string, callback?: (data: any) => void): any;
  has(id: string): boolean;
}

export interface LayerInfo {
  /** OCG id → layer name. */
  names: Map<string, string>;
  /** Decides whether marked content is visible (pdf.js OptionalContentConfig.isVisible). */
  isVisible(props: any): boolean;
}

export interface RenderStats {
  /** Features drawn approximately, with counts. */
  approximations: Record<string, number>;
}

/** Shared between a page and the pattern/Type3 renderers nested in it. */
class Shared {
  defs: string[] = [];
  nextId = 0;
  images: Promise<string>[] = [];
  imageDefs = new Map<string, string>();
  tilingContent = new WeakMap<object, string>();
  paintDefs = new Map<string, string>();
  clipDefs = new Map<string, string>();
  stats: RenderStats = { approximations: {} };
  constructor(readonly objs: PdfjsObjs, readonly commonObjs: PdfjsObjs, readonly layers: LayerInfo | null) {}
  id(prefix: string) { return `${prefix}${++this.nextId}`; }
  approx(what: string) { this.stats.approximations[what] = (this.stats.approximations[what] ?? 0) + 1; }
  /** Placeholder for a PNG data URL that is filled in after encoding. */
  imageHref(promise: Promise<string>): string {
    this.images.push(promise);
    return `\u0000${this.images.length - 1}\u0000`;
  }
}

/** Waits for every object the operator list depends on (fonts, images). */
export async function loadDependencies(opList: { fnArray: number[]; argsArray: any[] }, objs: PdfjsObjs, commonObjs: PdfjsObjs) {
  const waits: Promise<unknown>[] = [];
  const visit = (list: { fnArray: number[]; argsArray: any[] }) => {
    for (let i = 0; i < list.fnArray.length; i++) {
      if (list.fnArray[i] === OPS.dependency) {
        for (const id of list.argsArray[i] as string[]) {
          const pool = id.startsWith("g_") ? commonObjs : objs;
          waits.push(new Promise((resolve) => pool.get(id, resolve)));
        }
      }
    }
  };
  visit(opList);
  await Promise.all(waits);
}

export class SvgGraphics {
  private state = new GState();
  private stack: GState[] = [];
  private base: M;
  private baseStack: M[] = [];
  /** Marked content: visibility and the layer group (if any) for each level. */
  private marked: { visible: boolean; layer: Container | null }[] = [];
  private visible = true;
  private frames: Frame[] = [{ body: [], open: [] }];
  private pendingClip: "nonzero" | "evenodd" | null = null;
  private pendingMask: string | null = null;
  /** For each beginGroup/paintFormXObjectBegin: what it did, so the matching end undoes it. */
  private groupKinds: ("skip" | "group" | "mask")[] = [];
  private formKinds: boolean[] = [];
  private maskInfo: { id: string; smask: any }[] = [];

  constructor(private shared: Shared, ctm: M, private overrideColor: string | null = null) {
    this.state.ctm = ctm;
    this.base = ctm;
    if (overrideColor) {
      this.state.fill = { kind: "color", color: overrideColor };
      this.state.stroke = { kind: "color", color: overrideColor };
    }
  }

  // ---------------------------------------------------------------- output

  private get frame() { return this.frames[this.frames.length - 1]; }

  /** Opens/closes <g>s so the output's open groups match the current layers + containers. */
  private emit(element: string) {
    if (!this.visible) return;
    const desired: Container[] = [];
    if (this.frames.length === 1) for (const m of this.marked) if (m.layer) desired.push(m.layer);
    for (const c of this.state.containers) desired.push(c);
    const fr = this.frame;
    let common = 0;
    while (common < fr.open.length && common < desired.length && fr.open[common].key === desired[common].key) common++;
    for (let i = fr.open.length; i > common; i--) fr.body.push("</g>");
    for (let i = common; i < desired.length; i++) fr.body.push(desired[i].open);
    fr.open = desired;
    fr.body.push(element);
  }

  private closeFrame(fr: Frame): string {
    for (let i = fr.open.length; i > 0; i--) fr.body.push("</g>");
    fr.open = [];
    return mergeGridBoxes(fr.body).join("\n");
  }

  // ---------------------------------------------------------------- execution

  execute(opList: { fnArray: number[]; argsArray: any[] }) {
    const { fnArray, argsArray } = opList;
    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i];
      const args = argsArray[i] ?? [];
      this.op(fn, args);
    }
  }

  private op(fn: number, a: any[]) {
    const s = this.state;
    switch (fn) {
      case OPS.dependency: break;
      case OPS.setLineWidth: s.lineWidth = a[0]; break;
      case OPS.setLineCap: s.lineCap = a[0]; break;
      case OPS.setLineJoin: s.lineJoin = a[0]; break;
      case OPS.setMiterLimit: s.miterLimit = a[0]; break;
      case OPS.setDash: s.dash = a[0] ?? []; s.dashPhase = a[1] ?? 0; break;
      case OPS.setRenderingIntent: case OPS.setFlatness: break;
      case OPS.setGState: this.setGState(a[0]); break;
      case OPS.save: this.save(); break;
      case OPS.restore: this.restore(); break;
      case OPS.transform: s.ctm = mul(s.ctm, a as M); break;
      case OPS.constructPath: this.constructPath(a[0], a[1], a[2]); break;
      case OPS.clip: this.pendingClip = "nonzero"; break;
      case OPS.eoClip: this.pendingClip = "evenodd"; break;
      case OPS.beginText:
        s.textMatrix = null; s.textMatrixScale = 1; s.x = s.lineX = 0; s.y = s.lineY = 0; break;
      case OPS.endText: break;
      case OPS.setCharSpacing: s.charSpacing = a[0]; break;
      case OPS.setWordSpacing: s.wordSpacing = a[0]; break;
      case OPS.setHScale: s.textHScale = a[0] / 100; break;
      case OPS.setLeading: s.leading = -a[0]; break;
      case OPS.setFont: this.setFont(a[0], a[1]); break;
      case OPS.setTextRenderingMode: s.textRenderingMode = a[0]; break;
      case OPS.setTextRise: s.textRise = a[0]; break;
      case OPS.moveText: s.x = s.lineX += a[0]; s.y = s.lineY += a[1]; break;
      case OPS.setLeadingMoveText: s.leading = a[1]; s.x = s.lineX += a[0]; s.y = s.lineY += a[1]; break;
      case OPS.setTextMatrix:
        s.textMatrix = a[0] as M; s.textMatrixScale = Math.hypot(a[0][0], a[0][1]);
        s.x = s.lineX = 0; s.y = s.lineY = 0; break;
      case OPS.nextLine: s.x = s.lineX += 0; s.y = s.lineY += s.leading; break;
      case OPS.showText: this.showText(a[0]); break;
      case OPS.setCharWidth: break;
      case OPS.setCharWidthAndBounds: break;
      case OPS.setStrokeColorN: if (!this.overrideColor) s.stroke = this.patternPaint(a); break;
      case OPS.setFillColorN: if (!this.overrideColor) s.fill = this.patternPaint(a); break;
      case OPS.setStrokeRGBColor: if (!this.overrideColor) s.stroke = { kind: "color", color: a[0] }; break;
      case OPS.setFillRGBColor: if (!this.overrideColor) s.fill = { kind: "color", color: a[0] }; break;
      case OPS.setStrokeTransparent: s.stroke = { kind: "none" }; break;
      case OPS.setFillTransparent: s.fill = { kind: "none" }; break;
      case OPS.shadingFill: this.shadingFill(a[0]); break;
      case OPS.paintFormXObjectBegin: this.formBegin(a[0], a[1]); break;
      case OPS.paintFormXObjectEnd: this.formEnd(); break;
      case OPS.beginGroup: this.beginGroup(a[0]); break;
      case OPS.endGroup: this.endGroup(); break;
      case OPS.beginAnnotation: this.beginAnnotation(a[1], a[2], a[3]); break;
      case OPS.endAnnotation: this.restore(); this.base = this.baseStack.pop() ?? this.base; break;
      case OPS.paintImageXObject: this.paintImageXObject(a[0]); break;
      case OPS.paintInlineImageXObject: this.paintImage(a[0], s.ctm, null); break;
      case OPS.paintImageXObjectRepeat: this.paintImageRepeat(a[0], a[1], a[2], a[3]); break;
      case OPS.paintInlineImageXObjectGroup: this.paintInlineImageGroup(a[0], a[1]); break;
      case OPS.paintImageMaskXObject: this.paintImageMask(a[0], s.ctm); break;
      case OPS.paintImageMaskXObjectGroup: this.paintImageMaskGroup(a[0]); break;
      case OPS.paintImageMaskXObjectRepeat: this.paintImageMaskRepeat(a[0], a[1], a[2], a[3], a[4], a[5]); break;
      case OPS.paintSolidColorImageMask: this.paintSolidColorImageMask(); break;
      case OPS.markPoint: case OPS.markPointProps: break;
      case OPS.beginMarkedContent: this.marked.push({ visible: true, layer: null }); break;
      case OPS.beginMarkedContentProps: this.beginMarkedContentProps(a[0], a[1]); break;
      case OPS.endMarkedContent: this.marked.pop(); this.updateVisible(); break;
      case OPS.beginCompat: case OPS.endCompat: break;
      default: this.shared.approx(`unsupported op ${fn}`);
    }
  }

  private save() {
    this.stack.push(this.state);
    this.state = this.state.clone();
  }

  private restore() {
    const prev = this.stack.pop();
    if (prev) this.state = prev;
    this.pendingClip = null;
  }

  private setGState(entries: [string, any][]) {
    const s = this.state;
    for (const [key, value] of entries) {
      switch (key) {
        case "LW": s.lineWidth = value; break;
        case "LC": s.lineCap = value; break;
        case "LJ": s.lineJoin = value; break;
        case "ML": s.miterLimit = value; break;
        case "D": s.dash = value[0] ?? []; s.dashPhase = value[1] ?? 0; break;
        case "Font": this.setFont(value[0], value[1]); break;
        case "CA": s.strokeAlpha = value; break;
        case "ca": s.fillAlpha = value; break;
        case "BM": s.blend = BLEND[value] ?? "normal"; break;
        case "SMask":
          s.containers = s.containers.filter((c) => !c.key.startsWith("m"));
          if (value && this.pendingMask) {
            s.containers = [...s.containers, { key: this.pendingMask, open: `<g mask="url(#${this.pendingMask})">` }];
          }
          this.pendingMask = null;
          break;
        case "TR": if (value) this.shared.approx("transfer function"); break;
      }
    }
  }

  // ---------------------------------------------------------------- layers

  private beginMarkedContentProps(tag: string, props: any) {
    let visible = true;
    let layer: Container | null = null;
    const layers = this.shared.layers;
    if (tag === "OC" && layers) {
      visible = layers.isVisible(props);
      const ids: string[] = props?.type === "OCG" ? [props.id] : props?.ids ?? [];
      const name = ids.map((id) => layers.names.get(id)).find((n) => n != null);
      if (name != null) {
        const key = `L${props.type === "OCG" ? props.id : JSON.stringify(props.ids ?? props.expression)}`;
        layer = { key, open: `<g inkscape:groupmode="layer" inkscape:label="${esc(name)}">` };
      }
    }
    this.marked.push({ visible, layer });
    this.updateVisible();
  }

  private updateVisible() {
    this.visible = this.marked.every((m) => m.visible);
  }

  // ---------------------------------------------------------------- paths

  /** Path data from pdf.js DrawOPS, transformed by `m` (identity: as is). */
  private pathData(data: Float32Array | null, m: M): string {
    if (!data) return "";
    const out: string[] = [];
    const id = isIdentity(m);
    const p = (x: number, y: number) =>
      id ? `${f(x)} ${f(y)}` : `${f(m[0] * x + m[2] * y + m[4])} ${f(m[1] * x + m[3] * y + m[5])}`;
    for (let i = 0; i < data.length;) {
      switch (data[i++]) {
        case DrawOPS.moveTo: out.push("M" + p(data[i++], data[i++])); break;
        case DrawOPS.lineTo: out.push("L" + p(data[i++], data[i++])); break;
        case DrawOPS.curveTo:
          out.push("C" + p(data[i++], data[i++]) + " " + p(data[i++], data[i++]) + " " + p(data[i++], data[i++]));
          break;
        case DrawOPS.quadraticCurveTo: out.push("Q" + p(data[i++], data[i++]) + " " + p(data[i++], data[i++])); break;
        case DrawOPS.closePath: out.push("Z"); break;
        default: return out.join("");
      }
    }
    return out.join("");
  }

  /**
   * How an element is placed: if the CTM is a similarity, coordinates are baked into page
   * space (no transform attribute; widths scaled by `scale`); otherwise the element keeps the
   * CTM as its transform and its own units.
   */
  private placement(ctm: M): { bake: M; attr: string; scale: number; elementMatrix: M } {
    const k = conformalScale(ctm);
    if (k > 0) return { bake: ctm, attr: "", scale: k, elementMatrix: IDENTITY };
    return { bake: IDENTITY, attr: ` transform="${fm(ctm)}"`, scale: 1, elementMatrix: ctm };
  }

  private constructPath(op: number, data: [Float32Array | null], _minMax: unknown) {
    const path = data?.[0] ?? null;
    const s = this.state;
    const fill = op === OPS.fill || op === OPS.eoFill || op === OPS.fillStroke || op === OPS.eoFillStroke ||
      op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    const stroke = op === OPS.stroke || op === OPS.closeStroke || op === OPS.fillStroke || op === OPS.eoFillStroke ||
      op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
    const evenOdd = op === OPS.eoFill || op === OPS.eoFillStroke || op === OPS.closeEOFillStroke;
    if (op === OPS.rawFillPath) {
      this.paintPath(path, true, false, false);
    } else if ((fill || stroke) && path) {
      this.paintPath(path, fill, stroke, evenOdd);
    }
    if (this.pendingClip) {
      const pl = this.placement(s.ctm);
      const d = this.pathData(path, pl.bake);
      const rule = this.pendingClip === "evenodd" ? ` clip-rule="evenodd"` : "";
      const def = `<path${pl.attr} d="${d || "M0 0"}"${rule}/>`;
      // Patterns re-set the same clip (often the page box) many times: share one definition,
      // and skip a clip that is already in effect.
      let id = this.shared.clipDefs.get(def);
      if (!id) {
        id = this.shared.id("c");
        this.shared.clipDefs.set(def, id);
        this.shared.defs.push(`<clipPath id="${id}">${def}</clipPath>`);
      }
      if (!s.containers.some((c) => c.key === id)) {
        s.containers = [...s.containers, { key: id, open: `<g clip-path="url(#${id})">` }];
      }
      this.pendingClip = null;
    }
  }

  private paintPath(path: Float32Array | null, fill: boolean, stroke: boolean, evenOdd: boolean) {
    if (!this.visible || !path) return;
    const s = this.state;
    const pl = this.placement(s.ctm);
    const d = this.pathData(path, pl.bake);
    if (!d) return;
    const attrs: string[] = [];
    if (fill) {
      const paint = this.paintAttr(s.fill, pl.elementMatrix);
      if (paint === null) fill = false;
      else {
        attrs.push(`fill="${paint}"`);
        if (s.fillAlpha < 1) attrs.push(`fill-opacity="${f(s.fillAlpha)}"`);
        if (evenOdd) attrs.push(`fill-rule="evenodd"`);
      }
    }
    if (!fill) attrs.push(`fill="none"`);
    if (stroke) {
      const paint = this.paintAttr(s.stroke, pl.elementMatrix);
      if (paint !== null) {
        attrs.push(...this.strokeAttrs(s, paint, pl.scale));
      } else stroke = false;
    }
    if (!fill && !stroke) return;
    if (s.blend !== "normal") attrs.push(`style="mix-blend-mode:${s.blend}"`);
    this.emit(`<path${pl.attr} ${attrs.join(" ")} d="${d}"/>`);
  }

  private strokeAttrs(s: GState, paint: string, scale: number): string[] {
    const attrs = [`stroke="${paint}"`];
    // A zero-width line is the thinnest line the device can draw. Projected patterns are drawn
    // at many scales, so give it a fixed hairline in points rather than 0 (which draws nothing).
    const width = s.lineWidth > 0 ? s.lineWidth * scale : HAIRLINE_PT;
    attrs.push(`stroke-width="${f(width, 4)}"`);
    if (s.lineCap) attrs.push(`stroke-linecap="${LINE_CAP[s.lineCap] ?? "butt"}"`);
    if (s.lineJoin) attrs.push(`stroke-linejoin="${LINE_JOIN[s.lineJoin] ?? "miter"}"`);
    else if (s.miterLimit !== 4) attrs.push(`stroke-miterlimit="${f(Math.max(1, s.miterLimit))}"`);
    if (s.dash.length && s.dash.some((v) => v > 0) && s.dash.every((v) => v >= 0)) {
      attrs.push(`stroke-dasharray="${s.dash.map((v) => f(v * scale, 4)).join(" ")}"`);
      if (s.dashPhase) attrs.push(`stroke-dashoffset="${f(s.dashPhase * scale, 4)}"`);
    }
    if (s.strokeAlpha < 1) attrs.push(`stroke-opacity="${f(s.strokeAlpha)}"`);
    return attrs;
  }

  // ---------------------------------------------------------------- paints

  private patternPaint(args: any[]): Paint {
    if (args[0] === "TilingPattern") return { kind: "tiling", ir: args, base: this.base };
    // ["Shading", objId, matrix]
    const ir = this.getObject(args[1]);
    return { kind: "shading", ir, matrix: args[2] ?? null, base: this.base };
  }

  private getObject(data: any): any {
    if (typeof data === "string") return (data.startsWith("g_") ? this.shared.commonObjs : this.shared.objs).get(data);
    return data;
  }

  /** SVG fill/stroke value for a paint, or null for "paint nothing". */
  private paintAttr(p: Paint, elementMatrix: M): string | null {
    switch (p.kind) {
      case "none": return null;
      case "color": return p.color === "transparent" ? null : p.color;
      case "shading": {
        const space = p.matrix ? mul(p.base, p.matrix as M) : p.base;
        return this.shadingPaint(p.ir, mul(inv(elementMatrix), space));
      }
      case "tiling": return this.tilingPaint(p.ir, mul(inv(elementMatrix), p.base));
    }
  }

  /** A gradient for a RadialAxial shading in pattern space `space` (relative to the element). */
  private shadingPaint(ir: any, space: M): string | null {
    if (!ir) return null;
    if (ir[0] === "RadialAxial") {
      const key = `${this.shadingKey(ir)}|${space.join(",")}`;
      let id = this.shared.paintDefs.get(key);
      if (!id) {
        id = this.shared.id("g");
        const [, type, , stops, p0, p1, r0, r1] = ir;
        const stopEls = (stops as [number, string][])
          .map(([o, c]) => `<stop offset="${f(o, 4)}" stop-color="${c}"/>`).join("");
        const common = `id="${id}" gradientUnits="userSpaceOnUse" gradientTransform="${fm(space)}"`;
        this.shared.defs.push(type === "axial"
          ? `<linearGradient ${common} x1="${f(p0[0])}" y1="${f(p0[1])}" x2="${f(p1[0])}" y2="${f(p1[1])}">${stopEls}</linearGradient>`
          : `<radialGradient ${common} fx="${f(p0[0])}" fy="${f(p0[1])}" fr="${f(r0)}" cx="${f(p1[0])}" cy="${f(p1[1])}" r="${f(r1)}">${stopEls}</radialGradient>`);
        this.shared.paintDefs.set(key, id);
      }
      return `url(#${id})`;
    }
    if (ir[0] === "Mesh") {
      this.shared.approx("mesh shading");
      const colors: Uint8Array | number[] = ir[3] ?? [];
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i + 2 < colors.length; i += 3) { r += colors[i]; g += colors[i + 1]; b += colors[i + 2]; n++; }
      if (!n) return null;
      const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, "0");
      return `#${hex(r)}${hex(g)}${hex(b)}`;
    }
    return null; // "Dummy"
  }

  private shadingIds = new WeakMap<object, string>();
  private shadingKey(ir: object): string {
    let k = this.shadingIds.get(ir);
    if (!k) { k = this.shared.id("s"); this.shadingIds.set(ir, k); }
    return k;
  }

  /** An SVG <pattern> for a tiling pattern; `space` maps pattern space to the element. */
  private tilingPaint(ir: any, space: M): string | null {
    const [, color, opList, matrix, bbox, xstep, ystep, paintType] = ir;
    const patSpace = matrix ? mul(space, matrix as M) : space;
    let content = this.shared.tilingContent.get(opList);
    const override = paintType === 2 ? (typeof color === "string" ? color : this.currentColor()) : null;
    const contentKey = override ? null : opList;
    if (content === undefined || override) {
      const nested = new SvgGraphics(this.shared, IDENTITY, override);
      nested.execute(opList);
      content = nested.finish();
      if (contentKey) this.shared.tilingContent.set(contentKey, content);
    }
    const key = `t|${this.shadingKey(opList)}|${override}|${patSpace.join(",")}`;
    let id = this.shared.paintDefs.get(key);
    if (!id) {
      id = this.shared.id("p");
      const [x0, y0, x1, y1] = bbox as number[];
      const w = Math.abs(xstep) || x1 - x0;
      const h = Math.abs(ystep) || y1 - y0;
      this.shared.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" x="${f(x0)}" y="${f(y0)}" width="${f(w, 4)}" height="${f(h, 4)}" patternTransform="${fm(patSpace)}">${content}</pattern>`);
      this.shared.paintDefs.set(key, id);
    }
    return `url(#${id})`;
  }

  private currentColor(): string {
    const fill = this.state.fill;
    return fill.kind === "color" ? fill.color : "#000000";
  }

  private shadingFill(objId: string) {
    if (!this.visible) return;
    const s = this.state;
    const ir = this.getObject(objId);
    // Fill the whole area the current clip allows. The rect is in page space (no transform),
    // so the gradient's space is the CTM itself.
    const paint = this.shadingPaint(ir, s.ctm);
    if (!paint) return;
    const big = 1e5;
    const opacity = s.fillAlpha < 1 ? ` fill-opacity="${f(s.fillAlpha)}"` : "";
    const blend = s.blend !== "normal" ? ` style="mix-blend-mode:${s.blend}"` : "";
    this.emit(`<rect x="${-big}" y="${-big}" width="${2 * big}" height="${2 * big}" fill="${paint}"${opacity}${blend}/>`);
  }

  // ---------------------------------------------------------------- forms, groups, annotations

  private clipRect(bbox: number[]) {
    const [x0, y0, x1, y1] = bbox;
    const rect = new Float32Array([DrawOPS.moveTo, x0, y0, DrawOPS.lineTo, x1, y0, DrawOPS.lineTo, x1, y1,
      DrawOPS.lineTo, x0, y1, DrawOPS.closePath]);
    this.pendingClip = "nonzero";
    this.constructPath(OPS.endPath, [rect], null);
  }

  private formBegin(matrix: number[] | null, bbox: number[] | null) {
    if (!this.visible) { this.formKinds.push(false); return; }
    this.formKinds.push(true);
    this.save();
    this.baseStack.push(this.base);
    if (matrix) this.state.ctm = mul(this.state.ctm, matrix as M);
    this.base = this.state.ctm;
    if (bbox) this.clipRect(bbox);
  }

  private formEnd() {
    if (!this.formKinds.pop()) return;
    this.restore();
    this.base = this.baseStack.pop() ?? this.base;
  }

  private beginGroup(group: any) {
    if (!this.visible) { this.groupKinds.push("skip"); return; }
    this.save();
    if (group.smask) {
      // The contents of a soft mask: capture into a <mask>, applied when a later ExtGState
      // sets SMask.
      this.groupKinds.push("mask");
      this.maskInfo.push({ id: this.shared.id("m"), smask: group.smask });
      this.frames.push({ body: [], open: [] });
      this.state.containers = [];
      this.state.fillAlpha = this.state.strokeAlpha = 1;
      this.state.blend = "normal";
      this.groupBBoxClip(group);
      return;
    }
    this.groupKinds.push("group");
    this.groupBBoxClip(group);
    const s = this.state;
    if (s.fillAlpha < 1 || s.blend !== "normal") {
      const id = this.shared.id("o");
      const attrs = [s.fillAlpha < 1 ? `opacity="${f(s.fillAlpha)}"` : "", s.blend !== "normal" ? `style="mix-blend-mode:${s.blend}"` : ""];
      s.containers = [...s.containers, { key: id, open: `<g ${attrs.filter(Boolean).join(" ")}>` }];
    }
    s.fillAlpha = s.strokeAlpha = 1;
    s.blend = "normal";
  }

  /**
   * Clips to the group's /BBox, as CanvasGraphics.beginGroup does. pdf.js passes a form's
   * bbox here (and null to paintFormXObjectBegin) when the form is a transparency group.
   */
  private groupBBoxClip(group: any) {
    const b = group.bbox;
    if (!b) return;
    const bbox = [b[0], b[1], b[2], b[3]];
    if (group.matrix) {
      const saved = this.state.ctm;
      this.state.ctm = mul(saved, group.matrix as M);
      this.clipRect(bbox);
      this.state.ctm = saved;
    } else this.clipRect(bbox);
  }

  private endGroup() {
    const kind = this.groupKinds.pop();
    if (kind === "skip" || kind === undefined) return;
    if (kind === "mask") {
      const fr = this.frames.pop()!;
      const { id, smask } = this.maskInfo.pop()!;
      const content = this.closeFrame(fr);
      const alpha = smask.subtype === "Alpha";
      // The colour the mask starts from. pdf.js gives it as "#rrggbb" (older versions: [r, g, b]).
      // Black is the SVG default (outside the content, a luminosity mask is 0), so it needs no rect.
      let backdrop = "";
      const backdropColor = maskBackdropColor(smask.backdrop);
      if (!alpha && backdropColor && backdropColor !== "#000000") {
        backdrop = `<rect x="-1e5" y="-1e5" width="2e5" height="2e5" fill="${backdropColor}"/>`;
      }
      if (smask.transferMap) this.shared.approx("soft mask transfer function");
      this.shared.defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="-1e5" y="-1e5" width="2e5" height="2e5"${alpha ? ` style="mask-type:alpha"` : ""}>${backdrop}${content}</mask>`);
      this.restore();
      this.pendingMask = id;
      return;
    }
    this.restore();
  }

  private beginAnnotation(rect: number[] | null, transform: number[], matrix: number[]) {
    this.save();
    this.baseStack.push(this.base);
    const fresh = new GState();
    fresh.ctm = this.pageTransform;
    this.state = fresh;
    if (rect) this.clipRect(rect);
    this.state.ctm = mul(mul(this.state.ctm, transform as M), matrix as M);
    this.base = this.state.ctm;
  }

  pageTransform: M = IDENTITY;

  // ---------------------------------------------------------------- text

  private setFont(fontRefName: string, size: number) {
    const s = this.state;
    const font = this.shared.commonObjs.get(fontRefName);
    s.font = font;
    s.fontMatrix = font?.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0];
    if (size < 0) { size = -size; s.fontDirection = -1; } else s.fontDirection = 1;
    s.fontSize = size;
  }

  private showText(glyphs: any[]) {
    const s = this.state;
    const font = s.font;
    if (!font) return;
    if (font.isType3Font) { this.showType3Text(glyphs); return; }
    const fontSize = s.fontSize;
    if (fontSize === 0) return;
    const fontDirection = s.fontDirection;
    const textHScale = s.textHScale * fontDirection;
    const vertical = !!font.vertical;
    const spacingDir = vertical ? 1 : -1;
    const widthAdvanceScale = fontSize * s.fontMatrix[0];

    // Text space → page, as CanvasGraphics.showText sets up the context.
    let T = s.ctm;
    if (s.textMatrix) T = mul(T, s.textMatrix);
    T = mul(T, [1, 0, 0, 1, s.x, s.y + s.textRise]);
    T = mul(T, [textHScale, 0, 0, fontDirection > 0 ? -1 : 1, 0, 0]);

    const chars: string[] = [];
    const xs: number[] = [];
    const ys: number[] = [];
    // Glyphs with no usable character (fonts without a character map give control codes or
    // private-use code points): drawn as their outlines instead, since as text they would show
    // as nothing or as boxes.
    const outlines: { fontChar: string; gx: number; gy: number }[] = [];
    let x = 0;
    let prevEnd: number | null = null;
    for (const glyph of glyphs) {
      if (typeof glyph === "number") { x += (spacingDir * glyph * fontSize) / 1000; continue; }
      const spacing = (glyph.isSpace ? s.wordSpacing : 0) + s.charSpacing;
      let width = glyph.width;
      let gx: number, gy: number;
      if (vertical) {
        const vm = glyph.vmetric;
        gx = -vm[1] * widthAdvanceScale;
        gy = x + vm[2] * widthAdvanceScale;
        width = -vm[0];
      } else { gx = x; gy = 0; }
      // pdf.js only draws glyphs the font has. A space needs no glyph, so keep it either way
      // (subset fonts often leave the space out).
      const unicode = String(glyph.unicode ?? "");
      if (glyph.isInFont || font.missingFile || (unicode && /^\s+$/.test(unicode))) {
        let text = [...unicode].filter((c) => XML_OK.test(c));
        if (glyph.isInFont && !text.some(isReadable) && !/^\s+$/.test(unicode)) {
          outlines.push({ fontChar: glyph.fontChar, gx, gy });
          text = [];
        }
        // Many PDFs have no space characters: words are separated by moving the next one over
        // (TJ adjustments). Put a space where that gap is wider than a fifth of the font size, as
        // MuPDF does, so the text reads as words and tools that ignore per-character positions
        // (svg2pdf.js) still separate them.
        if (!vertical && prevEnd !== null && text.length && chars.length &&
            !/\s/.test(chars[chars.length - 1]) && !/\s/.test(text[0]) && gx - prevEnd > 0.2 * fontSize) {
          chars.push(" ");
          xs.push(prevEnd);
          ys.push(0);
        }
        for (let k = 0; k < text.length; k++) {
          chars.push(text[k]);
          // Several characters for one glyph (a ligature): spread them across its width.
          xs.push(vertical ? gx : gx + (k * width * widthAdvanceScale) / text.length);
          ys.push(gy);
        }
      }
      // Where the next glyph starts when nothing moves it: after this one plus character spacing.
      if (!vertical) prevEnd = gx + width * widthAdvanceScale + s.charSpacing * fontDirection;
      x += vertical ? width * widthAdvanceScale - spacing * fontDirection : width * widthAdvanceScale + spacing * fontDirection;
    }
    if (vertical) s.y -= x; else s.x += x * textHScale;

    if (!this.visible || (chars.length === 0 && outlines.length === 0)) return;
    const mode = s.textRenderingMode;
    if (mode & TextRenderingMode.ADD_TO_PATH_FLAG) this.shared.approx("text clip");
    const fillStroke = mode & TextRenderingMode.FILL_STROKE_MASK;
    if (fillStroke === TextRenderingMode.INVISIBLE) return;
    const doFill = fillStroke === TextRenderingMode.FILL || fillStroke === TextRenderingMode.FILL_STROKE;
    const doStroke = fillStroke === TextRenderingMode.STROKE || fillStroke === TextRenderingMode.FILL_STROKE;
    if (outlines.length) this.paintGlyphOutlines(font, outlines, T, fontSize, doFill, doStroke);
    if (chars.length === 0 || chars.every((c) => c === " ")) return;

    // Text is written the way MuPDF writes it: the run's first character as the <text>'s
    // translation, the characters' positions relative to it on a <tspan>. svg2pdf.js (the app's
    // PDF export) only honours that shape: it ignores per-character positions after the first and
    // collapses spaces when absolute x lists sit on <text>. A plain scale is folded into the font
    // size; any other transform stays in the matrix.
    let size = fontSize;
    let anchor: M;
    let px: number[], py: number[];
    let strokeScale = conformalScale(s.ctm) || 1;
    if (T[1] === 0 && T[2] === 0 && T[0] > 0 && Math.abs(T[0] - T[3]) < 1e-9 * T[0]) {
      size = fontSize * T[0];
      const ax = T[0] * xs[0] + T[4];
      const ay = T[3] * ys[0] + T[5];
      anchor = [1, 0, 0, 1, ax, ay];
      px = xs.map((v) => T[0] * v + T[4] - ax);
      py = ys.map((v) => T[3] * v + T[5] - ay);
    } else {
      anchor = mul(T, [1, 0, 0, 1, xs[0], ys[0]]);
      px = xs.map((v) => v - xs[0]);
      py = ys.map((v) => v - ys[0]);
      strokeScale = 1 / (s.textMatrixScale || 1);
    }
    const transform = ` transform="${fm(anchor)}"`;
    const elementMatrix: M = anchor;
    const attrs: string[] = [];
    const fam = fontAttrs(font);
    attrs.push(`font-family="${esc(fam.family)}"`);
    if (fam.weight) attrs.push(`font-weight="${fam.weight}"`);
    if (fam.italic) attrs.push(`font-style="italic"`);
    attrs.push(`font-size="${f(size, 4)}"`);
    let anyPaint = false;
    if (doFill) {
      const paint = this.paintAttr(s.fill, elementMatrix);
      if (paint) {
        anyPaint = true;
        attrs.push(`fill="${paint}"`);
        if (s.fillAlpha < 1) attrs.push(`fill-opacity="${f(s.fillAlpha)}"`);
      } else attrs.push(`fill="none"`);
    } else attrs.push(`fill="none"`);
    if (doStroke) {
      const paint = this.paintAttr(s.stroke, elementMatrix);
      if (paint) { anyPaint = true; attrs.push(...this.strokeAttrs(s, paint, strokeScale)); }
    }
    if (!anyPaint) return;
    if (s.blend !== "normal") attrs.push(`style="mix-blend-mode:${s.blend}"`);
    const sameY = py.every((v) => Math.abs(v - py[0]) < 5e-4);
    const xAttr = px.map((v) => f(v)).join(" ");
    const yAttr = sameY ? f(py[0]) : py.map((v) => f(v)).join(" ");
    const content = esc(chars.join(""));
    this.emit(`<text${transform} xml:space="preserve" ${attrs.join(" ")}><tspan x="${xAttr}" y="${yAttr}">${content}</tspan></text>`);
  }

  /**
   * Draws glyphs as filled/stroked paths from pdf.js's glyph outlines (sent to commonObjs as
   * "<font>_path_<char>" because fonts are loaded with disableFontFace). One <path> per run.
   */
  private paintGlyphOutlines(font: any, outlines: { fontChar: string; gx: number; gy: number }[], T: M, fontSize: number, doFill: boolean, doStroke: boolean) {
    const s = this.state;
    const pl = this.placement(T);
    const parts: string[] = [];
    for (const { fontChar, gx, gy } of outlines) {
      const id = `${font.loadedName}_path_${fontChar}`;
      if (!this.shared.commonObjs.has(id)) continue;
      const path = this.shared.commonObjs.get(id)?.path;
      if (!path) continue;
      // Outline units are ems, y up: place at the glyph origin, scaled by the font size.
      const glyphMatrix: M = [fontSize, 0, 0, -fontSize, gx, gy];
      parts.push(this.pathData(path, pl.attr ? glyphMatrix : mul(T, glyphMatrix)));
    }
    if (!parts.length) {
      this.shared.approx("glyph without character or outline");
      return;
    }
    const attrs: string[] = [];
    let any = false;
    const fill = doFill ? this.paintAttr(s.fill, pl.elementMatrix) : null;
    if (fill) {
      any = true;
      attrs.push(`fill="${fill}"`);
      if (s.fillAlpha < 1) attrs.push(`fill-opacity="${f(s.fillAlpha)}"`);
    } else attrs.push(`fill="none"`);
    const stroke = doStroke ? this.paintAttr(s.stroke, pl.elementMatrix) : null;
    if (stroke) {
      any = true;
      attrs.push(...this.strokeAttrs(s, stroke, pl.attr ? 1 / (s.textMatrixScale || 1) : conformalScale(s.ctm) || 1));
    }
    if (!any) return;
    if (s.blend !== "normal") attrs.push(`style="mix-blend-mode:${s.blend}"`);
    this.emit(`<path${pl.attr} ${attrs.join(" ")} d="${parts.join("")}"/>`);
  }

  private showType3Text(glyphs: any[]) {
    const s = this.state;
    const font = s.font;
    const fontSize = s.fontSize;
    if (s.textRenderingMode === TextRenderingMode.INVISIBLE || fontSize === 0) return;
    const fontDirection = s.fontDirection;
    const spacingDir = font.vertical ? 1 : -1;
    const textHScale = s.textHScale * fontDirection;
    const fontMatrix = (font.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0]) as M;
    let T = s.ctm;
    if (s.textMatrix) T = mul(T, s.textMatrix);
    T = mul(T, [1, 0, 0, 1, s.x, s.y + s.textRise]);
    T = mul(T, [textHScale, 0, 0, fontDirection, 0, 0]);
    const procs = font.charProcOperatorList;
    for (const glyph of glyphs) {
      if (typeof glyph === "number") {
        const d = (spacingDir * glyph * fontSize) / 1000;
        T = mul(T, [1, 0, 0, 1, d, 0]);
        s.x += d * textHScale;
        continue;
      }
      const spacing = (glyph.isSpace ? s.wordSpacing : 0) + s.charSpacing;
      const opList = procs?.get ? procs.get(glyph.operatorListId) : procs?.[glyph.operatorListId];
      if (opList && this.visible) {
        this.save();
        this.state.ctm = mul(mul(T, [fontSize, 0, 0, fontSize, 0, 0]), fontMatrix);
        if (opList.fnArray[0] === OPS.setCharWidth) this.state.fillAlpha = this.state.strokeAlpha = 1;
        // A glyph's own text state must not leak into the outer text object.
        const saved = this.stack.length;
        this.execute(opList);
        while (this.stack.length > saved) this.restore();
        this.restore();
      }
      const width = (glyph.width * fontMatrix[0]) * fontSize + spacing;
      T = mul(T, [1, 0, 0, 1, width, 0]);
      s.x += width * textHScale;
    }
  }

  // ---------------------------------------------------------------- images

  /** Matrix that places a w×h image (top row first) on the unit square of `ctm`. */
  private static imageMatrix(ctm: M, w: number, h: number): M {
    return mul(ctm, [1 / w, 0, 0, -1 / h, 0, 1]);
  }

  private paintImageXObject(objId: string) {
    if (!this.visible) return;
    const img = this.getObject(objId);
    if (!img) return;
    this.paintImage(img, this.state.ctm, objId);
  }

  private paintImage(img: any, ctm: M, cacheKey: string | null) {
    if (!this.visible || !img) return;
    const { width: w, height: h } = img;
    if (!w || !h) return;
    let id = cacheKey ? this.shared.imageDefs.get(cacheKey) : undefined;
    if (!id) {
      id = this.shared.id("i");
      const href = this.shared.imageHref(encodedImage(img));
      // Like pdf.js's canvas: an image without /Interpolate that is shown larger than its
      // pixels (under 150 ppi here, a typical projection resolution) gets hard pixel edges.
      const m = SvgGraphics.imageMatrix(ctm, w, h);
      const ppi = 72 / Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]), 1e-9);
      const rendering = !img.interpolate && ppi < 150 ? ` image-rendering="optimizeSpeed"` : "";
      this.shared.defs.push(`<image id="${id}" width="${w}" height="${h}" preserveAspectRatio="none"${rendering} xlink:href="${href}"/>`);
      if (cacheKey) this.shared.imageDefs.set(cacheKey, id);
    }
    this.emitUse(id, SvgGraphics.imageMatrix(ctm, w, h));
  }

  private emitUse(id: string, m: M) {
    const s = this.state;
    const attrs: string[] = [];
    if (s.fillAlpha < 1) attrs.push(`opacity="${f(s.fillAlpha)}"`);
    if (s.blend !== "normal") attrs.push(`style="mix-blend-mode:${s.blend}"`);
    this.emit(`<use xlink:href="#${id}" transform="${fm(m)}"${attrs.length ? " " + attrs.join(" ") : ""}/>`);
  }

  private paintImageRepeat(objId: string, scaleX: number, scaleY: number, positions: number[]) {
    if (!this.visible) return;
    const img = this.getObject(objId);
    if (!img) return;
    for (let i = 0; i < positions.length; i += 2) {
      this.paintImage(img, mul(this.state.ctm, [scaleX, 0, 0, scaleY, positions[i], positions[i + 1]]), objId);
    }
  }

  private paintInlineImageGroup(img: any, map: { transform: M; x: number; y: number; w: number; h: number }[]) {
    if (!this.visible) return;
    const key = `inline${this.shared.id("")}`;
    for (const entry of map) {
      if (entry.x !== 0 || entry.y !== 0 || entry.w !== img.width || entry.h !== img.height) this.shared.approx("inline image group tile");
      this.paintImage(img, mul(this.state.ctm, entry.transform), key);
    }
  }

  /** Stencil mask painted with the fill colour. */
  private paintImageMask(img: any, ctm: M) {
    if (!this.visible) return;
    const data = this.getObject(img.data) ?? img;
    const src = data?.data ? data : img;
    const { width: w, height: h } = src;
    if (!w || !h) return;
    const color = this.fillColorForMask();
    if (!color) return;
    const key = `mask|${typeof img.data === "string" ? img.data : ""}|${color}`;
    let id = typeof img.data === "string" ? this.shared.imageDefs.get(key) : undefined;
    if (!id) {
      id = this.shared.id("i");
      const href = this.shared.imageHref(encodedMask(src, color));
      const m = SvgGraphics.imageMatrix(ctm, w, h);
      const ppi = 72 / Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]), 1e-9);
      const rendering = !src.interpolate && ppi < 150 ? ` image-rendering="optimizeSpeed"` : "";
      this.shared.defs.push(`<image id="${id}" width="${w}" height="${h}" preserveAspectRatio="none"${rendering} xlink:href="${href}"/>`);
      if (typeof img.data === "string") this.shared.imageDefs.set(key, id);
    }
    this.emitUse(id, SvgGraphics.imageMatrix(ctm, w, h));
  }

  private fillColorForMask(): string | null {
    const fill = this.state.fill;
    if (fill.kind === "color") return fill.color === "transparent" ? null : fill.color;
    if (fill.kind === "none") return null;
    this.shared.approx("pattern-filled image mask");
    return "#808080";
  }

  private paintImageMaskGroup(images: any[]) {
    if (!this.visible) return;
    for (const image of images) this.paintImageMask(image, mul(this.state.ctm, image.transform));
  }

  private paintImageMaskRepeat(img: any, scaleX: number, skewX: number, skewY: number, scaleY: number, positions: number[]) {
    if (!this.visible) return;
    for (let i = 0; i < positions.length; i += 2) {
      this.paintImageMask(img, mul(this.state.ctm, [scaleX, skewX, skewY, scaleY, positions[i], positions[i + 1]]));
    }
  }

  private paintSolidColorImageMask() {
    if (!this.visible) return;
    const unit = new Float32Array([DrawOPS.moveTo, 0, 0, DrawOPS.lineTo, 1, 0, DrawOPS.lineTo, 1, 1, DrawOPS.lineTo, 0, 1, DrawOPS.closePath]);
    this.paintPath(unit, true, false, false);
  }

  // ---------------------------------------------------------------- result

  /** Closes everything and returns the body markup. */
  finish(): string {
    while (this.frames.length > 1) this.closeFrame(this.frames.pop()!);
    return this.closeFrame(this.frames[0]);
  }

  static async render(
    opList: { fnArray: number[]; argsArray: any[] },
    options: { width: number; height: number; transform: M; objs: PdfjsObjs; commonObjs: PdfjsObjs; layers: LayerInfo | null }
  ): Promise<{ svg: string; stats: RenderStats }> {
    const shared = new Shared(options.objs, options.commonObjs, options.layers);
    const gfx = new SvgGraphics(shared, options.transform);
    gfx.pageTransform = options.transform;
    gfx.execute(opList);
    const body = gfx.finish();
    const images = await Promise.all(shared.images);
    const fill = (s: string) => s.replace(/\u0000(\d+)\u0000/g, (_, i) => images[Number(i)]);
    const w = f(options.width, 4);
    const h = f(options.height, 4);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
      `xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" version="1.1" ` +
      `width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">\n` +
      (shared.defs.length ? `<defs>\n${fill(shared.defs.join("\n"))}\n</defs>\n` : "") +
      `<g>\n${fill(body)}\n</g>\n</svg>\n`;
    return { svg, stats: shared.stats };
  }
}

/** Width of a PDF zero-width ("thinnest possible") line, in points. */
const HAIRLINE_PT = 0.25;

// ---------------------------------------------------------------- fonts

const GENERIC: Record<string, string> = { "sans-serif": "sans-serif", serif: "serif", monospace: "monospace" };

/** font-family / weight / style from the PDF font name, e.g. "ABCDEF+Arial-BoldItalicMT". */
function fontAttrs(font: any): { family: string; weight: string | null; italic: boolean } {
  const raw = String(font.name ?? font.loadedName ?? "").replace(/^[A-Z]{6}\+/, "");
  const [base, style = ""] = raw.split(/[-,]/, 2);
  const lower = raw.toLowerCase();
  const families: string[] = [];
  const cleanBase = base.replace(/(MT|PS|PSMT)$/, "");
  const spaced = cleanBase.replace(/([a-z])([A-Z])/g, "$1 $2");
  const quote = (n: string) => (/^[A-Za-z][A-Za-z0-9-]*$/.test(n) ? n : `'${n.replace(/'/g, "")}'`);
  if (raw) families.push(raw);
  if (cleanBase && cleanBase !== raw) families.push(cleanBase);
  if (spaced !== cleanBase) families.push(spaced);
  if (/^helvetica|^arial/i.test(cleanBase)) families.push("Helvetica", "Arial");
  if (/^times/i.test(cleanBase)) families.push("Times New Roman", "Times");
  if (/^courier/i.test(cleanBase)) families.push("Courier New", "Courier");
  const generic = GENERIC[font.fallbackName] ?? (/serif/i.test(lower) && !/sans/i.test(lower) ? "serif" : "sans-serif");
  families.push(generic);
  const s = (style + " " + (style ? "" : lower)).toLowerCase();
  let weight: string | null = null;
  if (font.black || /black|heavy/.test(s)) weight = "900";
  else if (/extrabold|ultrabold/.test(s)) weight = "800";
  else if (/semibold|demibold|demi/.test(s)) weight = "600";
  else if (font.bold || /bold/.test(s)) weight = "bold";
  else if (/medium/.test(s)) weight = "500";
  else if (/light|thin/.test(s)) weight = "300";
  const italic = !!font.italic || /italic|oblique/.test(s);
  return { family: [...new Set(families)].map(quote).join(", "), weight, italic };
}

// ---------------------------------------------------------------- image encoding

/**
 * Encoded images by pdf.js image object. pdf.js keeps a page's decoded images on the page, and
 * the app renders the same page several times (thumbnail, styles, view), so each image is
 * encoded once rather than on every render.
 */
const imageCache = new WeakMap<object, Promise<string>>();
const maskCache = new WeakMap<object, Map<string, Promise<string>>>();

function encodedImage(img: any): Promise<string> {
  let p = imageCache.get(img);
  if (!p) {
    p = imageToDataUrl(img);
    imageCache.set(img, p);
  }
  return p;
}

function encodedMask(img: any, color: string): Promise<string> {
  let byColor = maskCache.get(img);
  if (!byColor) {
    byColor = new Map();
    maskCache.set(img, byColor);
  }
  let p = byColor.get(color);
  if (!p) {
    p = maskToPngDataUrl(img, color);
    byColor.set(color, p);
  }
  return p;
}

async function imageToDataUrl(img: any): Promise<string> {
  const { width: w, height: h, kind, data } = img;
  let png: Uint8Array;
  if (kind === ImageKind.GRAYSCALE_1BPP) {
    // 1 bit per pixel, rows padded to bytes: 0 = black, 1 = white.
    const out = new Uint8Array(w * h);
    const rowBytes = (w + 7) >> 3;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) out[y * w + x] = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0;
    }
    png = await encodePng(out, w, h, 1);
  } else if (kind === ImageKind.RGB_24BPP) {
    const rgb = data.subarray(0, w * h * 3);
    // pdf.js hands over decoded pixels, not the PDF's JPEG data. Re-encoding a photo as PNG makes
    // it several times larger and slower than the JPEG MuPDF passed through, so photos (opaque,
    // reasonably large, many colours) go back to JPEG where the platform can encode one.
    if (w * h >= 65536 && looksPhotographic(rgb, w, h)) {
      const jpeg = await encodeJpeg(rgb, w, h);
      if (jpeg) return "data:image/jpeg;base64," + base64(jpeg);
    }
    png = await encodePng(rgb, w, h, 3);
  } else {
    png = await encodePng(data.subarray(0, w * h * 4), w, h, 4);
  }
  return "data:image/png;base64," + base64(png);
}

function parseColor(color: string): [number, number, number] {
  const m = color.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  if (m) return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
  return [0, 0, 0];
}

/** A stencil mask (1 bpp, 0 = paint) as an RGBA PNG in `color`. */
async function maskToPngDataUrl(img: any, color: string): Promise<string> {
  const { width: w, height: h, data } = img;
  const [r, g, b] = parseColor(color);
  const out = new Uint8Array(w * h * 4);
  const rowBytes = (w + 7) >> 3;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bit = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
      const o = (y * w + x) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = bit ? 0 : 255;
    }
  }
  return "data:image/png;base64," + base64(await encodePng(out, w, h, 4));
}

/** A soft mask's backdrop colour as "#rrggbb", or null if missing or unreadable. */
export function maskBackdropColor(bc: unknown): string | null {
  if (typeof bc === "string") return /^#[0-9a-f]{6}$/i.test(bc) ? bc.toLowerCase() : null;
  if (bc && typeof (bc as ArrayLike<number>).length === "number" && (bc as ArrayLike<number>).length >= 3) {
    const v = Array.from(bc as ArrayLike<number>).slice(0, 3).map(Number);
    if (v.some((x) => !Number.isFinite(x))) return null;
    return "#" + v.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("");
  }
  return null;
}
