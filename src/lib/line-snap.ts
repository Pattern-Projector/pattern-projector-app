/**
 * Finding a straight line in a pattern, for placing a guideline along it: in the pattern's own
 * shapes (its SVG paths) when it has them, or in its pixels (a photo or scan) when it doesn't.
 * Pure geometry and image analysis; the project view supplies the shapes and pixels
 * (src/views/project/line-snap.ts).
 */

export interface Pt {
  x: number;
  y: number;
}

export interface Seg {
  a: Pt;
  b: Pt;
}

/** An affine transform as SVG and DOMMatrix give it: x' = a·x + c·y + e, y' = b·x + d·y + f. */
interface Affine {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export const applyAffine = (m: Affine, p: Pt): Pt => ({ x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f });

const sub = (p: Pt, q: Pt): Pt => ({ x: p.x - q.x, y: p.y - q.y });
const len = (p: Pt) => Math.hypot(p.x, p.y);
export const segLength = (s: Seg) => len(sub(s.b, s.a));

/** Distance from p to the segment, and where along it (0–1) the nearest point is. */
function distanceToSegment(p: Pt, s: Seg): { d: number; t: number } {
  const v = sub(s.b, s.a);
  const l2 = v.x * v.x + v.y * v.y;
  if (l2 === 0) return { d: len(sub(p, s.a)), t: 0 };
  const t = Math.max(0, Math.min(1, ((p.x - s.a.x) * v.x + (p.y - s.a.y) * v.y) / l2));
  return { d: len(sub(p, { x: s.a.x + t * v.x, y: s.a.y + t * v.y })), t };
}

/** How far q is from the infinite line through a and b. */
function offLine(q: Pt, a: Pt, b: Pt): number {
  const v = sub(b, a);
  const l = len(v);
  if (l === 0) return len(sub(q, a));
  return Math.abs(v.x * (q.y - a.y) - v.y * (q.x - a.x)) / l;
}

/** Whether a curve's control points lie on the chord from p0 to p3 (and between its ends): a straight line drawn as a curve. */
function curveIsStraight(p0: Pt, controls: Pt[], p3: Pt): boolean {
  const chord = len(sub(p3, p0));
  if (chord < 1e-9) return false;
  const tol = Math.max(1e-3, chord * 0.002);
  const v = sub(p3, p0);
  return controls.every((c) => {
    if (offLine(c, p0, p3) > tol) return false;
    const t = ((c.x - p0.x) * v.x + (c.y - p0.y) * v.y) / (chord * chord);
    return t > -0.01 && t < 1.01;
  });
}

/**
 * The straight pieces of an SVG path's data, in its own units, a list per run of straight
 * pieces (a curve, an arc or a new subpath starts a new run). Curves whose control points
 * lie on their chord count as straight.
 */
export function straightRunsFromPathData(d: string): Seg[][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
  const runs: Seg[][] = [];
  let run: Seg[] = [];
  const endRun = () => {
    if (run.length) runs.push(run);
    run = [];
  };
  let i = 0;
  let cmd = "";
  let cur: Pt = { x: 0, y: 0 };
  let start: Pt = { x: 0, y: 0 };
  let lastCtrl: Pt | null = null;
  let lastCmd = "";
  const num = () => parseFloat(tokens[i++]);
  const isNum = (tok: string | undefined) => tok !== undefined && !/^[a-zA-Z]$/.test(tok);
  const line = (to: Pt) => {
    if (to.x !== cur.x || to.y !== cur.y) run.push({ a: cur, b: to });
    cur = to;
  };

  while (i < tokens.length) {
    if (!isNum(tokens[i])) cmd = tokens[i++];
    else if (!cmd) {
      i++;
      continue;
    }
    const rel = cmd === cmd.toLowerCase();
    const at = (x: number, y: number): Pt => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
    const C = cmd.toUpperCase();
    if (C === "Z") {
      line(start);
      endRun();
      lastCtrl = null;
      lastCmd = "Z";
      continue;
    }
    if (!isNum(tokens[i])) {
      // A command without its numbers: skip it.
      continue;
    }
    switch (C) {
      case "M": {
        endRun();
        cur = at(num(), num());
        start = cur;
        // Further pairs after M are lines.
        cmd = rel ? "l" : "L";
        lastCtrl = null;
        break;
      }
      case "L":
        line(at(num(), num()));
        lastCtrl = null;
        break;
      case "H": {
        const x = num();
        line({ x: rel ? cur.x + x : x, y: cur.y });
        lastCtrl = null;
        break;
      }
      case "V": {
        const y = num();
        line({ x: cur.x, y: rel ? cur.y + y : y });
        lastCtrl = null;
        break;
      }
      case "C":
      case "S": {
        const c1: Pt = C === "C"
          ? at(num(), num())
          : lastCtrl && (lastCmd === "C" || lastCmd === "S") ? { x: 2 * cur.x - lastCtrl.x, y: 2 * cur.y - lastCtrl.y } : cur;
        const c2 = at(num(), num());
        const to = at(num(), num());
        if (curveIsStraight(cur, [c1, c2], to)) line(to);
        else {
          endRun();
          cur = to;
        }
        lastCtrl = c2;
        break;
      }
      case "Q":
      case "T": {
        const c: Pt = C === "Q"
          ? at(num(), num())
          : lastCtrl && (lastCmd === "Q" || lastCmd === "T") ? { x: 2 * cur.x - lastCtrl.x, y: 2 * cur.y - lastCtrl.y } : cur;
        const to = at(num(), num());
        if (curveIsStraight(cur, [c], to)) line(to);
        else {
          endRun();
          cur = to;
        }
        lastCtrl = c;
        break;
      }
      case "A": {
        i += 5; // rx ry rotation large-arc sweep
        const to = at(num(), num());
        endRun();
        cur = to;
        lastCtrl = null;
        break;
      }
      default:
        i++;
    }
    lastCmd = C;
  }
  endRun();
  return runs;
}

/** The straight pieces of a run of points (a polyline, or a polygon when closed). */
export function runFromPoints(points: Pt[], closed: boolean): Seg[] {
  const out: Seg[] = [];
  for (let k = 1; k < points.length; k++) out.push({ a: points[k - 1], b: points[k] });
  if (closed && points.length > 2) out.push({ a: points[points.length - 1], b: points[0] });
  return out;
}

/**
 * Joins neighbouring pieces of a run that carry on in the same direction (a straight edge
 * drawn as several pieces) into one line.
 */
export function mergeCollinear(run: Seg[], angleTolDeg = 0.75): Seg[] {
  const out: Seg[] = [];
  const tol = (angleTolDeg * Math.PI) / 180;
  for (const s of run) {
    const prev = out[out.length - 1];
    if (prev && prev.b.x === s.a.x && prev.b.y === s.a.y) {
      const a1 = Math.atan2(prev.b.y - prev.a.y, prev.b.x - prev.a.x);
      const a2 = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
      let diff = Math.abs(a1 - a2);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      if (diff <= tol) {
        out[out.length - 1] = { a: prev.a, b: s.b };
        continue;
      }
    }
    out.push(s);
  }
  // A closed shape's last piece may carry on into its first.
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (last.b.x === first.a.x && last.b.y === first.a.y) {
      const a1 = Math.atan2(last.b.y - last.a.y, last.b.x - last.a.x);
      const a2 = Math.atan2(first.b.y - first.a.y, first.b.x - first.a.x);
      let diff = Math.abs(a1 - a2);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      if (diff <= tol) {
        out[0] = { a: last.a, b: first.b };
        out.pop();
      }
    }
  }
  return out;
}

