/**
 * The shape all of a piece's lines make together, for laying it out when its own outline can't be put together (several
 * sizes drawn over each other in short lines, say). The lines are drawn on a grid, gaps in them are closed, and whatever
 * can't be reached from outside is the piece.
 */
import { simplify } from "@/lib/pattern-geometry/outline-network";
import { paperScope } from "./state";

/** The grid's cells, in pattern units: a sixteenth of an inch, or bigger for a piece that would need too many. */
const CELL = 6;
const MOST_CELLS = 250_000;
/** Gaps in the lines are closed up to twice as wide as these: the first that does nearly as well as the last. */
const REACHES = [24, 48, 96];
const NEARLY_AS_WELL = 0.85;
/** With less of the lines than this in the shape, it has a gap too wide to close, and isn't the piece. */
const LEAST_OF_LINES = 0.75;
/** A part smaller than this share of the biggest is a mark beside the piece (a diamond on a line that pages are joined by). */
const LEAST_PART = 0.02;

interface Grid { w: number; h: number; cells: Uint8Array }

interface Silhouette {
  /** Its outline, or outlines if it's in parts. None when the piece's own go round all the lines. */
  paths: paper.Path[];
  /** The share of it that the piece's own outlines go round. */
  share: number;
}

/** The cells in each row's filled stretches (first and last cell), and the ones beside them. */
function nearRows(w: number, h: number, rows: [number, number][][]): Uint8Array {
  const cells = new Uint8Array(w * h);
  rows.forEach((runs, r) => {
    for (const [from, to] of runs) for (let row = Math.max(0, r - 1); row <= Math.min(h - 1, r + 1); row++) cells.fill(1, row * w + Math.max(0, from - 1), row * w + Math.min(w - 1, to + 1) + 1);
  });
  return cells;
}

/** Each filled cell grown by `by` cells each way. */
function grow({ w, h, cells }: Grid, by: number): Grid {
  // Along the rows, then down the columns: a cell's filled when one was within reach before it or after it.
  const along = (from: Uint8Array, lines: number, length: number, line: number, step: number) => {
    const to = new Uint8Array(from.length);
    for (let l = 0; l < lines; l++) {
      for (const back of [false, true]) {
        let left = 0;
        for (let i = 0; i < length; i++) {
          const at = l * line + (back ? length - 1 - i : i) * step;
          if (from[at]) left = by + 1;
          if (left > 0) {
            to[at] = 1;
            left--;
          }
        }
      }
    }
    return to;
  };
  return { w, h, cells: along(along(cells, h, w, w, 1), w, h, 1, w) };
}

const inverse = ({ w, h, cells }: Grid): Grid => ({ w, h, cells: cells.map((c) => (c ? 0 : 1)) });
const shrink = (grid: Grid, by: number): Grid => inverse(grow(inverse(grid), by));
const count = ({ cells }: Grid) => cells.reduce((sum, c) => sum + c, 0);

/** The filled cells and everything they go round. The grid's edge is outside. */
function fillInside({ w, h, cells }: Grid): Grid {
  const inside = new Uint8Array(w * h).fill(1);
  const queue = [0];
  inside[0] = 0;
  while (queue.length > 0) {
    const at = queue.pop()!;
    const c = at % w;
    for (const next of [c > 0 ? at - 1 : -1, c < w - 1 ? at + 1 : -1, at - w, at + w]) {
      if (next < 0 || next >= w * h || !inside[next] || cells[next]) continue;
      inside[next] = 0;
      queue.push(next);
    }
  }
  return { w, h, cells: inside };
}

/** What lines on a grid go round, with gaps up to twice `reach` cells closed, and without lines that stick out on their own. */
function closedIn(lines: Grid, reach: number): Grid {
  const solid = shrink(fillInside(grow(lines, reach)), reach);
  const body = grow(shrink(solid, 1), 1);
  return { ...solid, cells: solid.cells.map((c, i) => c & body.cells[i]) };
}

/** The cells round the edge of each filled part, in order. Not round holes. */
function edgesOf({ w, h, cells }: Grid): number[][] {
  const isFilled = (c: number, r: number) => c >= 0 && r >= 0 && c < w && r < h && cells[r * w + c] === 1;
  // Each side of a filled cell with nothing beyond it, by the corner it starts from, going round with the cell on the right.
  const sides = new Map<number, { to: number; cell: number }[]>();
  const corner = (c: number, r: number) => r * (w + 1) + c;
  const add = (from: number, to: number, cell: number) => {
    const there = sides.get(from);
    if (there) there.push({ to, cell });
    else sides.set(from, [{ to, cell }]);
  };
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    if (!isFilled(c, r)) continue;
    const cell = r * w + c;
    if (!isFilled(c, r - 1)) add(corner(c, r), corner(c + 1, r), cell);
    if (!isFilled(c + 1, r)) add(corner(c + 1, r), corner(c + 1, r + 1), cell);
    if (!isFilled(c, r + 1)) add(corner(c + 1, r + 1), corner(c, r + 1), cell);
    if (!isFilled(c - 1, r)) add(corner(c, r + 1), corner(c, r), cell);
  }
  const loops: { cells: number[]; area: number }[] = [];
  for (const start of sides.keys()) {
    while (sides.get(start)!.length > 0) {
      const loop: number[] = [];
      let area = 0;
      let at = start;
      let last = -1;
      do {
        const ways = sides.get(at)!;
        // Where two cells touch at a corner, stay with the same one.
        const [way] = ways.splice(Math.max(0, ways.findIndex((s) => s.cell === last)), 1);
        const [x, y, toX, toY] = [at % (w + 1), Math.floor(at / (w + 1)), way.to % (w + 1), Math.floor(way.to / (w + 1))];
        area += (x * toY - toX * y) / 2;
        if (way.cell !== last) loop.push(way.cell);
        last = way.cell;
        at = way.to;
      } while (at !== start);
      loops.push({ cells: loop, area });
    }
  }
  const biggest = Math.max(0, ...loops.map((l) => l.area));
  return loops.filter((l) => l.area > biggest * LEAST_PART).map((l) => l.cells);
}

