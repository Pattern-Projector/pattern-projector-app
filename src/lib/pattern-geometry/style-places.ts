/**
 * Tells sizes apart by where their lines are, when what they're drawn like doesn't: two sizes in one
 * line style, or one size in two. Sizes sit inside each other in the same order all round a piece,
 * so each has the same sizes beside it. Where that doesn't say, a person can (see `splitByHand`).
 */
import { linesBeside, type Beside, type BesideLine } from "./line-neighbours";
import { distanceToLines } from "./near-lines";
import { bboxOf, polylineLength, samplePolyline } from "./polygon";
import type { Point2D } from "./types";

/** A line, its style and what it's drawn in (colour and width). */
export interface PlacedLine extends BesideLine {
  style: string;
  paint: string;
  dashed: boolean;
  /** The lines that carry on from each other have the same one: they're of one size. */
  chain?: string;
}

/** What the lines' places say. */
interface StylePlaces {
  /** The style of each line that isn't what it's drawn like, by id. */
  lines: Map<string, string>;
  /** The styles that are two sizes, and what those are called. */
  split: Map<string, string[]>;
  /** The styles that are the same size as another, and which. */
  joined: Map<string, string>;
}

/** A style is beside another when it is at this share of the places where either has something beside it. */
const BESIDE = 0.2;
/** A style is two sizes when it's seen from at least this share of its places again, past other sizes. */
const SEEN_AGAIN = 0.1;
/** Of the places where that is, this share have to have one of each size. */
const AGREE = 0.9;
/** Two styles are one size when they're seen past each other from no more than this share of places. */
const NEVER = 0.02;
/** How many places along a line, or a chain of them, have to say what it is. */
const PLACES = 2;

/** Two lines are a seam allowance apart when they're within this share of the same distance from each other at this share of the places looked at. Of two sizes it's up to two thirds. */
const STEADY_WITHIN = 0.1;
const STEADY = 0.8;
/** How far apart those places are, how close is on the same line (a fold), and the furthest the largest size is from the smallest. */
const STEADY_EVERY = 60;
const SAME_LINE = 2;
const FURTHEST_SIZE = 400;

/** Things in groups, by a key of each. */
function groupBy<T, K>(things: Iterable<T>, keyOf: (thing: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const thing of things) {
    const group = groups.get(keyOf(thing));
    if (group) group.push(thing);
    else groups.set(keyOf(thing), [thing]);
  }
  return groups;
}

/** The furthest a line's end is from where the next size's stops. */
const NEAREST_STOP = 120;
/** Lines that stop closer than this are at a corner the sizes share, which says nothing. */
const SHARED_STOP = 10;

const endsOf = ({ points, closed }: PlacedLine) => (closed || points.length < 2 ? [] : [points[0], points[points.length - 1]]);

const count = <K>(counts: Map<K, number>, key: K, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by);

/** How the styles are beside each other, from every place looked from. */
function besideEachOther(places: readonly Beside[], styleOf: (line: number) => string) {
  /** Each style's places with something beside them, and how many have each other style. */
  const counts = new Map<string, { places: number; styles: Map<string, number> }>();
  for (const { line, sides } of places) {
    const own = styleOf(line);
    const others = new Set(sides.filter((n) => n >= 0).map(styleOf));
    others.delete(own);
    if (others.size === 0) continue;
    const c = counts.get(own) ?? { places: 0, styles: new Map() };
    counts.set(own, c);
    c.places++;
    for (const other of others) count(c.styles, other);
  }
  const share = (a: string, b: string) => (counts.get(a)?.styles.get(b) ?? 0) / Math.max(1, counts.get(a)?.places ?? 0);
  /** The styles beside one, each often seen from the other too: not a frame that's near everything. */
  return (style: string) => [...(counts.get(style)?.styles.keys() ?? [])].filter((other) => share(style, other) >= BESIDE && share(other, style) >= BESIDE);
}

/** The styles beside a style in groups: two are together when a line has one on each side. */
function groupsBeside(places: readonly Beside[], styleOf: (line: number) => string, beside: readonly string[]): string[][] {
  const together = new Map<string, number>();
  for (const { sides } of places) {
    const [a, b] = sides.map((n) => (n < 0 ? "" : styleOf(n))).sort();
    if (a !== b && beside.includes(a) && beside.includes(b)) count(together, `${a}\n${b}`);
  }
  let groups = beside.map((style) => [style]);
  for (const [pair, times] of together) {
    if (times < places.length * NEVER) continue;
    const [a, b] = pair.split("\n");
    const [ga, gb] = [a, b].map((s) => groups.find((g) => g.includes(s))!);
    if (ga !== gb) groups = [...groups.filter((g) => g !== ga && g !== gb), [...ga, ...gb]];
  }
  return groups;
}

