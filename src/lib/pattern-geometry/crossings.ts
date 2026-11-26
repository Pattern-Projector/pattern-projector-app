/**
 * Outlines whose lines cross instead of meeting end to end: a pattern drawn with its sides running
 * on past the corners, or closed by a fold line drawn right across them. The lines are cut where
 * they cross, the bits that run past a corner are dropped, and each closed shape left is an outline.
 */
import { bboxOf, polygonArea, signedArea, type BBox } from "./polygon";
import type { Loop, OpenChain } from "./loops";
import type { Point2D } from "./types";

interface CrossingLoop {
  loop: Loop;
  /** How much of its outline runs along each chain (by index). */
  lengths: Map<number, number>;
}

interface Seg {
  a: Point2D;
  b: Point2D;
  chain: number;
  box: BBox;
}

/** Grid cells a box covers, for finding what's near without checking everything against everything. */
function cellsOf(box: BBox, size: number): string[] {
  const out: string[] = [];
  for (let x = Math.floor(box.minX / size); x <= Math.floor(box.maxX / size); x++) {
    for (let y = Math.floor(box.minY / size); y <= Math.floor(box.maxY / size); y++) out.push(`${x},${y}`);
  }
  return out;
}

/** Where two segments cross, as how far along each (0 to 1), counting near misses within `tol`. */
function crossing(s: Seg, o: Seg, tol: number): [number, number] | null {
  const r = { x: s.b.x - s.a.x, y: s.b.y - s.a.y };
  const q = { x: o.b.x - o.a.x, y: o.b.y - o.a.y };
  const den = r.x * q.y - r.y * q.x;
  const lr = Math.hypot(r.x, r.y);
  const lq = Math.hypot(q.x, q.y);
  // Parallel (or nearly): they run along each other, they don't cross.
  if (Math.abs(den) <= 1e-9 * lr * lq || lr === 0 || lq === 0) return null;
  const dx = o.a.x - s.a.x;
  const dy = o.a.y - s.a.y;
  const t = (dx * q.y - dy * q.x) / den;
  const u = (dx * r.y - dy * r.x) / den;
  const tt = tol / lr;
  const tu = tol / lq;
  if (t < -tt || t > 1 + tt || u < -tu || u > 1 + tu) return null;
  return [Math.min(1, Math.max(0, t)), Math.min(1, Math.max(0, u))];
}

/**
 * The closed shapes made by open lines that cross (or nearly meet: ends within `tol` of each other
 * or of another line). Ends that lead nowhere are left out. Each shape is one bounded face of the
 * lines, so a line across a shape makes two shapes.
 */
