/**
 * Fitting one curve between two fixed ends through points the user picked (waypoints), and
 * finding where a printed line runs near a curve, so a traced curve can follow the ink.
 * Pure geometry and image analysis; the edit view supplies the points and pixels.
 */
import { luminance, otsu, type Pt, type Raster } from "./line-snap";

/** A cubic Bézier curve: its two ends and two control points. */
export interface Cubic {
  p0: Pt;
  c1: Pt;
  c2: Pt;
  p3: Pt;
}

/** A point the curve should pass near, and how much it counts. */
export interface WeightedPt extends Pt {
  w: number;
}

/**
 * A point relative to a line from a to b: how far along it (0 at a, 1 at b) and how far off it,
 * in the line's length. Waypoints are kept this way so they go with the line's ends.
 */
export const toLineFrame = (a: Pt, b: Pt, p: Pt): [number, number] => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const qx = p.x - a.x, qy = p.y - a.y;
  return [(qx * dx + qy * dy) / l2, (qx * -dy + qy * dx) / l2];
};

/** A point kept relative to a line from a to b (toLineFrame), back where it is. */
export const fromLineFrame = (a: Pt, b: Pt, [u, v]: [number, number]): Pt => {
  const dx = b.x - a.x, dy = b.y - a.y;
  return { x: a.x + u * dx - v * dy, y: a.y + u * dy + v * dx };
};

const add = (a: Pt, b: Pt): Pt => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Pt, k: number): Pt => ({ x: a.x * k, y: a.y * k });
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export function cubicPoint(c: Cubic, t: number): Pt {
  const m = 1 - t;
  const b0 = m * m * m, b1 = 3 * m * m * t, b2 = 3 * m * t * t, b3 = t * t * t;
  return {
    x: b0 * c.p0.x + b1 * c.c1.x + b2 * c.c2.x + b3 * c.p3.x,
    y: b0 * c.p0.y + b1 * c.c1.y + b2 * c.c2.y + b3 * c.p3.y,
  };
}

function cubicDeriv(c: Cubic, t: number): Pt {
  const m = 1 - t;
  return add(add(mul(sub(c.c1, c.p0), 3 * m * m), mul(sub(c.c2, c.c1), 6 * m * t)), mul(sub(c.p3, c.c2), 3 * t * t));
}

function cubicDeriv2(c: Cubic, t: number): Pt {
  const a = add(sub(c.c2, mul(c.c1, 2)), c.p0);
  const b = add(sub(c.p3, mul(c.c2, 2)), c.c1);
  return add(mul(a, 6 * (1 - t)), mul(b, 6 * t));
}

/** Where along the curve (0–1) is nearest p, starting the search from `t`. */
function refineT(c: Cubic, p: Pt, t: number): number {
  for (let k = 0; k < 4; k++) {
    const d = sub(cubicPoint(c, t), p);
    const d1 = cubicDeriv(c, t);
    const d2 = cubicDeriv2(c, t);
    const den = dot(d1, d1) + dot(d, d2);
    if (Math.abs(den) < 1e-9) break;
    t = Math.min(0.999, Math.max(0.001, t - dot(d, d1) / den));
  }
  return t;
}

/** Where along the curve (0–1) is nearest p. */
export function nearestT(c: Cubic, p: Pt): number {
  let best = 0.5;
  let bestD = Infinity;
  for (let k = 1; k < 32; k++) {
    const t = k / 32;
    const d = dist(cubicPoint(c, t), p);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return refineT(c, p, best);
}

/** The straight line from p0 to p3, as a curve. */
function straight(p0: Pt, p3: Pt): Cubic {
  return { p0, c1: add(p0, mul(sub(p3, p0), 1 / 3)), c2: add(p0, mul(sub(p3, p0), 2 / 3)), p3 };
}

/** The control points that best fit the points at the given places along the curve. */
function solve(p0: Pt, p3: Pt, pts: WeightedPt[], ts: number[]): Cubic {
  const base = straight(p0, p3);
  // Least squares, held a little towards the straight line so one point (which doesn't settle
  // both control points) bends the curve evenly, as a drag does.
  let a11 = 0, a12 = 0, a22 = 0, total = 0;
  let r1 = { x: 0, y: 0 }, r2 = { x: 0, y: 0 };
  pts.forEach((p, i) => {
    const t = ts[i];
    const m = 1 - t;
    const b0 = m * m * m, b1 = 3 * m * m * t, b2 = 3 * m * t * t, b3 = t * t * t;
    const r = sub(p, add(add(mul(p0, b0), mul(p3, b3)), add(mul(base.c1, b1), mul(base.c2, b2))));
    a11 += p.w * b1 * b1;
    a12 += p.w * b1 * b2;
    a22 += p.w * b2 * b2;
    r1 = add(r1, mul(r, p.w * b1));
    r2 = add(r2, mul(r, p.w * b2));
    total += p.w;
  });
  const lambda = 1e-4 * total;
  a11 += lambda;
  a22 += lambda;
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-12) return base;
  const d1 = mul(sub(mul(r1, a22), mul(r2, a12)), 1 / det);
  const d2 = mul(sub(mul(r2, a11), mul(r1, a12)), 1 / det);
  return { p0, c1: add(base.c1, d1), c2: add(base.c2, d2), p3 };
}