/**
 * The line nearest p, within `tolerance`, of at least `minLength`. Of lines about as near
 * (within a quarter of the tolerance of the nearest), the longest: where a short tick sits on
 * a long edge, the edge is meant.
 */
export function nearestSegment<T extends Seg>(segs: Iterable<T>, p: Pt, tolerance: number, minLength: number): T | null {
  const hits: { s: T; d: number; l: number }[] = [];
  for (const s of segs) {
    const l = segLength(s);
    if (l < minLength) continue;
    const { d } = distanceToSegment(p, s);
    if (d <= tolerance) hits.push({ s, d, l });
  }
  if (!hits.length) return null;
  const best = Math.min(...hits.map((h) => h.d));
  const near = hits.filter((h) => h.d <= best + tolerance / 4);
  near.sort((x, y) => y.l - x.l);
  return near[0].s;
}

// ---- In pixels ----

export interface Raster {
  width: number;
  height: number;
  /** RGBA, as ImageData has it. */
  data: Uint8ClampedArray;
}

interface RasterLine extends Seg {
  /** The line ran to the edge of the pixels (it may carry on past them). */
  reachesEdge: boolean;
}

/** How light each pixel is (0 dark to 255 light). */
export function luminance(r: Raster): Float32Array {
  const out = new Float32Array(r.width * r.height);
  for (let k = 0, j = 0; k < out.length; k++, j += 4) {
    const a = r.data[j + 3] / 255;
    // Transparent counts as white paper.
    out[k] = (0.299 * r.data[j] + 0.587 * r.data[j + 1] + 0.114 * r.data[j + 2]) * a + 255 * (1 - a);
  }
  return out;
}

