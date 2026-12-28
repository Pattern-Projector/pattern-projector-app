/**
 * Which size a short solid line belongs to. Drawing apps fit dashes to a corner by putting one dash
 * round it, as a line of its own. A single dash is a solid line, so it looks like the size that's
 * drawn solid. It's part of the dashed line that carries on from both its ends, a gap away.
 */
import { endDirection, unit } from "./loops";
import type { Point2D } from "./types";

/** A line open at both ends, and what it's drawn in (colour and width). Lengths are in the points' units. */
interface OpenLine {
  id: string;
  paint: string;
  points: readonly Point2D[];
}

/** A dashed line: its style, and the gaps between its dashes. */
export interface DashedStretch extends OpenLine {
  style: string;
  gaps: readonly number[];
}

/** A solid line, and how long it is. Or a dashed one, with the styles its dashes could be, and the likeliest if there is one. */
interface Stretch extends OpenLine {
  length: number;
  couldBe?: readonly string[];
  likeliest?: string;
}

/** The gap beside a corner's dash is up to this many times the line's longest gap: dashes are stretched to fit... */
const MOST_GAP = 1.25;
/** ...give or take this. */
const SLACK = 0.5;
/** A line carries on from another when they point the same way to within this (the cosine of 18 degrees). */
const SAME_WAY = 0.95;
/** How far back from its end a line's direction is taken. */
const LOOK_BACK = 4;
/** The longest a corner's dash is, about 2 inches: a side of a solid piece can be in line with something at both ends too. */
export const LONGEST_STRETCH = 200;

/** An end of a dashed line. */
interface End {
  at: Point2D;
  /** Which way the line points as it ends. */
  out: Point2D;
  paint: string;
  id: string;
  style: string;
  /** How far off a line can carry on from it. */
  reach: number;
}

const endsOf = (points: readonly Point2D[]) => [true, false].map((start) => ({ at: start ? points[0] : points[points.length - 1], out: endDirection(points, start, LOOK_BACK) }));
const dot = (a: Point2D, b: Point2D) => a.x * b.x + a.y * b.y;

/** Finds the ends of dashed lines that carry on from an end: in line with it, and no more than their longest gap away. */
function endFinder(dashed: readonly DashedStretch[]): (end: { at: Point2D; out: Point2D }, paint: string) => End[] {
  let widest = 0;
  for (const line of dashed) widest = Math.max(widest, ...line.gaps);
  const cell = widest * MOST_GAP + SLACK;
  const cells = new Map<string, End[]>();
  const column = (v: number) => Math.floor(v / cell);
  for (const { id, points, paint, style, gaps } of dashed) {
    if (points.length < 2) continue;
    for (const end of endsOf(points)) {
      const key = `${column(end.at.x)},${column(end.at.y)}`;
      const there = cells.get(key);
      const found = { ...end, id, paint, style, reach: Math.max(0, ...gaps) * MOST_GAP + SLACK };
      if (there) there.push(found);
      else cells.set(key, [found]);
    }
  }
  return ({ at, out }, paint) => {
    const found: End[] = [];
    for (let x = column(at.x) - 1; x <= column(at.x) + 1; x++) {
      for (let y = column(at.y) - 1; y <= column(at.y) + 1; y++) {
        for (const end of cells.get(`${x},${y}`) ?? []) {
          const across = { x: end.at.x - at.x, y: end.at.y - at.y };
          const gap = Math.hypot(across.x, across.y);
          if (end.paint !== paint || gap > end.reach || dot(out, end.out) > -SAME_WAY) continue;
          if (gap > SLACK && dot(unit(across.x, across.y), out) < SAME_WAY) continue;
          found.push(end);
        }
      }
    }
    return found;
  };
}

/**
 * Gives the style of the dashed line each of `stretches` is part of, by its id. One that no
 * dashed line carries on from at both ends isn't given, nor one with more than one it could be: where
 * sizes run together, all of their lines end near each other. For a dashed one, one end is
 * enough, unless another style is likelier.
 */
export function stretchStyles(stretches: readonly Stretch[], dashed: readonly DashedStretch[]): Map<string, string> {
  const found = new Map<string, string>();
  const carryingOn = endFinder(dashed);
  for (const { id, paint, points, length, couldBe, likeliest } of stretches) {
    if (points.length < 2 || (!couldBe && length > LONGEST_STRETCH)) continue;
    const [first, last] = endsOf(points).map((end) => new Set(carryingOn(end, paint).map((e) => e.style)));
    const both = [...first].filter((style) => last.has(style));
    if (couldBe) {
      const either = couldBe.filter((style) => first.has(style) || last.has(style));
      if (either.length === 1 && (!likeliest || likeliest === either[0] || both.includes(either[0]))) found.set(id, either[0]);
    } else if (both.length === 1 && (first.size === 1 || last.size === 1)) found.set(id, both[0]);
  }
  return found;
}

/**
 * Gives the chain each line is in, by its id: lines of one style that carry on from each other are
 * drawn for one size. Where more than one carries on, none is taken to. `solid` ones are stretches
 * found to be part of a dashed line.
 */
export function chainsOf(dashed: readonly DashedStretch[], solid: readonly DashedStretch[]): Map<string, string> {
  const carryingOn = endFinder(dashed);
  const next = new Map<string, string>();
  const chainOf = (id: string): string => {
    let at = id;
    while (next.has(at)) at = next.get(at)!;
    return at;
  };
  for (const { id, paint, style, points } of [...dashed, ...solid]) {
    if (points.length < 2) continue;
    for (const end of endsOf(points)) {
      const others = new Set(carryingOn(end, paint).flatMap((e) => (e.style === style && e.id !== id ? [e.id] : [])));
      if (others.size !== 1) continue;
      const [a, b] = [chainOf(id), chainOf([...others][0])];
      if (a !== b) next.set(a, b);
    }
  }
  return new Map([...dashed, ...solid].map(({ id }) => [id, chainOf(id)]));
}
