import { joinedLoopStarts } from "@/lib/pattern-geometry/joined-loops";

/**
 * Takes apart a line that's several outlines of one piece (see `joinedLoopStarts`), so each can be its own size. Bringing
 * in a pattern used to join outlines that start at the same corner, and patterns saved then still have them that way.
 */
export function separateJoinedOutlines(root: paper.Item): void {
  const lines = root.getItems({
    match: (i: paper.Item) => i.className === "Path" && !!i.strokeColor && !i.fillColor && !i.data?.isCuttingLine && i.parent?.className !== "CompoundPath",
  }) as paper.Path[];
  for (const line of lines) {
    const starts = joinedLoopStarts(line.segments.map((s) => ({ x: s.point.x, y: s.point.y })), line.closed);
    if (starts.length === 0) continue;
    // Each ends at the point the next starts from.
    const first = line.segments[0].clone();
    const all = [...line.segments.map((s) => s.clone()), ...(line.closed ? [first] : [])];
    let last: paper.Item = line;
    starts.forEach((from, i) => {
      const own = all.slice(from, (starts[i + 1] ?? all.length - 1) + 1).map((s) => s.clone());
      const part = i === 0 ? line : (line.clone({ insert: false }) as paper.Path);
      part.closed = false;
      part.segments = own;
      if (part === line) return;
      part.insertAbove(last);
      last = part;
    });
  }
}
