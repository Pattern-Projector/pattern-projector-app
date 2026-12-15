/**
 * A pattern's sizes, smallest to largest, and which lines are each size's: a pattern layer, or
 * (in a pattern without size layers) one line style.
 */

/** One size of a pattern: its name, and its lines, as a layer (by id) or a line style (by key). */
export interface PatternSize {
  name: string;
  layer?: string;
  style?: string;
}

/** A size's name on its own: "12", "00", "XS", "3XL", "1X", "14D"... */
const ONE_SIZE = String.raw`\d{1,2}|\d{1,2}[A-H]{1,2}|[2-6]?X{0,3}[SL]|M|[1-6]X`;
/** A layer named like a size: "12", "Size 6", "XS", or one size that fits two ("Size 0/2", "S/M"). */
const SIZE_NAME = new RegExp(`^(size\\s*)?(${ONE_SIZE})(\\s*/\\s*(${ONE_SIZE}))?$`, "i");

/** A layer's own name: a layer inside another is named "Parent / Child". */
const ownName = (name: string) => name.split(" / ").pop()!.trim();

/**
 * Where a size falls among sizes named the same way: by number ("00" before "0", "14C" before
 * "14D"), or by letter (XXS…XL, then 2XL…6XL, then the plus sizes 1X…6X). A size that fits two
 * goes by the first.
 */
function sizeOrder(name: string): { by: "number" | "letter"; at: number } {
  const size = name.replace(/^size\s*/i, "").split("/")[0].trim().toUpperCase();
  if (/^00+$/.test(size)) return { by: "number", at: 1 - size.length };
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

/**
 * The layers named like sizes, as sizes, smallest to largest. Sizes named in more than one way
 * (numbers and letters) have no one order, so they keep the layers' order.
 */
export function guessSizes(layers: readonly { id: string; name: string }[]): { id: string; name: string }[] {
  const sizes = layers.map((l) => ({ id: l.id, name: ownName(l.name) })).filter((s) => SIZE_NAME.test(s.name));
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
