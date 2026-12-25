/**
 * A pattern's sizes, smallest to largest, and which lines are each size's: a pattern layer, or
 * (in a pattern without size layers) one line style.
 */
import { ORIGINAL_LINES_LAYER } from "@/lib/pattern-layers";

/** One size of a pattern: its name, and its lines, as a layer (by id) or a line style (by key). */
export interface PatternSize {
  name: string;
  layer?: string;
  style?: string;
}

/** A size's name on its own: "12", "00", "XS", "3XL", "1X", "14D", "4T"... */
const ONE_SIZE = String.raw`\d{1,2}|\d{1,2}[A-H]{1,2}|\d{1,2}T|[2-9]?X{0,4}[SL]|M|[1-9]X`;
/** A layer named like a size: "12", "Size 6", "XS", or one size that fits two ("Size 0/2", "S/M"). */
const SIZE_NAME = new RegExp(`^(size\\s*)?(${ONE_SIZE})(\\s*/\\s*(${ONE_SIZE}))?$`, "i");

/** A layer's own name: a layer inside another is named "Parent / Child". */
const ownName = (name: string) => name.split(" / ").pop()!.trim();

/**
 * Where a size falls among sizes named the same way: by number ("00" before "0", "14C" before
 * "14D", a toddler's "5T" before "6"), or by letter (XXS…XL, then 2XL…6XL, then the plus sizes
 * 1X…6X). A size that fits two goes by the first.
 */
function sizeOrder(name: string): { by: "number" | "letter"; at: number } {
  const size = name.replace(/^size\s*/i, "").split("/")[0].trim().toUpperCase();
  if (/^00+$/.test(size)) return { by: "number", at: 1 - size.length };
  const toddler = size.match(/^(\d+)T$/);
  if (toddler) return { by: "number", at: Number(toddler[1]) - 0.5 };
  const numbered = size.match(/^(\d+)([A-H]*)$/);
  if (numbered) {
    const [, n, cup] = numbered;
    // A cup letter twice ("DD") comes just after it once.
    const cupAt = cup ? cup.charCodeAt(0) - 64 + (cup.length - 1) / 2 : 0;
    return { by: "number", at: Number(n) + cupAt / 100 };
  }
  const plus = size.match(/^(\d)X$/);
  if (plus) return { by: "letter", at: 100 + Number(plus[1]) };
  if (size === "M") return { by: "letter", at: 0 };
  const [, many, xs, end] = size.match(/^(\d?)(X*)([SL])$/)!;
  const away = 1 + (many ? Number(many) : xs.length);
  return { by: "letter", at: end === "S" ? -away : away };
}

/** Sizes named A, B, C… (each one letter): there have to be this many, one after another, to take them for sizes. */
const LETTER_RUN = 3;

/**
 * The layers named like sizes, as sizes, smallest to largest. Sizes named in more than one way
 * (numbers and letters) have no one order, so they keep the layers' order. Without two of those,
 * layers named A, B, C… one after another are the sizes, in that order.
 */
export function guessSizes(layers: readonly { id: string; name: string }[]): { id: string; name: string }[] {
  const named = layers.filter((l) => l.id !== ORIGINAL_LINES_LAYER).map((l) => ({ id: l.id, name: ownName(l.name) }));
  const sizes = named.filter((s) => SIZE_NAME.test(s.name));
  if (sizes.length < 2) {
    const letters = named.filter((s) => /^[A-Z]$/.test(s.name)).sort((a, b) => a.name.localeCompare(b.name));
    const inARun = letters.every((s, i) => i === 0 || s.name.charCodeAt(0) - letters[i - 1].name.charCodeAt(0) === 1);
    if (letters.length >= LETTER_RUN && inARun) return letters;
  }
  const orders = sizes.map((s) => sizeOrder(s.name));
  if (new Set(orders.map((o) => o.by)).size > 1) return sizes;
  return sizes
    .map((s, i) => ({ s, at: orders[i].at, i }))
    .sort((a, b) => a.at - b.at || a.i - b.i)
    .map(({ s }) => s);
}

/** The body measurements a pattern's sizes are picked for. */
export const MEASUREMENTS = ["bust", "waist", "hip"] as const;
export type Measurement = (typeof MEASUREMENTS)[number];

/** The size picked for each measurement ("bust 10, waist 14, hip 16"), each by its `sizeIdOf`. */
export type MeasurementSizes = Partial<Record<Measurement, string>>;

/** What tells a size from the others, which stays when it's renamed: its layer or line style. */
export function sizeIdOf(size: PatternSize): string {
  return size.layer ?? size.style ?? size.name;
}

