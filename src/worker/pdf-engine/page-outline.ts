import { OPS, DrawOPS } from "@/lib/pdfjs-svg/ops";
import type { PdfjsPage } from "@/lib/pdfjs-svg";
import type { EdgeCut, PageOutline, PageLabel, Side } from "@/lib/auto-stitch";

/**
 * What auto stitch needs from a page: where its lines run off the page (or off the box the page
 * clips its drawing to), and its text. Read from pdf.js's operator list, without making an SVG.
 */

type M = [number, number, number, number, number, number];
interface Box { x0: number; y0: number; x1: number; y1: number }

const mul = (a: M, b: number[]): M => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

/** How close to the box an end must be to count as on it, in points. */
const ON_BOX = 0.35;
/** Straight pieces a curve is cut into. */
const CURVE_STEPS = 12;
/** A line this close to parallel with a side runs along it rather than off it. */
const MIN_CROSSING = (4 * Math.PI) / 180;
/** A drawn box at least this share of the page each way is a frame round the pattern area. */
const FRAME_SHARE = 0.5;
/** Marks are kept from this share of the page's shorter side in from each edge. */
const MARK_BAND = 0.12;
const MIN_MARK = 2;
const MAX_MARKS = 300;
const MAX_STOPS = 4000;
/** Only short text can be a page's number or its place in the grid ("12", "B3"). */
const MAX_LABEL_LENGTH = 6;
const MAX_LABELS = 300;
const STROKES: ReadonlySet<number> = new Set([
  OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke,
]);
const CLOSES: ReadonlySet<number> = new Set([OPS.closeStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);

interface PdfjsTextPage extends PdfjsPage {
  getTextContent(): Promise<{ items: { str?: string; transform?: number[]; height?: number }[] }>;
}

class Outliner {
  cuts: EdgeCut[] = [];
  /** Straight lines near the page's edges, as x0, y0, x1, y1…: borders and registration marks. */
  marks: number[] = [];
  private seen = new Set<string>();
  /** Boxes drawn around the page's pattern area. */
  private frames: Box[] = [];
  /** Where lines stop inside the page, as x, y, angle…: they may stop on a frame. */
  private stops: number[] = [];
  private band: number;
  private ctm: M;
  private clip: Box;
  private stack: { ctm: M; clip: Box }[] = [];
  private pendingClip = false;
  private skipDepth = 0;

  constructor(private width: number, private height: number, base: M) {
    this.ctm = base;
    this.clip = { x0: 0, y0: 0, x1: width, y1: height };
    this.band = Math.min(width, height) * MARK_BAND;
  }

  /** Lines that stop on a frame drawn round the pattern area run off the page there, as at a clip box. */
  finish() {
    for (const frame of this.frames) {
      for (let i = 0; i < this.stops.length; i += 3) this.end(this.stops[i], this.stops[i + 1], this.stops[i + 2], frame);
    }
  }

  run(fnArray: number[], argsArray: any[]) {
    for (let i = 0; i < fnArray.length; i++) {
      const a = argsArray[i] ?? [];
      switch (fnArray[i]) {
        case OPS.save: case OPS.beginGroup: this.save(); break;
        case OPS.restore: case OPS.endGroup: this.restore(); break;
        case OPS.transform: this.ctm = mul(this.ctm, a); break;
        case OPS.paintFormXObjectBegin:
          this.save();
          if (a[0]) this.ctm = mul(this.ctm, a[0]);
          if (a[1]) this.clipTo(this.boxOf([a[1][0], a[1][1], a[1][2], a[1][1], a[1][2], a[1][3], a[1][0], a[1][3]]));
          break;
        case OPS.paintFormXObjectEnd: this.restore(); break;
        // Annotations (notes, form fields) aren't part of the pattern.
        case OPS.beginAnnotation: this.skipDepth++; break;
        case OPS.endAnnotation: this.skipDepth = Math.max(0, this.skipDepth - 1); break;
        case OPS.clip: case OPS.eoClip: this.pendingClip = true; break;
        case OPS.constructPath: this.path(a[0], a[1]?.[0] ?? null); break;
      }
    }
  }

  private save() { this.stack.push({ ctm: this.ctm, clip: this.clip }); }

  private restore() {
    const prev = this.stack.pop();
    if (prev) { this.ctm = prev.ctm; this.clip = prev.clip; }
    this.pendingClip = false;
  }

  private clipTo(b: Box) {
    this.clip = {
      x0: Math.max(this.clip.x0, b.x0), y0: Math.max(this.clip.y0, b.y0),
      x1: Math.min(this.clip.x1, b.x1), y1: Math.min(this.clip.y1, b.y1),
    };
  }

  /** The box around points given in the current drawing's units, in page units. */
  private boxOf(flat: number[]): Box {
    const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const x = this.ctm[0] * flat[i] + this.ctm[2] * flat[i + 1] + this.ctm[4];
      const y = this.ctm[1] * flat[i] + this.ctm[3] * flat[i + 1] + this.ctm[5];
      b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y);
      b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y);
    }
    return b;
  }

  private path(op: number, data: Float32Array | null) {
    if (!data) { this.pendingClip = false; return; }
    const subpaths = this.flatten(data, CLOSES.has(op));
    if (STROKES.has(op) && this.skipDepth === 0 && this.clip.x1 > this.clip.x0 && this.clip.y1 > this.clip.y0) {
      for (const sp of subpaths) this.trace(sp.points, sp.closed);
    }
    if (this.pendingClip) {
      // The box around the clip shape. Tiles are clipped to rectangles, where this is exact.
      const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const sp of subpaths) for (let i = 0; i < sp.points.length; i += 2) {
        b.x0 = Math.min(b.x0, sp.points[i]); b.x1 = Math.max(b.x1, sp.points[i]);
        b.y0 = Math.min(b.y0, sp.points[i + 1]); b.y1 = Math.max(b.y1, sp.points[i + 1]);
      }
      if (b.x1 >= b.x0) this.clipTo(b);
      this.pendingClip = false;
    }
  }

  /** The path as runs of points (x, y, x, y…) in page units, curves cut into straight pieces. */
  private flatten(data: Float32Array, closeAll: boolean): { points: number[]; closed: boolean }[] {
    const out: { points: number[]; closed: boolean }[] = [];
    let cur: { points: number[]; closed: boolean } | null = null;
    let lx = 0, ly = 0;
    const m = this.ctm;
    const add = (x: number, y: number) => {
      cur!.points.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
      lx = x; ly = y;
    };
    const start = (x: number, y: number) => {
      cur = { points: [], closed: closeAll };
      out.push(cur);
      add(x, y);
    };
    for (let i = 0; i < data.length;) {
      const code = data[i++];
      if (code === DrawOPS.moveTo) {
        start(data[i++], data[i++]);
      } else if (code === DrawOPS.lineTo) {
        if (!cur) start(lx, ly);
        add(data[i++], data[i++]);
      } else if (code === DrawOPS.curveTo) {
        if (!cur) start(lx, ly);
        const x0 = lx, y0 = ly;
        const x1 = data[i++], y1 = data[i++], x2 = data[i++], y2 = data[i++], x3 = data[i++], y3 = data[i++];
        for (let k = 1; k <= CURVE_STEPS; k++) {
          const t = k / CURVE_STEPS, u = 1 - t;
          const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
          add(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3);
        }
      } else if (code === DrawOPS.quadraticCurveTo) {
        if (!cur) start(lx, ly);
        const x0 = lx, y0 = ly;
        const x1 = data[i++], y1 = data[i++], x2 = data[i++], y2 = data[i++];
        for (let k = 1; k <= CURVE_STEPS; k++) {
          const t = k / CURVE_STEPS, u = 1 - t;
          add(u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2);
        }
      } else if (code === DrawOPS.closePath) {
        if (cur) (cur as { closed: boolean }).closed = true;
        cur = null;
      } else {
        break;
      }
    }
    return out;
  }

  /** A box drawn with four straight sides that takes up most of the page. */
  private frameOf(p: number[], closed: boolean): Box | null {
    let n = p.length / 2;
    if (n === 5 && Math.abs(p[0] - p[8]) < 0.01 && Math.abs(p[1] - p[9]) < 0.01) { n = 4; closed = true; }
    if (n !== 4 || !closed) return null;
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      if (Math.abs(p[2 * i] - p[2 * j]) > 0.01 && Math.abs(p[2 * i + 1] - p[2 * j + 1]) > 0.01) return null;
    }
    const b = {
      x0: Math.min(p[0], p[2], p[4], p[6]), y0: Math.min(p[1], p[3], p[5], p[7]),
      x1: Math.max(p[0], p[2], p[4], p[6]), y1: Math.max(p[1], p[3], p[5], p[7]),
    };
    return b.x1 - b.x0 >= this.width * FRAME_SHARE && b.y1 - b.y0 >= this.height * FRAME_SHARE ? b : null;
  }

  private mark(ax: number, ay: number, bx: number, by: number) {
    if (this.marks.length >= MAX_MARKS * 4) return;
    const upright = Math.abs(ax - bx) < 0.01, level = Math.abs(ay - by) < 0.01;
    if (upright === level || Math.abs(ax - bx) + Math.abs(ay - by) < MIN_MARK) return;
    const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
    if (x0 < -0.01 || y0 < -0.01 || x1 > this.width + 0.01 || y1 > this.height + 0.01) return;
    const nearEdge = x1 <= this.band || x0 >= this.width - this.band || y1 <= this.band || y0 >= this.height - this.band;
    if (!nearEdge) return;
    const r = (v: number) => Math.round(v * 10) / 10;
    this.marks.push(r(x0), r(y0), r(x1), r(y1));
  }

  /** Records where a run of points leaves the clip box, or stops on it. */
  private trace(p: number[], closed: boolean) {
    const n = p.length / 2;
    if (n < 2) return;
    const frame = this.frameOf(p, closed);
    if (frame) this.frames.push(frame);
    const { x0, y0, x1, y1 } = this.clip;
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const j = (i + 1) % n;
      const ax = p[2 * i], ay = p[2 * i + 1], bx = p[2 * j], by = p[2 * j + 1];
      const dx = bx - ax, dy = by - ay;
      if (dx === 0 && dy === 0) continue;
      // Liang–Barsky: the part of the piece inside the box.
      let t0 = 0, t1 = 1, ok = true;
      const edge = (pp: number, q: number) => {
        if (pp === 0) { if (q < 0) ok = false; return; }
        const r = q / pp;
        if (pp < 0) { if (r > t1) ok = false; else if (r > t0) t0 = r; }
        else { if (r < t0) ok = false; else if (r < t1) t1 = r; }
      };
      edge(-dx, ax - x0); if (ok) edge(dx, x1 - ax);
      if (ok) edge(-dy, ay - y0); if (ok) edge(dy, y1 - ay);
      if (!ok || t1 < t0) continue;
      const angle = Math.atan2(dy, dx);
      if (t0 === 0 && t1 === 1) this.mark(ax, ay, bx, by);
      // An end counts when the box cut it there, or when the line itself stops there.
      if (t0 > 0) this.end(ax + dx * t0, ay + dy * t0, angle, this.clip);
      else if (!closed && i === 0) this.stop(ax, ay, angle);
      if (t1 < 1) this.end(ax + dx * t1, ay + dy * t1, angle, this.clip);
      else if (!closed && i === last - 1) this.stop(bx, by, angle);
    }
  }

  private stop(x: number, y: number, angle: number) {
    this.end(x, y, angle, this.clip);
    if (this.stops.length < MAX_STOPS * 3) this.stops.push(x, y, angle);
  }

  private end(x: number, y: number, angle: number, box: Box) {
    const { x0, y0, x1, y1 } = box;
    const a = ((angle % Math.PI) + Math.PI) % Math.PI;
    const fromHorizontal = Math.min(a, Math.PI - a);
    const fromVertical = Math.abs(a - Math.PI / 2);
    const add = (side: Side, pos: number, inset: number) => {
      const key = `${side}|${Math.round(pos * 2)}|${Math.round(inset * 2)}|${Math.round(a * 30)}`;
      if (this.seen.has(key)) return;
      this.seen.add(key);
      this.cuts.push({ side, pos, inset, angle: a });
    };
    if (fromVertical > MIN_CROSSING && y >= y0 - ON_BOX && y <= y1 + ON_BOX) {
      if (Math.abs(x - x0) <= ON_BOX) add("left", y, x0);
      if (Math.abs(x - x1) <= ON_BOX) add("right", y, this.width - x1);
    }
    if (fromHorizontal > MIN_CROSSING && x >= x0 - ON_BOX && x <= x1 + ON_BOX) {
      if (Math.abs(y - y0) <= ON_BOX) add("top", x, y0);
      if (Math.abs(y - y1) <= ON_BOX) add("bottom", x, this.height - y1);
    }
  }
}

/** The page's outline for auto stitch, in points from the page's top left. */
export async function pageOutline(page: PdfjsPage): Promise<PageOutline> {
  const viewport = page.getViewport({ scale: 1 });
  const base = viewport.transform as M;
  const outliner = new Outliner(viewport.width, viewport.height, base);
  const opList = await page.getOperatorList({ intent: "display" });
  outliner.run(opList.fnArray, opList.argsArray);
  outliner.finish();

  const labels: PageLabel[] = [];
  let textLength = 0;
  const text = await (page as PdfjsTextPage).getTextContent();
  for (const item of text.items) {
    const str = (item.str ?? "").trim();
    if (!str || !item.transform) continue;
    textLength += str.length;
    if (str.length > MAX_LABEL_LENGTH || labels.length >= MAX_LABELS) continue;
    const t = mul(base, item.transform);
    labels.push({ text: str, x: t[4], y: t[5], size: Math.hypot(t[2], t[3]) });
  }
  return { width: viewport.width, height: viewport.height, cuts: outliner.cuts, marks: outliner.marks, textLength, labels };
}