/** How far off a straight line a point can be and still be left out of it, in pattern units. */
const STRAIGHT = 0.5;

/**
 * The shape some lines make together, or null when they don't go round it. `outlineRows` gives the stretches of each
 * row that the piece's own outlines go round, on a grid of `cell`-sized squares that fills `bounds`.
 */
export function silhouetteOf(lines: paper.Path[], outlineRows: (bounds: paper.Rectangle, cell: number) => [number, number][][]): Silhouette | null {
  const scope = paperScope!;
  const box = lines.reduce((all, l) => all.unite(l.bounds), lines[0].bounds);
  const cell = Math.max(CELL, Math.sqrt((box.width * box.height) / MOST_CELLS));
  const pad = Math.ceil(REACHES[REACHES.length - 1] / cell) + 2;
  const w = Math.ceil(box.width / cell) + pad * 2;
  const h = Math.ceil(box.height / cell) + pad * 2;
  const middle = box.center;
  const origin = middle.subtract([(w * cell) / 2, (h * cell) / 2]);
  // Each cell keeps the point on a line in it that's farthest out, so the shape's edge is on the lines, and the same
  // whichever way up the piece is.
  const drawn: Grid = { w, h, cells: new Uint8Array(w * h) };
  const points = new Map<number, { x: number; y: number; out: number }>();
  const samples: number[] = [];
  const draw = (x: number, y: number) => {
    const at = Math.floor((y - origin.y) / cell) * w + Math.floor((x - origin.x) / cell);
    drawn.cells[at] = 1;
    samples.push(at);
    const out = (x - middle.x) ** 2 + (y - middle.y) ** 2;
    const kept = points.get(at);
    if (!kept || out > kept.out) points.set(at, { x, y, out });
  };
  for (const line of lines) {
    for (const curve of line.curves) {
      const [a, b] = [curve.point1, curve.point2];
      const isCurved = curve.hasHandles();
      const n = Math.max(1, Math.ceil((isCurved ? curve.length : a.getDistance(b)) / (cell / 2)));
      for (let i = 0; i < n; i++) {
        const pt = isCurved ? curve.getPointAtTime(i / n) : null;
        draw(pt ? pt.x : a.x + ((b.x - a.x) * i) / n, pt ? pt.y : a.y + ((b.y - a.y) * i) / n);
      }
    }
    if (!line.closed && line.lastSegment) draw(line.lastSegment.point.x, line.lastSegment.point.y);
  }
  // Closing the gaps is slow, and there's no need when the outlines hold every line, as most pieces' do.
  const rows = outlineRows(new scope.Rectangle(origin, new scope.Size(w * cell, h * cell)), cell);
  const held = nearRows(w, h, rows);
  if (samples.every((at) => held[at])) return { paths: [], share: 1 };
  const tries = REACHES.map((reach) => closedIn(drawn, Math.ceil(reach / cell)));
  const most = count(tries[tries.length - 1]);
  const shape = tries.find((grid) => count(grid) >= most * NEARLY_AS_WELL)!;
  if (samples.filter((at) => shape.cells[at]).length < samples.length * LEAST_OF_LINES) return null;
  const paths = edgesOf(shape).map((edge) => new scope.Path({
    segments: simplify(edge.map((at) => points.get(at) ?? { x: origin.x + ((at % w) + 0.5) * cell, y: origin.y + (Math.floor(at / w) + 0.5) * cell }), STRAIGHT).map(({ x, y }) => [x, y]),
    closed: true,
    insert: false,
  }));
  if (paths.length === 0) return null;
  let inside = 0;
  let outlined = 0;
  rows.forEach((runs, r) => {
    for (const [from, to] of runs) outlined += to - from + 1;
    for (const [from, to] of runs) for (let c = from; c <= to; c++) inside += shape.cells[r * w + c];
  });
  // Outlines that go round more than it does: a side of the piece was left open, and only the strips between its lines are in it.
  const size = count(shape);
  return outlined > size ? null : { paths, share: inside / size };
}