/** Keeps places along the curve in the points' order, a little apart, so the curve never goes
 * back on itself to reach one. */
function inOrder(ts: number[]): number[] {
  const gap = Math.min(1e-3, 0.5 / (ts.length + 1));
  const out = [...ts];
  for (let i = 0; i < out.length; i++) out[i] = Math.max(out[i], (i ? out[i - 1] : 0) + gap);
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i], (i < out.length - 1 ? out[i + 1] : 1) - gap);
  return out;
}

/**
 * The curve from p0 to p3 through (or, past two, nearest) the points, which are in order along
 * it, and where along it (0–1) each point is. The ends stay put and their directions are free, so
 * corners stay sharp.
 */
export function fitCubic(p0: Pt, p3: Pt, pts: WeightedPt[]): Cubic & { ts: number[] } {
  if (!pts.length) return { ...straight(p0, p3), ts: [] };
  // Start with places along the curve by distance along the points in order.
  const chain = [p0, ...pts, p3];
  const lengths = [0];
  for (let k = 1; k < chain.length; k++) lengths.push(lengths[k - 1] + dist(chain[k - 1], chain[k]));
  const total = lengths[lengths.length - 1] || 1;
  let ts = inOrder(pts.map((_, i) => lengths[i + 1] / total));
  let c = solve(p0, p3, pts, ts);
  for (let k = 0; k < 6; k++) {
    ts = inOrder(pts.map((p, i) => refineT(c, p, ts[i])));
    c = solve(p0, p3, pts, ts);
  }
  return { ...c, ts };
}

/** How far the furthest of the points is from the curve. */
export function fitError(c: Cubic, pts: Pt[]): number {
  return pts.reduce((m, p) => Math.max(m, dist(cubicPoint(c, nearestT(c, p)), p)), 0);
}

// ---- Hobby's curve ----

const angleOf = (p: Pt) => Math.atan2(p.y, p.x);
const rotate = (p: Pt, a: number): Pt => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });
/** An angle brought into -π to π. */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** How long a handle is for Hobby's curve (as a share of the chord), from its angles at the two
 * ends. At most 4, as METAFONT has it: sharper turns would make it run away into a loop. */
function velocity(theta: number, phi: number): number {
  const st = Math.sin(theta), ct = Math.cos(theta), sp = Math.sin(phi), cp = Math.cos(phi);
  const num = 2 + Math.SQRT2 * (st - sp / 16) * (sp - st / 16) * (ct - cp);
  const den = 3 * (1 + 0.5 * (Math.sqrt(5) - 1) * ct + 0.5 * (3 - Math.sqrt(5)) * cp);
  return den > 0 ? Math.min(4, num / den) : 4;
}

/**
 * Hobby's curve through the knots, in order: one cubic between each two, joined smoothly at each
 * knot, as METAFONT draws a path with tension 1. The ends are free (curl 1). Knots on top of the
 * one before are left out.
 */