/** The sizes picked for the measurements saved with a pattern, or undefined when it has none. */
export function readMeasurementSizes(saved: unknown): MeasurementSizes | undefined {
  if (!saved || typeof saved !== "object") return undefined;
  const picked: MeasurementSizes = {};
  for (const m of MEASUREMENTS) {
    const id = (saved as Record<string, unknown>)[m];
    if (typeof id === "string") picked[m] = id;
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

/**
 * The next size's name past one end of a pattern's sizes, going on the way they're named: `names`
 * are the sizes' full layer names, smallest first, and `dir` is 1 for the size above the largest
 * and -1 for the one below the smallest. Numbers go on by the step between the last two ("34",
 * "36" gives "38"; below "0" is "00"), letter sizes by one ("XL" gives "XXL", or "2XL" in a
 * pattern that names them so), plus sizes ("4X" gives "5X"), toddler sizes ("5T"), sizes named A,
 * B, C… by one letter, and a size that fits two ("Size 28/30" gives "Size 32/34") by each half.
 * It keeps "Size" and the layer it's in ("Sizes / 38"). Null when there's no telling.
 */
export function nextSizeName(names: readonly string[], dir: 1 | -1): string | null {
  if (names.length === 0) return null;
  const end = dir > 0 ? names[names.length - 1] : names[0];
  const own = ownName(end);
  const parent = end.slice(0, end.length - own.length);
  const prefix = own.match(/^size\s*/i)?.[0] ?? "";
  // The sizes inward from the end, nearest first, without "Size".
  const cores = (dir > 0 ? [...names].reverse() : [...names]).map((n) => ownName(n).slice((ownName(n).match(/^size\s*/i)?.[0] ?? "").length).trim());
  const next = nextCore(cores, names.map((n) => ownName(n)));
  return next === null ? null : `${parent}${prefix}${next}`;

  /** `half` for one half of a size that fits two: its numbers don't go below 0 (there's no "00/0"). */
  function nextCore(inward: readonly string[], all: readonly string[], half = false): string | null {
    const [last, before] = inward;
    // A size that fits two: each half goes on as the halves of the other sizes do.
    const halves = last.split(/\s*\/\s*/);
    if (halves.length === 2) {
      const split = inward.map((c) => c.split(/\s*\/\s*/));
      if (split.some((h) => h.length !== 2)) return null;
      const a = nextCore(split.map((h) => h[0]), all, true);
      const b = nextCore(split.map((h) => h[1]), all, true);
      return a && b ? `${a}${last.match(/\s*\/\s*/)![0]}${b}` : null;
    }
    const upper = last.toUpperCase();
    if (/^\d+$/.test(last)) {
      const value = (n: string) => (/^00$/.test(n) ? NaN : Number(n));
      const numbers = inward.filter((n) => /^\d+$/.test(n)).map(value).filter((v) => !Number.isNaN(v));
      const gaps = numbers.slice(1).map((v, i) => Math.abs(v - numbers[i])).filter((g) => g > 0);
      const step = before !== undefined && /^\d+$/.test(before) && !Number.isNaN(value(before)) && !Number.isNaN(value(last)) ? Math.abs(value(last) - value(before)) || 2 : gaps.length > 0 ? Math.min(...gaps) : 2;
      if (/^00$/.test(last)) return dir > 0 ? "0" : null;
      const n = value(last) + dir * step;
      if (n > 99) return null;
      if (n >= 0) return String(n);
      if (half) return null;
      return value(last) === 0 ? "00" : "0";
    }
    // Each only as far as a name that's read as a size again (see ONE_SIZE).
    const toddler = upper.match(/^(\d+)T$/);
    if (toddler) {
      const n = Number(toddler[1]) + dir;
      return n >= 1 && n <= 99 ? `${n}${last.slice(-1)}` : null;
    }
    const plus = upper.match(/^(\d+)X$/);
    if (plus) {
      const n = Number(plus[1]) + dir;
      return n >= 1 && n <= 9 ? `${n}${last.slice(-1)}` : null;
    }
    const letter = upper === "M" ? { at: 0 } : (() => {
      const m = upper.match(/^(\d?)(X*)([SL])$/);
      if (!m || (m[1] && m[2].length !== 1)) return null;
      const away = 1 + (m[1] ? Number(m[1]) : m[2].length);
      return { at: m[3] === "S" ? -away : away };
    })();
    if (letter) {
      const at = letter.at + dir;
      if (at === 0) return "M";
      const away = Math.abs(at);
      const side = at < 0 ? "S" : "L";
      if (away === 1) return side;
      if (away > 10) return null;
      // As the pattern writes them: "2XL" if any of its sizes are written that way, else "XXL", and "3XL" past that.
      const digits = all.some((n) => /^\d+X[SL]$/i.test(n.replace(/^size\s*/i, "")));
      return digits || away > 3 ? `${away - 1}X${side}` : `${"X".repeat(away - 1)}${side}`;
    }
    if (/^[A-Z]$/.test(last)) {
      const code = last.charCodeAt(0) + dir;
      return code >= 65 && code <= 90 ? String.fromCharCode(code) : null;
    }
    return null;
  }
}