/** Otsu's threshold of the values in a box: what splits ink from paper there (contrast is paper minus ink). */
export function otsu(lum: Float32Array, w: number, x0: number, y0: number, x1: number, y1: number): { t: number; contrast: number } {
  const hist = new Array(256).fill(0);
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    hist[Math.max(0, Math.min(255, Math.round(lum[y * w + x])))]++;
    n++;
  }
  let sum = 0;
  for (let k = 0; k < 256; k++) sum += k * hist[k];
  let sumB = 0;
  let wB = 0;
  let best = -1;
  let t = 128;
  let contrast = 0;
  for (let k = 0; k < 256; k++) {
    wB += hist[k];
    if (!wB) continue;
    const wF = n - wB;
    if (!wF) break;
    sumB += k * hist[k];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      t = k;
      contrast = mF - mB;
    }
  }
  return { t, contrast };
}

/** The direction and centre of a set of points, and how much longer than wide they are. */
function principalAxis(pts: Pt[]): { c: Pt; dir: Pt; ratio: number } {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const tr = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = Math.max(1e-9, tr / 2 - disc);
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { c: { x: cx, y: cy }, dir: { x: Math.cos(angle), y: Math.sin(angle) }, ratio: Math.sqrt(l1 / l2) };
}

/**
 * The straight line through (or nearest, within `searchRadius` pixels) a point in an image:
 * the ink is told from the paper around the point, the line's direction found from the ink
 * near it, then followed both ways for as long as it stays straight, across gaps up to
 * `maxGap` pixels (dashed lines) and across lines that cross it. Null when there's no ink
 * nearby, or it isn't a line (a blob, a corner, a curve) at least `minLength` long.
 */
