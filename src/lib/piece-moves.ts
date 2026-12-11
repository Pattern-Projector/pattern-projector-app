/**
 * Where a piece has been moved to in Project. A move is a 2D matrix [a, b, c, d, e, f] (the same
 * order as SVG's matrix()), in pattern units: 96 per inch from the pattern's top left. Moving,
 * turning and flipping a piece each add a step to its move, so they can be done in any order.
 */
export type PieceMove = [number, number, number, number, number, number];
export type PieceMoves = Record<string, PieceMove>;

interface Pt {
  x: number;
  y: number;
}

/** A box in pattern units. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A piece's corners on the pattern, going round: top left, top right, bottom right, bottom left. */
export type Quad = [Pt, Pt, Pt, Pt];

export const NO_MOVE: PieceMove = [1, 0, 0, 1, 0, 0];

/** `m` done after `n`. */
export function multiply(m: PieceMove, n: PieceMove): PieceMove {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: PieceMove): PieceMove {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return NO_MOVE;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

export function applyMove(m: PieceMove, p: Pt): Pt {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

export function isNoMove(m: PieceMove): boolean {
  return m.every((v, i) => Math.abs(v - NO_MOVE[i]) < 1e-9);
}

/** `move`, then shifted by (dx, dy). */
export function shiftMove(move: PieceMove, dx: number, dy: number): PieceMove {
  return multiply([1, 0, 0, 1, dx, dy], move);
}

/** `move`, then turned clockwise by `deg` degrees (as seen on the pattern) about `centre`. */
export function turnMove(move: PieceMove, centre: Pt, deg: number): PieceMove {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  const turn: PieceMove = [cos, sin, -sin, cos, centre.x - cos * centre.x + sin * centre.y, centre.y - sin * centre.x - cos * centre.y];
  return multiply(turn, move);
}

/**
 * `move`, then turned over across the line through `centre` that runs along `along` (any length,
 * not zero). Along the screen's up and down, that's a flip left to right.
 */
export function flipMove(move: PieceMove, centre: Pt, along: Pt): PieceMove {
  const len = Math.hypot(along.x, along.y) || 1;
  const dx = along.x / len, dy = along.y / len;
  const a = 2 * dx * dx - 1, b = 2 * dx * dy, d = 2 * dy * dy - 1;
  const flip: PieceMove = [a, b, b, d, centre.x - a * centre.x - b * centre.y, centre.y - b * centre.x - d * centre.y];
  return multiply(flip, move);
}

/** The matrix as SVG writes it. */
export function moveToSvg(m: PieceMove): string {
  return `matrix(${m.map((v) => +v.toFixed(6)).join(" ")})`;
}

export function rectCentre(r: Rect): Pt {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** A piece's box once it's been moved. */
export function movedQuad(bounds: Rect, move: PieceMove): Quad {
  const { x, y, w, h } = bounds;
  return [
    applyMove(move, { x, y }),
    applyMove(move, { x: x + w, y }),
    applyMove(move, { x: x + w, y: y + h }),
    applyMove(move, { x, y: y + h }),
  ];
}

function quadArea(q: Quad): number {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function pointInQuad(p: Pt, q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * The piece under a point: when boxes overlap, the smallest, since a small piece is usually
 * sitting on a bigger one. Later pieces win a tie, as they're drawn on top.
 */
export function pieceAt(p: Pt, boxes: { name: string; quad: Quad }[]): string | null {
  let best: { name: string; area: number } | null = null;
  for (const box of boxes) {
    if (!pointInQuad(p, box.quad)) continue;
    const area = quadArea(box.quad);
    if (!best || area <= best.area) best = { name: box.name, area };
  }
  return best?.name ?? null;
}

/** The moves read from what was saved: anything that isn't six numbers is left out. */
export function readPieceMoves(raw: unknown): PieceMoves {
  const moves: PieceMoves = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return moves;
  for (const [name, m] of Object.entries(raw)) {
    if (!Array.isArray(m) || m.length !== 6 || !m.every((v) => typeof v === "number" && Number.isFinite(v))) continue;
    if (!isNoMove(m as PieceMove)) moves[name] = m as PieceMove;
  }
  return moves;
}