/** The chains of lines in one style that are two sizes, each with which of the two it is (or -1 when there's no telling), or null when they're one size. */
function twoSizes(style: string, places: readonly Beside[], styleOf: (line: number) => string, beside: readonly string[], chainOf: (line: number) => string, lines: readonly PlacedLine[]): Map<string, number> | null {
  const groups = groupsBeside(places, styleOf, beside);
  if (groups.length !== 2) return null;
  const votes = new Map<string, [number, number]>();
  for (const { line, sides } of places) {
    const v = votes.get(chainOf(line)) ?? [0, 0];
    votes.set(chainOf(line), v);
    groups.forEach((g, i) => {
      if (sides.some((n) => n >= 0 && g.includes(styleOf(n)))) v[i]++;
    });
  }
  const sizeOf = new Map([...votes].map(([chain, [a, b]]) => [chain, Math.max(a, b) < PLACES || Math.min(a, b) * 2 > Math.max(a, b) ? -1 : a > b ? 0 : 1]));
  // Pieces can be in different sizes, so a size can have others beside it in each. Two sizes are seen past each other in one piece.
  let [again, agree] = [0, 0];
  for (const place of places) {
    for (const side of [0, 1] as const) {
      const across = place.across(side);
      const at = across.findIndex((n) => styleOf(n) === style);
      const between = across.slice(0, Math.max(0, at)).map(styleOf);
      // The other side of a narrow piece has the same sizes again, in turn.
      if (at < 0 || new Set(between).size < 2 || new Set(between).size < between.length) continue;
      const pair = [place.line, across[at]].map((n) => sizeOf.get(chainOf(n)) ?? -1);
      if (pair.includes(-1)) continue;
      again++;
      if (pair[0] !== pair[1]) agree++;
    }
  }
  if (again < places.length * SEEN_AGAIN || agree < again * AGREE) return null;
  // Where sizes share an edge nothing is beside it, but each size's line stops nearest the ones next to it.
  const ends = groups.map((g) => lines.flatMap((l, n) => (g.includes(styleOf(n)) ? endsOf(l) : [])));
  const nearestIn = (group: number, at: Point2D) => ends[group].reduce((least, e) => Math.min(least, Math.hypot(e.x - at.x, e.y - at.y)), Infinity);
  const stops = new Map<string, Set<number>>();
  lines.forEach((l, n) => {
    if (styleOf(n) !== style || (sizeOf.get(chainOf(n)) ?? -1) >= 0) return;
    const near = stops.get(chainOf(n)) ?? new Set<number>();
    stops.set(chainOf(n), near);
    for (const at of endsOf(l)) {
      const [a, b] = [nearestIn(0, at), nearestIn(1, at)];
      const [least, most] = [Math.min(a, b), Math.max(a, b)];
      if (least > SHARED_STOP && least <= NEAREST_STOP && least * 2 < most) near.add(a < b ? 0 : 1);
    }
  });
  for (const [chain, near] of stops) if (near.size === 1) sizeOf.set(chain, [...near][0]);
  return sizeOf;
}

/** Whether one of two solid lines is the stitching line of the other: the same distance from it nearly all the way, which sizes aren't. */
function isSeamAllowance(a: readonly PlacedLine[], b: readonly PlacedLine[]): boolean {
  const runOf = ({ points, closed }: PlacedLine) => (closed ? [...points, points[0]] : [...points]);
  const toOther = distanceToLines(b.map(runOf), FURTHEST_SIZE);
  const apart = a
    .flatMap((l) => samplePolyline(runOf(l), Math.max(3, Math.ceil(polylineLength(l.points, l.closed) / STEADY_EVERY))).map(toOther))
    .filter((d) => d > SAME_LINE && d < Infinity)
    .sort((x, y) => x - y);
  const usual = apart[Math.floor(apart.length / 2)] ?? 0;
  return apart.filter((d) => Math.abs(d - usual) <= STEADY_WITHIN * usual).length >= STEADY * apart.length;
}

/** Pairs of dashed styles that are one size each: never seen past each other, with the same sizes beside them, or ones that are such pairs too. */
function sameSizes(styles: readonly string[], seen: (a: string, b: string) => boolean, besideOf: (style: string) => string[]): [string, string][] {
  let pairs: [string, string][] = styles.flatMap((a, i) =>
    styles.slice(i + 1).flatMap((b): [string, string][] => (!seen(a, b) && besideOf(a).some((s) => besideOf(b).includes(s)) ? [[a, b]] : [])),
  );
  for (;;) {
    const isSame = (a: string, b: string) => a === b || pairs.some((p) => p.includes(a) && p.includes(b));
    const kept = pairs.filter(([a, b]) => {
      const [p, q] = [besideOf(a), besideOf(b)];
      return p.length >= 2 && q.length >= 2 && p.every((s) => q.some((o) => isSame(s, o))) && q.every((s) => p.some((o) => isSame(s, o)));
    });
    if (kept.length === pairs.length) return kept;
    pairs = kept;
  }
}

