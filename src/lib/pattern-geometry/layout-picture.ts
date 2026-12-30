/**
 * A small picture of the whole pattern, as some print on a page to show where the pieces go. Its
 * outlines close as well as the real ones, so they'd be taken for tiny pieces.
 */
import type { Loop } from "./loops";
import { distanceToPolygon, samplePolyline } from "./polygon";

/** A picture is drawn at most this big, next to the pattern: half size, on some that also use it to say how pages go together. */
const MAX_SCALE = 0.52;
/** Bigger than this, a small piece could be the shape of a big one (a half-size doll's), so its pieces have to be laid out as the big ones are too. */
const SMALL_SCALE = 1 / 3;
/** How far off its place in the layout a piece can be, as a share of the big one's size: the pages of a pattern can be put together a little out. */
const LAYOUT_TOLERANCE = 0.02;
/** How far the scale may differ across and down, and between a picture's pieces (as a share). */
const SCALE_TOLERANCE = 0.03;
/** How far a copy's outline may be from the piece's, once it's the same size (as a share of the piece's size). */
const SHAPE_TOLERANCE = 0.02;
/** An outline that fills this much of its box is a rectangle, which can be another's shape by chance. */
const RECTANGLE_SHARE = 0.97;
/** This many pieces have to be copies at one scale for it to be a picture. */
const MIN_COPIES = 2;

/** One of a piece's outlines, and which size it's for. */
interface OutlineOfSize {
  size: string | number;
  loop: Loop;
}

const widthOf = ({ bbox }: Loop) => bbox.maxX - bbox.minX;
const heightOf = ({ bbox }: Loop) => bbox.maxY - bbox.minY;
const isRectangle = (l: Loop) => l.area >= RECTANGLE_SHARE * widthOf(l) * heightOf(l);
const near = (a: number, b: number) => Math.abs(a - b) <= SCALE_TOLERANCE * Math.max(a, b);

/** The scale `small` is a copy of `large` at, or null if it isn't one. */
function scaleOfCopy(small: Loop, large: Loop): number | null {
  const across = widthOf(small) / widthOf(large);
  const down = heightOf(small) / heightOf(large);
  if (!(across <= MAX_SCALE && down <= MAX_SCALE) || !near(across, down)) return null;
  const blownUp = small.points.map((p) => ({ x: large.bbox.minX + (p.x - small.bbox.minX) / across, y: large.bbox.minY + (p.y - small.bbox.minY) / down }));
  const reach = SHAPE_TOLERANCE * Math.hypot(widthOf(large), heightOf(large));
  const follows = (a: Loop["points"], b: Loop["points"]) => samplePolyline([...a, a[0]], 64).every((p) => distanceToPolygon(p, b) <= reach);
  return follows(blownUp, large.points) && follows(large.points, blownUp) ? (across + down) / 2 : null;
}

/** Whether two copies are as far from each other as the pieces they're of are, at their scale. */
function isLaidOutAlike(a: { scale: number; loops: [Loop, Loop] }, b: { loops: [Loop, Loop] }): boolean {
  const from = ([small, large]: [Loop, Loop], edge: "minX" | "minY") => small.bbox[edge] - a.scale * large.bbox[edge];
  const reach = LAYOUT_TOLERANCE * Math.hypot(widthOf(a.loops[1]), heightOf(a.loops[1]));
  return Math.hypot(from(a.loops, "minX") - from(b.loops, "minX"), from(a.loops, "minY") - from(b.loops, "minY")) <= reach;
}

/** The pieces, without those of a small picture of the pattern: copies of bigger pieces, all at one scale. */
export function withoutLayoutPicture<T>(pieces: readonly T[], outlinesOf: (piece: T) => readonly OutlineOfSize[]): T[] {
  const copies: { small: T; large: T; scale: number; plain: boolean; loops: [Loop, Loop] }[] = [];
  for (const small of pieces) {
    for (const large of pieces) {
      if (small === large) continue;
      const bySize = new Map(outlinesOf(large).map((o) => [o.size, o.loop]));
      for (const { size, loop } of outlinesOf(small)) {
        const whole = bySize.get(size);
        const scale = whole ? scaleOfCopy(loop, whole) : null;
        if (scale === null) continue;
        copies.push({ small, large, scale, plain: isRectangle(loop), loops: [loop, whole!] });
        break;
      }
    }
  }
  const inPicture = new Set<T>();
  for (const copy of copies) {
    const alike = copies.filter((c) => near(c.scale, copy.scale) && (copy.scale <= SMALL_SCALE || isLaidOutAlike(copy, c)));
    const smalls = new Set(alike.map((c) => c.small));
    if (smalls.size < MIN_COPIES || new Set(alike.map((c) => c.large)).size < MIN_COPIES || alike.every((c) => c.plain)) continue;
    for (const s of smalls) inPicture.add(s);
  }
  return pieces.filter((p) => !inPicture.has(p));
}