export function findLineInRaster(
  raster: Raster,
  tap: Pt,
  opts: { searchRadius: number; minLength: number; maxGap: number }
): RasterLine | null {
  const { width: w, height: h } = raster;
  if (w < 3 || h < 3) return null;
  const lum = luminance(raster);
  const tx = Math.round(tap.x);
  const ty = Math.round(tap.y);
  if (tx < 0 || ty < 0 || tx >= w || ty >= h) return null;

  // Ink and paper, told apart around the tap.
  const box = Math.max(24, Math.round(opts.searchRadius * 3));
  const { t, contrast } = otsu(lum, w, Math.max(0, tx - box), Math.max(0, ty - box), Math.min(w - 1, tx + box), Math.min(h - 1, ty + box));
  if (contrast < 40) return null;
  const ink = (x: number, y: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    return xi >= 0 && yi >= 0 && xi < w && yi < h && lum[yi * w + xi] <= t;
  };

  // The nearest ink to the tap.
  let seed: Pt | null = null;
  let seedD = Infinity;
  const r = Math.ceil(opts.searchRadius);
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const d = Math.hypot(dx, dy);
    if (d <= opts.searchRadius && d < seedD && ink(tx + dx, ty + dy)) {
      seedD = d;
      seed = { x: tx + dx, y: ty + dy };
    }
  }
  if (!seed) return null;

  // The ink joined to it nearby: its direction (and, across it, how thick it is).
  let axis: ReturnType<typeof principalAxis> | null = null;
  for (const reach of [10, 20, 40]) {
    const pts: Pt[] = [];
    const seen = new Set<number>();
    const queue: Pt[] = [seed];
    seen.add(Math.round(seed.y) * w + Math.round(seed.x));
    while (queue.length && pts.length < 4000) {
      const p = queue.shift()!;
      pts.push(p);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const q = { x: p.x + dx, y: p.y + dy };
        if (Math.hypot(q.x - seed.x, q.y - seed.y) > reach) continue;
        const key = q.y * w + q.x;
        if (seen.has(key) || !ink(q.x, q.y)) continue;
        seen.add(key);
        queue.push(q);
      }
    }
    if (pts.length >= 5) {
      const a = principalAxis(pts);
      if (a.ratio >= 4) {
        axis = a;
        break;
      }
    }
    // A dashed line: its pieces aren't joined, so all the ink around (dashes in a row).
    const disc: Pt[] = [];
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      if (Math.hypot(dx, dy) <= reach && ink(seed.x + dx, seed.y + dy)) disc.push({ x: seed.x + dx, y: seed.y + dy });
    }
    if (disc.length >= 8) {
      const a = principalAxis(disc);
      if (a.ratio >= 4) {
        axis = a;
        break;
      }
    }
  }
  if (!axis) return null;

  const n = { x: -axis.dir.y, y: axis.dir.x };
  // How thick the line is, across it at its centre.
  let thick = 0;
  for (let o = -20; o <= 20; o++) if (ink(axis.c.x + n.x * o, axis.c.y + n.y * o)) thick++;
  thick = Math.max(1, Math.min(thick, 20));
  const tol = Math.max(1.5, thick * 0.6);

  // Follow it each way: where its centre is at each step, across it.
  type Sample = { s: number; o: number };
  const follow = (sign: 1 | -1): { samples: Sample[]; edge: boolean } => {
    const samples: Sample[] = [];
    let gap = 0;
    let edge = false;
    // The line so far: offset across it = o0 + k·s.
    let o0 = 0;
    let k = 0;
    for (let step = 1; ; step++) {
      const s = sign * step;
      const px = axis!.c.x + axis!.dir.x * s;
      const py = axis!.c.y + axis!.dir.y * s;
      if (px < 0 || py < 0 || px > w - 1 || py > h - 1) {
        edge = true;
        break;
      }
      const expect = o0 + k * s;
      // The ink across the line here, near where it should be.
      let lo = Infinity;
      let hi = -Infinity;
      const span = Math.ceil(tol + thick / 2 + 1);
      for (let o = Math.round(expect) - span; o <= Math.round(expect) + span; o++) {
        if (ink(px + n.x * o, py + n.y * o)) {
          lo = Math.min(lo, o);
          hi = Math.max(hi, o);
        }
      }
      if (lo === Infinity) {
        if (++gap > opts.maxGap) break;
        continue;
      }
      const widthHere = hi - lo + 1;
      const centre = (lo + hi) / 2;
      if (widthHere > thick * 2.5 + 2) {
        // Another line crossing (or ink beside it): go on through without taking it in.
        gap = 0;
        continue;
      }
      if (Math.abs(centre - expect) > tol) {
        // It's turning away: a curve or a corner.
        if (++gap > opts.maxGap) break;
        continue;
      }
      gap = 0;
      samples.push({ s, o: centre });
      // Every so often, the line refitted to what's been found (the first direction was only
      // from a short piece of it).
      if (samples.length % 16 === 0) {
        const all = samples;
        let ss = 0, so = 0, sss = 0, sso = 0;
        for (const q of all) {
          ss += q.s;
          so += q.o;
          sss += q.s * q.s;
          sso += q.s * q.o;
        }
        const m = all.length;
        const denom = m * sss - ss * ss;
        if (Math.abs(denom) > 1e-9) {
          k = (m * sso - ss * so) / denom;
          o0 = (so - k * ss) / m;
        }
      }
    }
    return { samples, edge };
  };

  const fwd = follow(1);
  const back = follow(-1);
  const samples = [...back.samples, { s: 0, o: 0 }, ...fwd.samples];
  const pts = samples.map((q) => ({ x: axis!.c.x + axis!.dir.x * q.s + n.x * q.o, y: axis!.c.y + axis!.dir.y * q.s + n.y * q.o }));
  if (pts.length < 3) return null;

  // The line through what was found. Following a gentle curve, the ends drift off the line
  // through the middle: trimmed back until what's left is straight.
  let lo = 0;
  let hi = pts.length - 1;
  let fit = principalAxis(pts);
  const residual = (p: Pt, f: typeof fit) => Math.abs((p.x - f.c.x) * -f.dir.y + (p.y - f.c.y) * f.dir.x);
  while (hi - lo >= 2) {
    const r0 = residual(pts[lo], fit);
    const r1 = residual(pts[hi], fit);
    let worst = 0;
    for (let k = lo; k <= hi; k += Math.max(1, Math.floor((hi - lo) / 64))) worst = Math.max(worst, residual(pts[k], fit));
    worst = Math.max(worst, r0, r1);
    if (worst <= tol) break;
    if (r0 >= r1) lo++;
    else hi--;
    if ((hi - lo) % 8 === 0) fit = principalAxis(pts.slice(lo, hi + 1));
  }
  const kept = pts.slice(lo, hi + 1);
  if (kept.length < 3) return null;
  fit = principalAxis(kept);
  const proj = (p: Pt) => (p.x - fit.c.x) * fit.dir.x + (p.y - fit.c.y) * fit.dir.y;
  let smin = Infinity;
  let smax = -Infinity;
  for (const p of kept) {
    const v = proj(p);
    smin = Math.min(smin, v);
    smax = Math.max(smax, v);
  }
  if (smax - smin < opts.minLength) return null;
  return {
    a: { x: fit.c.x + fit.dir.x * smin, y: fit.c.y + fit.dir.y * smin },
    b: { x: fit.c.x + fit.dir.x * smax, y: fit.c.y + fit.dir.y * smax },
    reachesEdge: (fwd.edge && hi === pts.length - 1) || (back.edge && lo === 0),
  };
}