export function hobby(points: Pt[], curl = 1): Cubic[] {
  const z = points.filter((p, k) => k === 0 || dist(p, points[k - 1]) > 1e-9);
  const n = z.length - 1;
  if (n < 1) return [];
  const chords = z.slice(1).map((p, k) => sub(p, z[k]));
  const d = chords.map((c) => Math.hypot(c.x, c.y));
  // How much the path turns at each knot, from one chord to the next (none at the ends).
  const psi = z.map((_, k) => (k > 0 && k < n ? wrap(angleOf(chords[k]) - angleOf(chords[k - 1])) : 0));
  // θ at each knot, from a tridiagonal system: a θ[k-1] + b θ[k] + c θ[k+1] = r.
  const a: number[] = [], b: number[] = [], c: number[] = [], r: number[] = [];
  const chi = curl;
  a[0] = 0; b[0] = chi + 2; c[0] = 2 * chi + 1; r[0] = -(2 * chi + 1) * psi[1];
  for (let k = 1; k < n; k++) {
    a[k] = 1 / d[k - 1];
    b[k] = 2 / d[k - 1] + 2 / d[k];
    c[k] = 1 / d[k];
    r[k] = (-2 * psi[k]) / d[k - 1] - psi[k + 1] / d[k];
  }
  a[n] = 2 * chi + 1; b[n] = chi + 2; c[n] = 0; r[n] = 0;
  // The Thomas algorithm.
  const cp: number[] = [], rp: number[] = [];
  for (let k = 0; k <= n; k++) {
    const m = b[k] - (k > 0 ? a[k] * cp[k - 1] : 0);
    cp[k] = c[k] / m;
    rp[k] = (r[k] - (k > 0 ? a[k] * rp[k - 1] : 0)) / m;
  }
  const theta: number[] = [];
  for (let k = n; k >= 0; k--) theta[k] = rp[k] - (k < n ? cp[k] * theta[k + 1] : 0);
  const out: Cubic[] = [];
  for (let k = 0; k < n; k++) {
    const th = theta[k];
    const ph = -psi[k + 1] - theta[k + 1];
    let rho = velocity(th, ph), sigma = velocity(ph, th);
    // Bending one way, the handles stay inside the triangle the chord and the two directions
    // make (METAFONT's "tension at least 1"), so the cubic can't overshoot into a loop.
    const st = Math.sin(th), sf = Math.sin(ph);
    if ((st >= 0 && sf >= 0) || (st <= 0 && sf <= 0)) {
      const sine = Math.abs(st) * Math.cos(ph) + Math.abs(sf) * Math.cos(th);
      if (sine > 0) {
        rho = Math.min(rho, Math.abs(sf) / sine);
        sigma = Math.min(sigma, Math.abs(st) / sine);
      }
    }
    out.push({
      p0: z[k],
      c1: add(z[k], mul(rotate(chords[k], th), rho)),
      c2: sub(z[k + 1], mul(rotate(chords[k], -ph), sigma)),
      p3: z[k + 1],
    });
  }
  return out;
}

const unit = (p: Pt): Pt => {
  const l = Math.hypot(p.x, p.y);
  return l > 1e-12 ? { x: p.x / l, y: p.y / l } : { x: 0, y: 0 };
};

/**
 * One cubic from p0 to p3 leaving and arriving in the directions given (t0, t1: unit vectors),
 * nearest the points; only how long its handles are is found. Null when the points can't be
 * reached that way (a handle would point backwards).
 */
export function fitWithDirections(p0: Pt, p3: Pt, t0: Pt, t1: Pt, pts: WeightedPt[]): Cubic | null {
  const chain = [p0, ...pts, p3];
  const lengths = [0];
  for (let k = 1; k < chain.length; k++) lengths.push(lengths[k - 1] + dist(chain[k - 1], chain[k]));
  const total = lengths[lengths.length - 1] || 1;
  let ts = pts.map((_, i) => lengths[i + 1] / total);
  let c: Cubic | null = null;
  for (let iter = 0; iter < 6; iter++) {
    let a11 = 0, a12 = 0, a22 = 0, r1 = 0, r2 = 0;
    pts.forEach((p, i) => {
      const t = ts[i], m = 1 - t;
      const b0 = m * m * m, b1 = 3 * m * m * t, b2 = 3 * m * t * t, b3 = t * t * t;
      const A = mul(t0, b1), B = mul(t1, -b2);
      const rest = sub(p, add(mul(p0, b0 + b1), mul(p3, b2 + b3)));
      a11 += p.w * dot(A, A); a12 += p.w * dot(A, B); a22 += p.w * dot(B, B);
      r1 += p.w * dot(A, rest); r2 += p.w * dot(B, rest);
    });
    const det = a11 * a22 - a12 * a12;
    if (Math.abs(det) < 1e-12) return null;
    const alpha = (r1 * a22 - r2 * a12) / det;
    const beta = (r2 * a11 - r1 * a12) / det;
    if (!(alpha > 0) || !(beta > 0)) return null;
    c = { p0, c1: add(p0, mul(t0, alpha)), c2: sub(p3, mul(t1, beta)), p3 };
    const cur = c;
    ts = pts.map((p, i) => refineT(cur, p, ts[i]));
  }
  return c;
}

/** How far a point is from the curve. */
export const distanceTo = (c: Cubic, p: Pt) => dist(cubicPoint(c, nearestT(c, p)), p);

/**
 * Hobby's curve through the knots, as few cubics as keep within `tolerance` of it: where one
 * cubic can't follow it closely enough (and through the knots it passes), it's split at the knot
 * it misses most. Every knot that starts a cubic is on the curve exactly. Returns the cubics, and
 * which knot (index into `points`) each starts at.
 */