/** Finds the styles that are two sizes, and the sizes that are in two styles, by where their lines are. */
export function stylesByPlace(lines: readonly PlacedLine[]): StylePlaces {
  const found: StylePlaces = { lines: new Map(), split: new Map(), joined: new Map() };
  const styles = lines.map((l) => l.style);
  const styleOf = (n: number) => styles[n];
  const chainOf = (n: number) => lines[n].chain ?? lines[n].id;
  const places = linesBeside(lines);
  const placesOf = groupBy(places, (p) => p.line);
  const linesIn = () => groupBy(lines.keys(), styleOf);
  const firstOf = new Map([...linesIn()].map(([style, of]) => [style, of[0]]));
  const placesIn = (of: readonly number[]) => of.flatMap((n) => placesOf.get(n) ?? []);

  const isDashed = (style: string) => lines[firstOf.get(style)!].dashed;
  const name = (n: number, style: string) => {
    styles[n] = style;
    found.lines.set(lines[n].id, style);
  };

  // Two sizes in one style.
  let besideNow = besideEachOther(places, styleOf);
  for (const [style, of] of linesIn()) {
    // Solid lines are all sorts of things: only the dashed sizes beside them count, and only the largest and smallest size, with one of those beside each.
    const solid = !lines[of[0]].dashed;
    const beside = besideNow(style).filter((s) => !solid || isDashed(s));
    if (beside.length < 2 || (solid && beside.length > 2)) continue;
    const sizes = twoSizes(style, placesIn(of), styleOf, beside, chainOf, lines);
    if (!sizes) continue;
    const sizeOf = (n: number) => sizes.get(chainOf(n)) ?? -1;
    if (solid && isSeamAllowance(of.filter((n) => sizeOf(n) === 0).map((n) => lines[n]), of.filter((n) => sizeOf(n) === 1).map((n) => lines[n]))) continue;
    // A solid line's first size keeps its name, with what's drawn once (whole pieces, often), as it was before the two were told apart.
    const names = [solid ? style : `${style}@1`, `${style}@2`];
    // The first of them in the drawing is 1, so they're called the same each time.
    const first = Math.max(0, sizeOf(of.find((n) => sizeOf(n) >= 0)!));
    for (const n of of) {
      const size = sizeOf(n);
      if (size >= 0 && names[size === first ? 0 : 1] !== style) name(n, names[size === first ? 0 : 1]);
    }
    found.split.set(style, names);
    // The next ones are beside the two sizes now, not the one style.
    besideNow = besideEachOther(places, styleOf);
  }

  // One size in two styles.
  const besideOf = besideEachOther(places, styleOf);
  const now = linesIn();
  const seenFrom = new Map<string, Set<string>>();
  const seen = (a: string, b: string) =>
    [[a, b], [b, a]].some(([from, to]) => {
      if (!seenFrom.has(from)) {
        const own = placesIn(now.get(from)!);
        const times = new Map<string, number>();
        for (const p of own) for (const s of new Set([...p.across(0), ...p.across(1)].map(styleOf))) count(times, s);
        seenFrom.set(from, new Set([...times].filter(([, n]) => n > own.length * NEVER).map(([s]) => s)));
      }
      return seenFrom.get(from)!.has(to);
    });
  const lengthOf = (style: string) => placesIn(now.get(style)!).length;
  const isIn = (style: string, dashed: boolean) => lines[now.get(style)![0]].dashed === dashed;
  const paintOf = (style: string) => lines[now.get(style)![0]].paint;
  const dashed = [...now.keys()].filter((s) => isIn(s, true) && besideOf(s).length >= 2);
  const alike = (a: string, b: string) => paintOf(a) === paintOf(b);
  for (const pair of sameSizes(dashed, (a, b) => !alike(a, b) || seen(a, b), besideOf)) {
    const [main, other] = pair.sort((a, b) => lengthOf(b) - lengthOf(a));
    for (const n of now.get(other)!) name(n, main);
    found.joined.set(other, main);
  }
  for (const [style, names] of found.split) found.split.set(style, names.map((n) => found.joined.get(n) ?? n));

  // A solid size can be in two blacks, and frames and marks in either: only its own lines go together, by what's beside each.
  const solid = [...now.keys()].filter((s) => isIn(s, false)).sort((a, b) => lengthOf(b) - lengthOf(a));
  const sides = (p: Beside) => p.sides.map((n) => (n < 0 ? "" : styleOf(n))).sort().join("\n");
  for (const main of solid) {
    const beside = besideOf(main);
    if (beside.length === 0) continue;
    // Those that have all of the sizes beside it: one with nothing beside it is like any frame.
    const usual = new Set(placesIn(now.get(main)!).map(sides).filter((s) => s.split("\n").filter((x) => beside.includes(x)).length === Math.min(2, beside.length) && s.split("\n").every((x) => x === "" || beside.includes(x))));
    for (const other of solid) {
      if (other === main || !alike(main, other) || lengthOf(other) > lengthOf(main)) continue;
      for (const n of now.get(other)!) {
        const own = placesOf.get(n) ?? [];
        const past = own.filter((p) => [...p.across(0), ...p.across(1)].some((o) => styleOf(o) === main)).length;
        const like = own.filter((p) => usual.has(sides(p))).length;
        if (like >= PLACES && past * 2 < like) name(n, main);
      }
    }
  }
  return found;
}

