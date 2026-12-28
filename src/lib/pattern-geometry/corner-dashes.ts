/**
 * Which size a dashed line is drawn for, by its dashes: how long they are as well as their
 * proportions, as sizes are often told apart by length alone (dashes of 5, 6 and 8, each with gaps
 * as long). Drawing apps stretch a line's dashes a little to end where it does, and fit them to a
 * corner by cutting the line up there: the short piece has only part of the line's dashes, so a line
 * of 2 8 8 2 8 8 has corners of 8 2 8 8.
 */

/** A dashed line: its style, what it's drawn in (colour and width), its dashes and gaps, and its length in the same units. */
export interface DashedLine {
  style: string;
  paint: string;
  dashes: readonly number[];
  length: number;
}

/** The style a line counts as: its own or, for a corner piece, the one of the line it's part of. */
interface DashedStyle {
  style: string;
  /** The styles it could be when its dashes don't say which: where it is has to, or it's `style`. */
  couldBe?: string[];
  /** Whether `style` is the likeliest of those: the line is drawn like it. */
  isLikely?: boolean;
}

/** Lines with their dashes at least this many times over show what a style's dashes are. */
const LONG = 3;
/** Lines this long have hardly any stretch in their dashes: they can tell two lengths apart. */
const SURE = 10;
/** Corner pieces have theirs no more than this many times over. */
const SHORT = 2;
/** The dashes of one line come out this much longer on one piece of it than another, at most... */
const STRETCH = 1.25;
/** ...but a corner piece's can be up to this much longer... */
const MOST_LONGER = 2;
/** ...or this much shorter: they're shrunk to fit the shortest edges. */
const MOST_SHORTER = 10;
/** Dashes stretched together stay in proportion to within this. */
const PROPORTION = 1.03;
/** Dashes that differ by less than this are the same length, however long the line. */
const SAME_LENGTH = 0.04;
/** Dashes shorter than this are dots, and gaps are nothing. */
const NOTHING = 0.05;

/** Dashes and gaps in turn, ending on a gap: an odd list is run through twice, pairs of nothing at the end are left out, and one that repeats is given once. */
function inPairs(dashes: readonly number[]): number[] {
  const pairs = (dashes.length % 2 ? [...dashes, ...dashes] : [...dashes]).map((n) => (n < NOTHING ? 0 : n));
  while (pairs.length > 2 && pairs.at(-1) === 0 && pairs.at(-2) === 0) pairs.length -= 2;
  for (let part = 2; part <= pairs.length / 2; part += 2) {
    if (pairs.length % part === 0 && pairs.every((n, i) => Math.abs(n - pairs[i % part]) <= n * 0.01)) return pairs.slice(0, part);
  }
  return pairs;
}

const total = (dashes: readonly number[]) => dashes.reduce((sum, n) => sum + n, 0);

/** How many times longer `part`'s dashes are if they're a run of `whole`'s dashes and gaps, in order and starting on a dash, or null if they aren't. */
function stretchOf(part: readonly number[], whole: readonly number[]): number | null {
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

/** Lines whose dashes are the same: what they are on the longest, and how much is drawn in each line style. */
interface SameDashes {
  style: string;
  paint: string;
  dashes: number[];
  drawn: Map<string, number>;
}

/** The long lines grouped by their dashes, each group with a style of its own. */
function groupsOf(lines: readonly DashedLine[]): SameDashes[] {
  const groups: SameDashes[] = [];
  const long = lines.map((line) => ({ ...line, dashes: inPairs(line.dashes), times: line.length / total(line.dashes) })).filter((l) => l.times >= LONG);
  for (const { style, paint, dashes, length, times } of long.sort((a, b) => b.times - a.times)) {
    const same = groups
      .flatMap((g) => {
        const stretch = g.paint === paint && g.dashes.length === dashes.length ? stretchOf(dashes, g.dashes) : null;
        return stretch === null ? [] : [{ g, off: farFrom1(stretch) - 1 }];
      })
      .sort((a, b) => a.off - b.off)[0];
    // Dashes are stretched to fit a whole number of them, so the longer the line the less.
    if (same && same.off <= (times >= SURE ? Math.max(SAME_LENGTH, 1 / times) : STRETCH - 1)) same.g.drawn.set(style, (same.g.drawn.get(style) ?? 0) + length);
    else groups.push({ style, paint, dashes, drawn: new Map([[style, length]]) });
  }
  // Each goes by the style most of it is in, with the length of its dashes when another group's is the same.
  const named = groups.map((g) => ({ ...g, style: [...g.drawn].sort((a, b) => b[1] - a[1])[0][0] }));
  return named.map((g) => (named.some((o) => o.style === g.style && o.dashes !== g.dashes) ? { ...g, style: `${g.style}~${Math.max(...g.dashes).toPrecision(3)}` } : g));
}

/** Gives the style a dashed line counts as. `lines` are all the pattern's dashed lines. */
export function dashedStyles(lines: readonly DashedLine[]): (line: DashedLine) => DashedStyle {
  const groups = groupsOf(lines);
  return ({ style, paint, dashes, length }) => {
    const pairs = inPairs(dashes);
    const times = length / total(pairs);
    const fits = groups.flatMap((g) => {
      const stretch = g.paint === paint && (times <= SHORT || g.dashes.length === pairs.length) ? stretchOf(pairs, g.dashes) : null;
      return stretch !== null && stretch <= MOST_LONGER && stretch >= 1 / MOST_SHORTER ? [{ g, off: farFrom1(stretch) - 1 }] : [];
    });
    fits.sort((a, b) => a.off - b.off);
    if (times >= SURE && fits.length > 0) return { style: fits[0].g.style };
    const near = fits.filter((f) => f.off <= STRETCH - 1);
    const own = (f: { g: SameDashes }) => f.g.drawn.has(style);
    if (near.length === 1) return { style: near[0].g.style };
    // With none about as long, its own style's are likelier than another's.
    const could = near.length > 0 ? near : fits.some(own) ? fits.filter(own) : fits;
    if (could.length === 1) return { style: could[0].g.style };
    const [mine, ...others] = could.filter(own);
    return could.length > 1 ? { style: mine && others.length === 0 ? mine.g.style : style, isLikely: !!mine && others.length === 0, couldBe: could.map((f) => f.g.style) } : { style };
  };
}
