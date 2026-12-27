/**
 * Which size's line a corner piece belongs to. Drawing apps fit dashes to a corner by cutting the
 * line up there, and the short piece has only part of the line's dashes: a line of 2 8 8 2 8 8 has
 * corners of 8 2 8 8. On their own they look like another line style.
 */

/** A dashed line: its style, what it's drawn in (colour and width), its dashes and gaps, and its length in the same units. */
export interface DashedLine {
  style: string;
  paint: string;
  dashes: readonly number[];
  length: number;
}

/** Lines with their dashes at least this many times over show what a style's dashes are. */
const LONG = 4;
/** Corner pieces have theirs no more than this many times over. */
const SHORT = 2.6;
/** The dashes of one line come out this much longer on one piece of it than another, at most... */
const STRETCH = 1.25;
/** ...but a corner piece's can be up to this much longer... */
const MOST_LONGER = 2;
/** ...or this much shorter: they're shrunk to fit the shortest edges. */
const MOST_SHORTER = 10;
/** Dashes stretched together stay in proportion to within this. */
const PROPORTION = 1.08;

/** Dashes and gaps in turn, ending on a gap: an odd list is run through twice, and pairs of nothing at the end are left out. */
function inPairs(dashes: readonly number[]): number[] {
  const pairs = dashes.length % 2 ? [...dashes, ...dashes] : [...dashes];
  while (pairs.length > 2 && pairs.at(-1) === 0 && pairs.at(-2) === 0) pairs.length -= 2;
  return pairs;
}

const total = (dashes: readonly number[]) => dashes.reduce((sum, n) => sum + n, 0);

/** How many times longer `part`'s dashes are if they're a run of `whole`'s dashes and gaps, in order and starting on a dash, or null if they aren't. */
function stretchOf(part: readonly number[], whole: readonly number[]): number | null {
  if (part.length > whole.length) return null;
  let nearest: number | null = null;
  for (let start = 0; start < whole.length; start += 2) {
    const run = part.map((_, i) => whole[(start + i) % whole.length]);
    // A dot is a dash with no length, and is only ever a dot.
    if (run.some((n, i) => n === 0 !== (part[i] === 0))) continue;
    const ratios = part.flatMap((n, i) => (n > 0 ? [n / run[i]] : []));
    if (ratios.length === 0 || Math.max(...ratios) > Math.min(...ratios) * PROPORTION) continue;
    const ratio = total(part) / total(run);
    if (nearest === null || farFrom1(ratio) < farFrom1(nearest)) nearest = ratio;
  }
  return nearest;
}

/** How many times longer or shorter something is, from how many times longer. */
const farFrom1 = (ratio: number) => Math.max(ratio, 1 / ratio);
/** Whether dashes are the same but for how one line's are stretched. */
const isNear = (ratio: number | null) => ratio !== null && farFrom1(ratio) <= STRETCH;

/**
 * Gives the style of the line a corner piece is part of, or a line's own when it isn't a corner
 * piece or there's no telling which line it's part of. `lines` are all the pattern's dashed lines.
 */
export function cornerStyles(lines: readonly DashedLine[]): (line: DashedLine) => string {
  const long: { style: string; paint: string; dashes: number[] }[] = [];
  for (const { style, paint, dashes, length } of lines) {
    const pairs = inPairs(dashes);
    if (!(length >= total(pairs) * LONG)) continue;
    // Two sizes can share a style, with dashes of different lengths.
    const known = long.some((l) => l.style === style && l.paint === paint && l.dashes.length === pairs.length && isNear(stretchOf(pairs, l.dashes)));
    if (!known) long.push({ style, paint, dashes: pairs });
  }
  return ({ style, paint, dashes, length }) => {
    const pairs = inPairs(dashes);
    if (!(length <= total(pairs) * SHORT)) return style;
    const fits = long.flatMap((l) => {
      const stretch = l.paint === paint ? stretchOf(pairs, l.dashes) : null;
      return stretch !== null && stretch <= MOST_LONGER && stretch >= 1 / MOST_SHORTER ? [{ style: l.style, stretch }] : [];
    });
    const near = new Set(fits.filter((f) => isNear(f.stretch)).map((f) => f.style));
    if (near.has(style)) return style;
    if (near.size > 0) return near.size === 1 ? [...near][0] : style;
    const any = new Set(fits.map((f) => f.style));
    return any.size === 1 && !long.some((l) => l.style === style) ? [...any][0] : style;
  };
}
