/**
 * Lines drawn again on top of themselves: a pattern printed on pages often has a line once for every page it's on.
 * They look like one line, so they're altered as one. Left in, the copies would stay where the line was, and going
 * round a piece would turn back along them. Two sizes drawn in the same place aren't copies: they look different, or
 * they're on different pattern layers.
 */

/** How far apart a line and its copy can be, in pattern units: the same line is rounded differently from page to page. */
const SAME_PLACE = 1;
/** How far apart their widths and dashes can be. */
const SAME_LOOK = 0.1;
/** Lines are only compared with those whose middles are in the same square of this size, or the ones beside it. */
const CELL = 8;

const isNear = (a: paper.Point, b: paper.Point) => Math.abs(a.x - b.x) <= SAME_PLACE && Math.abs(a.y - b.y) <= SAME_PLACE;

/** What's kept on a line, but not whether it's the one marked as the cutting line. */
function dataOf(line: paper.Path): string {
  const { isCuttingLine: _, ...rest } = line.data ?? {};
  return JSON.stringify(rest);
}

/** Whether two lines look the same. What they're drawn in and what's kept on them is only worked out here, as it's slow. */
function looksLike(a: paper.Path, b: paper.Path): boolean {
  const colour = (c: paper.Color | null) => c?.toCSS(true);
  return (
    a.opacity === b.opacity &&
    a.visible === b.visible &&
    Math.abs(a.strokeWidth - b.strokeWidth) <= SAME_LOOK &&
    (a.dashArray ?? []).length === (b.dashArray ?? []).length &&
    (a.dashArray ?? []).every((d, i) => Math.abs(d - b.dashArray[i]) <= SAME_LOOK) &&
    colour(a.strokeColor) === colour(b.strokeColor) &&
    colour(a.fillColor) === colour(b.fillColor) &&
    dataOf(a) === dataOf(b)
  );
}

/** Whether two lines go through the same points, the same way or the other way round. */
function isSamePlace(a: paper.Path, b: paper.Path): boolean {
  const last = b.segments.length - 1;
  if (a.segments.length !== last + 1 || a.closed !== b.closed) return false;
  const same = a.segments.every((s, i) => {
    const t = b.segments[i];
    return isNear(s.point, t.point) && isNear(s.handleIn, t.handleIn) && isNear(s.handleOut, t.handleOut);
  });
  return (
    same ||
    a.segments.every((s, i) => {
      const t = b.segments[last - i];
      return isNear(s.point, t.point) && isNear(s.handleIn, t.handleOut) && isNear(s.handleOut, t.handleIn);
    })
  );
}

/** The lines that are copies of another of them: all but one of each, which is the one marked as the cutting line if there is one. */
export function copiesAmong(lines: readonly paper.Path[]): Set<paper.Path> {
  const copies = new Set<paper.Path>();
  const cells = new Map<string, paper.Path[]>();
  for (const line of lines) {
    if (line.segments.length < 2) continue;
    const { x, y } = line.bounds.center;
    const [column, row] = [Math.floor(x / CELL), Math.floor(y / CELL)];
    const beside = [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => cells.get(`${column + i},${row + j}`) ?? []));
    const same = beside.find((other) => !copies.has(other) && isSamePlace(line, other) && looksLike(line, other));
    if (same && !line.data?.isCuttingLine) {
      copies.add(line);
      continue;
    }
    if (same) copies.add(same);
    const key = `${column},${row}`;
    cells.set(key, [...(cells.get(key) ?? []), line]);
  }
  return copies;
}