/** Two lines are one inside the other when neither end of the inner one's box is further out than this. */
const INSIDE = 2;

/**
 * Splits a style that's two sizes by a line of each, picked by hand on one piece: the ids of the lines that are of the
 * second's size, or null when the two aren't across from each other. Other lines go with the one that has the same sizes
 * beside it or, without those, by whether they're the inner or the outer of two. One there's no telling stays with the first.
 */
export function splitByHand(lines: readonly PlacedLine[], first: string, second: string): Set<string> | null {
  const style = lines.find((l) => l.id === first)?.style;
  if (!style || first === second || lines.find((l) => l.id === second)?.style !== style) return null;
  const styleOf = (n: number) => lines[n].style;
  const idOf = (n: number) => lines[n].id;
  const places = linesBeside(lines);
  const own = groupBy(places.filter((p) => styleOf(p.line) === style), (p) => idOf(p.line));
  const boxes = new Map([...groupBy(lines.filter((l) => l.style === style), (l) => l.id)].map(([id, of]) => [id, bboxOf(of.flatMap((l) => l.points))]));
  const isInside = (a: string, b: string) => {
    const [i, o] = [boxes.get(a)!, boxes.get(b)!];
    const room = [i.minX - o.minX, i.minY - o.minY, o.maxX - i.maxX, o.maxY - i.maxY];
    return room.every((r) => r >= -INSIDE) && room.some((r) => r > INSIDE);
  };

  // The next line in the style out from each place, past other sizes. The other side of a narrow piece has the same sizes again, in turn.
  const across = new Map<string, string[]>();
  for (const [id, from] of own) {
    for (const place of from) {
      for (const side of [0, 1] as const) {
        const seen = place.across(side);
        const at = seen.findIndex((n) => styleOf(n) === style && idOf(n) !== id);
        const between = seen.slice(0, Math.max(0, at)).map(styleOf);
        if (at < 0 || new Set(between).size < between.length) continue;
        const other = idOf(seen[at]);
        if (between.length === 0 && !isInside(id, other) && !isInside(other, id)) continue;
        across.set(id, [...(across.get(id) ?? []), other]);
      }
    }
  }
  const timesAcross = (a: string, b: string) => (across.get(a) ?? []).filter((id) => id === b).length;
  if (timesAcross(first, second) + timesAcross(second, first) < PLACES) return null;

  // The sizes beside only one of the two.
  const isSize = new Set(besideEachOther(places, styleOf)(style));
  const sidesOf = (id: string) => (own.get(id) ?? []).map((p) => new Set(p.sides.filter((n) => n >= 0).map(styleOf)));
  const besideIt = (id: string) => [...isSize].filter((s) => sidesOf(id).filter((sides) => sides.has(s)).length >= Math.max(1, sidesOf(id).length * BESIDE));
  const [ofFirst, ofSecond] = [besideIt(first), besideIt(second)];
  const only = [ofFirst.filter((s) => !ofSecond.includes(s)), ofSecond.filter((s) => !ofFirst.includes(s))];
  /** Which of the two the votes are for, or -1. */
  const sayOf = (a: number, b: number) => (Math.max(a, b) < PLACES || Math.min(a, b) * 2 > Math.max(a, b) ? -1 : a > b ? 0 : 1);
  const inner = isInside(first, second) ? 0 : isInside(second, first) ? 1 : -1;
  const sizeOf = (id: string) => {
    if (id === first || id === second) return id === first ? 0 : 1;
    const [a, b] = only.map((styles) => sidesOf(id).filter((sides) => styles.some((s) => sides.has(s))).length);
    const beside = sayOf(a, b);
    if (beside >= 0 || inner < 0) return beside;
    const others = across.get(id) ?? [];
    const place = sayOf(others.filter((o) => isInside(id, o)).length, others.filter((o) => isInside(o, id)).length);
    return place < 0 ? -1 : place === 0 ? inner : 1 - inner;
  };
  return new Set([...own.keys()].filter((id) => sizeOf(id) === 1));
}
