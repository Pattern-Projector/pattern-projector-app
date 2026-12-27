/**
 * Sizes whose outline of a piece closes along the wrong line (one across it, say), so it's cut short: it's much
 * smaller than the sizes next to it. It can be too small to be taken for the same piece, and is then
 * found as a piece of its own.
 */
import { distanceToLines } from "./near-lines";
import { bboxContainsPoint, polylineLength, samplePolyline } from "./polygon";
import type { SizedPiece, SizeOutline } from "./size-outlines";
import type { Point2D } from "./types";

/** An outline is cut short when it has less than this much of the area the sizes next to it say. */
const MUCH_SMALLER = 0.85;
/** How far apart two sizes next to each other run at most, in the same units as the outlines at 96 an inch (3/4 in). */
const NEXT_SIZE = 72;
/** At least this much of an outline that's cut short runs along the next size's. The rest is the wrong line. */
const ALONG_NEXT = 0.5;
/** How far apart the places looked at along an outline are. */
const STEP = 8;

/** An outline that's cut short. */
interface ShortOutline {
  outline: SizeOutline;
  /** The piece it's a size of: not always the one it was found in. */
  piece: SizedPiece;
  /** Where it's nowhere near the sizes next to it. */
  stray: Point2D[][];
}

/** The sizes nearest to one, on both sides or, at an end, the one next to it. */
function nextTo(outlines: readonly SizeOutline[], size: number): SizeOutline[] {
  const bySize = [...outlines].filter((o) => o.size !== size).sort((a, b) => a.size - b.size);
  return [bySize.filter((o) => o.size < size).pop(), bySize.find((o) => o.size > size)].filter((o): o is SizeOutline => !!o);
}

/** The area a size should have, going by those next to it: in between, or no smaller than the one below. */
function areaExpected(size: number, next: readonly SizeOutline[]): number {
  const [a, b] = next;
  if (b) return a.loop.area + ((b.loop.area - a.loop.area) * (size - a.size)) / (b.size - a.size);
  // A smallest size can be a good deal smaller than the next.
  return a.size < size ? a.loop.area : 0;
}

/** A piece's outlines without those that are much smaller than the sizes next to them, the worst taken out first. */
function withoutShort(outlines: readonly SizeOutline[]): SizeOutline[] {
  const left = [...outlines];
  while (left.length > 2) {
    const shares = left.map((o) => o.loop.area / (areaExpected(o.size, nextTo(left, o.size)) || Infinity) || 1);
    const least = shares.indexOf(Math.min(...shares));
    if (shares[least] >= MUCH_SMALLER) break;
    left.splice(least, 1);
  }
  return left;
}

/** Where an outline is further from the sizes next to it than two sizes are, or null when it hardly runs along them at all. */
function strayFrom({ loop }: SizeOutline, next: readonly SizeOutline[]): Point2D[][] | null {
  const off = distanceToLines(next.map((o) => [...o.loop.points, o.loop.points[0]]), NEXT_SIZE);
  const round = [...loop.points, loop.points[0]];
  const places = samplePolyline(round, Math.max(3, Math.ceil(polylineLength(round) / STEP))).slice(0, -1);
  const far = places.map((p) => off(p) > NEXT_SIZE);
  if (far.filter((f) => !f).length < ALONG_NEXT * places.length) return null;
  const n = places.length;
  const stray: Point2D[][] = [];
  const start = far.indexOf(false);
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    if (!far[i]) continue;
    if (far[(i + n - 1) % n]) stray[stray.length - 1].push(places[i]);
    else stray.push([places[i]]);
  }
  return stray.filter((s) => s.length > 1);
}

/** The outlines that are cut short, of the pieces found. Lines and sizes are in pattern units (96 an inch). */
export function shortOutlines(pieces: readonly SizedPiece[]): ShortOutline[] {
  const short: ShortOutline[] = [];
  const whole = new Map(pieces.map((p) => [p, withoutShort(p.outlines)]));
  const add = (outline: SizeOutline, piece: SizedPiece) => {
    const next = nextTo(whole.get(piece)!, outline.size);
    const stray = next.length > 0 && strayFrom(outline, next);
    return stray && stray.length > 0 ? { outline, piece, stray } : null;
  };
  for (const piece of pieces) {
    for (const outline of piece.outlines) {
      const one = whole.get(piece)!.includes(outline) ? null : add(outline, piece);
      if (one) short.push(one);
    }
  }
  for (const piece of pieces) {
    // Found on its own: sizes a bigger piece round it has none of. A piece drawn inside another has the same sizes.
    for (const of of pieces) {
      const has = whole.get(of)!;
      if (of === piece || has.length < 2 || piece.outlines.some((o) => has.some((w) => w.size === o.size))) continue;
      const all = piece.outlines.map((outline) => {
        const next = nextTo(has, outline.size);
        const { minX, minY, maxX, maxY } = outline.loop.bbox;
        const within = next.some(({ loop: { bbox } }) => bboxContainsPoint(bbox, { x: minX, y: minY }, NEXT_SIZE) && bboxContainsPoint(bbox, { x: maxX, y: maxY }, NEXT_SIZE));
        const least = Math.min(...next.map((o) => o.loop.area));
        return within && outline.loop.area < MUCH_SMALLER * least ? add(outline, of) : null;
      });
      if (!all.every((s): s is ShortOutline => s !== null)) continue;
      short.push(...all.filter((s) => !short.some((o) => o.outline === s.outline)));
      break;
    }
  }
  return short;
}