export function hobbyWithin(points: Pt[], tolerance: number): { cubics: Cubic[]; starts: number[] } {
  const keep = points.map((p, k) => k === 0 || dist(p, points[k - 1]) > 1e-9);
  const index = points.map((_, k) => k).filter((k) => keep[k]);
  const knots = index.map((k) => points[k]);
  const curve = hobby(knots);
  if (!curve.length) return { cubics: [], starts: [] };
  /** Along Hobby's curve between knots i and j: points to fit to, and how much each counts. */
  const along = (i: number, j: number): { pts: WeightedPt[]; knotsAt: number[] } => {
    const pts: WeightedPt[] = [];
    const knotsAt: number[] = [];
    for (let k = i; k < j; k++) {
      if (k > i) {
        knotsAt.push(pts.length);
        pts.push({ ...knots[k], w: 20 });
      }
      for (let s = 1; s < 8; s++) pts.push({ ...cubicPoint(curve[k], s / 8), w: 1 });
    }
    return { pts, knotsAt };
  };
  const fit = (i: number, j: number): { cubics: Cubic[]; starts: number[] } => {
    if (j === i + 1) return { cubics: [curve[i]], starts: [i] };
    const t0 = unit(sub(curve[i].c1, curve[i].p0));
    const t1 = unit(sub(curve[j - 1].p3, curve[j - 1].c2));
    const { pts, knotsAt } = along(i, j);
    const one = fitWithDirections(knots[i], knots[j], t0, t1, pts);
    const misses = pts.map((p) => (one ? distanceTo(one, p) : Infinity));
    if (one && misses.every((m) => m <= tolerance)) return { cubics: [one], starts: [i] };
    // Split at the knot it misses most (the middle one, when it can't be fitted at all).
    let worst = Math.floor((i + j) / 2);
    if (one) {
      let most = -1;
      knotsAt.forEach((at, q) => {
        if (misses[at] > most) {
          most = misses[at];
          worst = i + 1 + q;
        }
      });
    }
    const left = fit(i, worst), right = fit(worst, j);
    return { cubics: [...left.cubics, ...right.cubics], starts: [...left.starts, ...right.starts] };
  };
  const out = fit(0, knots.length - 1);
  return { cubics: out.cubics, starts: out.starts.map((k) => index[k]) };
}

/**
 * Where a printed line runs along a curve: at points spread along it, the middle of the ink
 * nearest the curve, looking `radius` pixels either side of it. The curve is in the image's
 * pixels. Spots with no ink near, or ink right across the search (a filled area), are left
 * out; none at all when the image has no clear ink and paper.
 */
export function inkAlongCurve(raster: Raster, c: Cubic, opts: { radius: number; samples: number }): Pt[] {
  const { width: w, height: h } = raster;
  if (w < 3 || h < 3) return [];
  const lum = luminance(raster);
  const { t: threshold, contrast } = otsu(lum, w, 0, 0, w - 1, h - 1);
  if (contrast < 40) return [];
  const sample = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x > w - 1 || y > h - 1) return 255;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    const fx = x - x0, fy = y - y0;
    const top = lum[y0 * w + x0] * (1 - fx) + lum[y0 * w + x1] * fx;
    const bottom = lum[y1 * w + x0] * (1 - fx) + lum[y1 * w + x1] * fx;
    return top * (1 - fy) + bottom * fy;
  };

  const step = 0.5;
  const out: Pt[] = [];
  for (let k = 1; k < opts.samples; k++) {
    const t = k / opts.samples;
    const p = cubicPoint(c, t);
    const d = cubicDeriv(c, t);
    const len = Math.hypot(d.x, d.y);
    if (len < 1e-9) continue;
    const n = { x: -d.y / len, y: d.x / len };
    // Runs of ink across the curve, each with its middle (weighted by how dark).
    const mids: number[] = [];
    let sumW = 0, sumS = 0, start = 0;
    let inRun = false;
    for (let s = -opts.radius; s <= opts.radius + 1e-9; s += step) {
      const ink = Math.max(0, threshold + 1 - sample(p.x + n.x * s, p.y + n.y * s));
      if (ink > 0) {
        if (!inRun) {
          inRun = true;
          start = s;
          sumW = 0;
          sumS = 0;
        }
        sumW += ink;
        sumS += ink * s;
      } else if (inRun) {
        inRun = false;
        mids.push(sumS / sumW);
      }
    }
    // Ink right across the search: a filled area, or the line runs along the normal here.
    if (inRun) {
      if (start <= -opts.radius) continue;
      mids.push(sumS / sumW);
    }
    if (!mids.length) continue;
    mids.sort((a, b) => Math.abs(a) - Math.abs(b));
    out.push(add(p, mul(n, mids[0])));
  }
  return out;
}
