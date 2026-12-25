/**
 * A piece's outline drawn as several lines that meet end to end, made into one closed line so
 * seam allowance can go all round it. Tiled PDFs draw a piece on every page it crosses, so its
 * outline comes in as one line per page.
 */
import { isOriginalLine } from "./original-lines";
import { paperScope } from "./state";

/** How far apart two lines' ends can be and still be one line: pages cut a line a hair apart. */
const END_REACH = 2;

/** Whether an item is in a grainline, notch or other mark, not a line of the piece. */
function inMark(item: paper.Item): boolean {
  for (let at: paper.Item | null = item; at && at.className !== "Layer"; at = at.parent) {
    const d = at.data || {};
    if (d.isGrainline || d.isNotch || d.isHelper || d.isStamp || d.isArrowGroup || isOriginalLine(at)) return true;
  }
  return false;
}

/** Whether a line could be the next part of `like`'s outline: open, drawn the same, and of the same size. */
function isOutlinePart(item: paper.Item, like: paper.Path): item is paper.Path {
  if (item.className !== "Path" || item.parent?.className === "CompoundPath") return false;
  const path = item as paper.Path;
  const d = path.data || {};
  if (path.closed || path.segments.length < 2 || inMark(path)) return false;
  if (d.isCenterLine || d.isMirrorLine || d.isSeamAllowance || d.seamLinkId) return false;
  if (d.layer !== like.data?.layer) return false;
  if (Math.abs((path.strokeWidth || 0) - (like.strokeWidth || 0)) > 0.01) return false;
  return (path.dashArray?.length ?? 0) > 0 === (like.dashArray?.length ?? 0) > 0;
}

/** A copy of a line, not in the pattern, in the page's own coordinates. */
function globalCopy(path: paper.Path): paper.Path {
  const copy = path.clone({ insert: false }) as paper.Path;
  if (path.parent) copy.transform(path.parent.globalMatrix);
  return copy;
}

/** The lines from `start` round to where it began, each turned to run the same way, or null if they don't close up. */
function ringFrom(start: paper.Path): { source: paper.Path; line: paper.Path }[] | null {
  const others = start.layer!.getItems({ match: (i: paper.Item) => i !== start && isOutlinePart(i, start) }) as paper.Path[];
  const copies = new Map(others.map((p) => [p, globalCopy(p)]));
  const ring = [{ source: start, line: globalCopy(start) }];
  const head = ring[0].line.firstSegment.point;
  // A line whose own ends meet is closed already.
  if (ring[0].line.lastSegment.point.getDistance(head) <= END_REACH) return null;
  for (;;) {
    const tail = ring[ring.length - 1].line.lastSegment.point;
    if (ring.length >= 2 && tail.getDistance(head) <= END_REACH) return ring;
    let best: { source: paper.Path; flip: boolean } | null = null;
    let bestDist = END_REACH;
    for (const [source, copy] of copies) {
      for (const flip of [false, true]) {
        const d = (flip ? copy.lastSegment : copy.firstSegment).point.getDistance(tail);
        if (d <= bestDist) {
          best = { source, flip };
          bestDist = d;
        }
      }
    }
    if (!best) return null;
    const line = copies.get(best.source)!;
    copies.delete(best.source);
    if (best.flip) line.reverse();
    ring.push({ source: best.source, line });
  }
}

/**
 * Joins the lines that go round a piece with `start` into one closed line, in their place, drawn
 * like `start`. Returns it, or null when `start` isn't part of such a ring (it's left as it is).
 */
export function joinOutlineRing(start: paper.Path): paper.Path | null {
  if (!paperScope || start.closed || !start.layer || !start.parent || !isOutlinePart(start, start)) return null;
  const ring = ringFrom(start);
  if (!ring) return null;
  const scope = paperScope;
  const joined = new scope.Path({ insert: false });
  for (const { line } of ring) {
    for (const seg of line.segments) {
      const last = joined.lastSegment;
      if (last && last.point.getDistance(seg.point) <= END_REACH) last.handleOut = seg.handleOut.clone();
      else joined.add(new scope.Segment(seg.point, seg.handleIn, seg.handleOut));
    }
  }
  const [first, last] = [joined.firstSegment, joined.lastSegment];
  if (joined.segments.length > 2 && first.point.getDistance(last.point) <= END_REACH) {
    first.handleIn = last.handleIn.clone();
    last.remove();
  }
  joined.closed = true;
  joined.transform(start.parent.globalMatrix.inverted());
  joined.style = start.style;
  joined.strokeScaling = start.strokeScaling;
  // Its size and style group, so it's shown, hidden and saved with them.
  joined.data = { ...(start.data || {}) };
  joined.insertAbove(start);
  for (const { source } of ring) source.remove();
  return joined;
}