export function loopsAtCrossings(chains: readonly OpenChain[], tol: number): CrossingLoop[] {
  const segs: Seg[] = [];
  chains.forEach((c, chain) => {
    for (let i = 0; i + 1 < c.points.length; i++) {
      const a = c.points[i];
      const b = c.points[i + 1];
      const box = bboxOf([a, b]);
      segs.push({ a, b, chain, box: { minX: box.minX - tol, minY: box.minY - tol, maxX: box.maxX + tol, maxY: box.maxY + tol } });
    }
  });
  if (segs.length < 3) return [];

  // Cells about as big as a typical segment, so each holds a few.
  const totalLen = segs.reduce((s, g) => s + Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y), 0);
  const cell = Math.max(tol * 4, totalLen / segs.length);
  const grid = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (const k of cellsOf(s.box, cell)) (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  });

  // Where along each segment it's cut: its ends, and where others cross it.
  const cuts: number[][] = segs.map(() => [0, 1]);
  const tried = new Set<number>();
  segs.forEach((s, i) => {
    tried.clear();
    for (const k of cellsOf(s.box, cell)) {
      for (const j of grid.get(k)!) {
        if (j <= i || tried.has(j)) continue;
        tried.add(j);
        const o = segs[j];
        // The next stretch of the same line meets it at a corner, not a crossing.
        if (o.chain === s.chain && j === i + 1) continue;
        if (o.box.minX > s.box.maxX || o.box.maxX < s.box.minX || o.box.minY > s.box.maxY || o.box.maxY < s.box.minY) continue;
        const hit = crossing(s, o, tol);
        if (!hit) continue;
        cuts[i].push(hit[0]);
        cuts[j].push(hit[1]);
      }
    }
  });

  // Points within `tol` are one node.
  const nodes: Point2D[] = [];
  const nodeGrid = new Map<string, number[]>();
  const nodeAt = (p: Point2D): number => {
    const cx = Math.floor(p.x / tol);
    const cy = Math.floor(p.y / tol);
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const n of nodeGrid.get(`${x},${y}`) ?? []) {
          if (Math.hypot(nodes[n].x - p.x, nodes[n].y - p.y) <= tol) return n;
        }
      }
    }
    nodes.push(p);
    const key = `${cx},${cy}`;
    (nodeGrid.get(key) ?? nodeGrid.set(key, []).get(key)!).push(nodes.length - 1);
    return nodes.length - 1;
  };

  const adj = new Map<number, Set<number>>();
  const edgeChain = new Map<string, number>();
  const link = (u: number, v: number, chain: number) => {
    if (u === v) return;
    (adj.get(u) ?? adj.set(u, new Set()).get(u)!).add(v);
    (adj.get(v) ?? adj.set(v, new Set()).get(v)!).add(u);
    edgeChain.set(`${u},${v}`, chain);
    edgeChain.set(`${v},${u}`, chain);
  };
  segs.forEach((s, i) => {
    const ts = [...new Set(cuts[i])].sort((x, y) => x - y);
    let prev = nodeAt(s.a);
    for (const t of ts.slice(1)) {
      const next = nodeAt({ x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t });
      link(prev, next, s.chain);
      prev = next;
    }
  });

  // Drop the ends that lead nowhere (a side running on past a corner), and what that leaves hanging.
  const loose = [...adj.keys()].filter((n) => adj.get(n)!.size < 2);
  while (loose.length > 0) {
    const n = loose.pop()!;
    const near = adj.get(n);
    if (!near) continue;
    for (const o of near) {
      const set = adj.get(o)!;
      set.delete(n);
      if (set.size < 2) loose.push(o);
    }
    adj.delete(n);
  }

  // Each face: follow the edges, always taking the next one round from the way back.
  const angle = (u: number, v: number) => Math.atan2(nodes[v].y - nodes[u].y, nodes[v].x - nodes[u].x);
  const walked = new Set<string>();
  const out: CrossingLoop[] = [];
  for (const [start, near] of adj) {
    for (const first of near) {
      if (walked.has(`${start},${first}`)) continue;
      const face: number[] = [];
      const used = new Map<number, number>();
      let u = start;
      let v = first;
      while (!walked.has(`${u},${v}`)) {
        walked.add(`${u},${v}`);
        face.push(u);
        const c = edgeChain.get(`${u},${v}`)!;
        used.set(c, (used.get(c) ?? 0) + Math.hypot(nodes[v].x - nodes[u].x, nodes[v].y - nodes[u].y));
        const back = angle(v, u);
        let best = -1;
        let bestTurn = Infinity;
        for (const w of adj.get(v)!) {
          if (w === u) continue;
          let turn = angle(v, w) - back;
          while (turn <= 0) turn += 2 * Math.PI;
          if (turn < bestTurn) {
            bestTurn = turn;
            best = w;
          }
        }
        if (best < 0) break;
        u = v;
        v = best;
      }
      if (face.length < 3) continue;
      const points = face.map((n) => nodes[n]);
      // Faces wind one way round; the unbounded outside of each group of lines winds the other.
      if (signedArea(points) <= 0) continue;
      const chainIds = [...used.keys()];
      out.push({
        lengths: used,
        loop: {
          points,
          strokeIds: [...new Set(chainIds.flatMap((c) => chains[c].strokeIds))],
          styleKeys: [...new Set(chainIds.flatMap((c) => chains[c].styleKeys))],
          bridgedGaps: [],
          area: polygonArea(points),
          bbox: bboxOf(points),
        },
      });
    }
  }
  return out;
}
