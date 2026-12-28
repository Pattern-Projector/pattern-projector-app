/** Which lines run beside each other: sizes sit inside each other in the same order all round a piece. */
import { unit } from "./loops";
import type { Point2D } from "./types";

/** A line to look beside. */
export interface BesideLine {
  id: string;
  points: readonly Point2D[];
  closed: boolean;
}

/** A place along a line, and the nearest line on each side of it: lines are by their place in the list, and -1 is none. */
export interface Beside {
  line: number;
  sides: [number, number];
  /** The lines further and further out on one side, for as long as each is near the last. */
  across: (side: 0 | 1) => number[];
}

/** How far apart along a line the places are, and how far to each side a line can be: an inch and a quarter, more than sizes step by. */
const EVERY = 120;
const REACH = 120;
/** Lines beside each other run the same way to within this (the cosine of 15 degrees). */
const ALONG = 0.966;
const CELL = 60;
/** The most lines to look across: more than there are sizes. */
const MOST_ACROSS = 30;

/** Looks to each side of the lines, at places along them. */
export function linesBeside(lines: readonly BesideLine[]): Beside[] {
  const segments = lines.flatMap(({ points, closed }, line) =>
    (closed ? [...points, points[0]] : points).slice(1).map((b, i) => ({ line, a: points[i], b })),
  );
  const cells = new Map<string, number[]>();
  const column = (v: number) => Math.floor(v / CELL);
  segments.forEach(({ a, b }, i) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (CELL / 2)));
    let last = "";
    for (let k = 0; k <= steps; k++) {
      const key = `${column(a.x + ((b.x - a.x) * k) / steps)},${column(a.y + ((b.y - a.y) * k) / steps)}`;
      if (key === last) continue;
      last = key;
      const there = cells.get(key);
      if (there) there.push(i);
      else cells.set(key, [i]);
    }
  });
  const nearest = (from: Point2D, along: Point2D, out: Point2D, own: number) => {
    let best = { line: -1, distance: REACH };
    const seen = new Set<number>();
    for (let d = 0; d <= REACH && d - CELL <= best.distance; d += CELL / 2) {
      const [cx, cy] = [column(from.x + out.x * d), column(from.y + out.y * d)];
      for (let x = cx - 1; x <= cx + 1; x++) {
        for (let y = cy - 1; y <= cy + 1; y++) {
          for (const i of cells.get(`${x},${y}`) ?? []) {
            const s = segments[i];
            if (s.line === own || seen.has(i)) continue;
            seen.add(i);
            const way = unit(s.b.x - s.a.x, s.b.y - s.a.y);
            if (Math.abs(way.x * along.x + way.y * along.y) < ALONG) continue;
            const across = out.x * way.y - out.y * way.x;
            const distance = ((s.a.x - from.x) * way.y - (s.a.y - from.y) * way.x) / across;
            if (!(distance > 0.5 && distance < best.distance)) continue;
            const at = { x: from.x + out.x * distance, y: from.y + out.y * distance };
            const t = (at.x - s.a.x) * way.x + (at.y - s.a.y) * way.y;
            if (t < 0 || t > Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)) continue;
            best = { line: s.line, distance };
          }
        }
      }
    }
    return best;
  };
  const beside: Beside[] = [];
  let [on, next] = [-1, 0];
  for (const { line, a, b } of segments) {
    if (line !== on) [on, next] = [line, EVERY / 2];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const along = unit(b.x - a.x, b.y - a.y);
    for (; next < length; next += EVERY) {
      const from = { x: a.x + along.x * next, y: a.y + along.y * next };
      const outs = [{ x: along.y, y: -along.x }, { x: -along.y, y: along.x }];
      const sides = outs.map((out) => nearest(from, along, out, line).line) as [number, number];
      const across = (side: 0 | 1) => {
        const out = outs[side];
        const lines: number[] = [];
        let [at, own] = [from, line];
        while (lines.length < MOST_ACROSS) {
          const next = nearest(at, along, out, own);
          if (next.line < 0) break;
          lines.push(next.line);
          at = { x: at.x + out.x * next.distance, y: at.y + out.y * next.distance };
          own = next.line;
        }
        return lines;
      };
      beside.push({ line, sides, across });
    }
    next -= length;
  }
  return beside;
}
