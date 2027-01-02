/**
 * A pattern's sizes, smallest to largest, and which lines are each size's: a pattern layer, or
 * (in a pattern without size layers) one line style.
 */
import { isSetAsideLayer } from "@/lib/pattern-layers";

/** One size of a pattern: its name, and its lines, as a layer (by id) or a line style (by key). */
export interface PatternSize {
  name: string;
  layer?: string;
  style?: string;
}

/** A size's name on its own: "12", "00", "XS", "3XL", "1X", "14D", "4T"... */
const ONE_SIZE = String.raw`\d{1,2}|\d{1,2}[A-H]{1,2}|\d{1,2}T|[2-9]?X{0,4}[SL]|M|[1-9]X`;
/** The same, or one size that fits two ("0/2", "S/M"). */
const SIZE = String.raw`(?:${ONE_SIZE})(?:\s*/\s*(?:${ONE_SIZE}))?`;
const IS_SIZE = new RegExp(`^${SIZE}$`, "i");
/**
 * "Size" in the languages patterns are often in, not just the app's own. It's only needed where the
 * names can't tell: "Size A" from "Piece A", or "Size 1" from "Piece 1". Any other word is read by
 * what comes after it (see `sharedWordSizes`).
 */
const SIZE_WORDS = ["size", "taille", "größe", "groesse", "gr", "talla", "tamanho", "taglia", "maat", "storlek", "størrelse", "koko", "rozmiar", "サイズ"];
/** A name that starts with one of those: "Size 6", "Gr. 38", "Taille A". */
const WITH_SIZE_WORD = new RegExp(`^((?:${SIZE_WORDS.join("|")})[\\s.:_]*)(${SIZE}|[A-Z]|AA)$`, "iu");
/** A name that starts with any word: "EU32", "Fit XS". A letter size has to stand apart from it. */
const WITH_ANY_WORD = new RegExp(`^(\\p{L}[\\p{L}\\p{M}\\s.:_]*?(?:(?=\\d)|(?<=[\\s.:_])))(${SIZE})$`, "iu");

/** A layer's own name: a layer inside another is named "Parent / Child". */
const ownName = (name: string) => name.split(" / ").pop()!.trim();

/**
 * Marks and spaces round a name that don't change what it says: "XS-", "- M -", "L_". Only at its
 * ends, so "2-4" and "S-curve" stay as they are. Not a dot, a bracket or a number sign: "1." and "A)" number a list.
 */
const MARKS_AROUND = /^[\s\-–—_:;,*]+|[\s\-–—_:;,*]+$/g;

/** A size's name to show, from its layer's full name: without the layer it's in, or marks round it ("Sizes / XS-" is "XS"). */
export const sizeNameOf = (layerName: string) => ownName(layerName).replace(MARKS_AROUND, "");

/** A size's name in two: the word before it, as it's written ("Size ", "EU"; often none), and the size. */
function splitSize(name: string): { word: string; size: string } {
  const parts = IS_SIZE.test(name) ? null : (name.match(WITH_SIZE_WORD) ?? name.match(WITH_ANY_WORD));
  return parts ? { word: parts[1], size: parts[2] } : { word: "", size: name };
}

/** A size's name without a word for "size" before it, for a list of them: "Size 8" is "8". */
export const shortSizeName = (name: string) => name.match(WITH_SIZE_WORD)?.[2] ?? name;

/** A layer named like a size, on its own or after a word for "size": "12", "Size 6", "XS", "S/M". */
const isSizeName = (name: string) => IS_SIZE.test(shortSizeName(name));

/**
 * Where a size falls among sizes named the same way: by number ("00" before "0", "14C" before
 * "14D", a toddler's "5T" before "6"), or by letter (XXS…XL, then 2XL…6XL, then the plus sizes
 * 1X…6X). A size that fits two goes by the first.
 */
function sizeOrder(name: string): { by: "number" | "letter"; at: number } {
  const size = splitSize(name).size.split("/")[0].trim().toUpperCase();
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

interface NamedLayer {
  id: string;
  name: string;
}

/**
 * The layers named A, B, C… when they go one after another with none left out, in that order, or
 * none. S, M and L aren't a run, and nor are they with A and B. "AA" is the size below A, as "00"
 * is below 0, but not when there's a "BB" too, or after Z: then it's the next in a longer list.
 */
function letterRun(named: readonly NamedLayer[]): NamedLayer[] {
  const at = ({ name }: NamedLayer) => shortSizeName(name).charCodeAt(0);
  const letters = named.filter((s) => /^[A-Z]$/.test(shortSizeName(s.name))).sort((a, b) => at(a) - at(b));
  const inARun = letters.every((s, i) => i === 0 || at(s) - at(letters[i - 1]) === 1);
  if (letters.length < LETTER_RUN || !inARun) return [];
  const belowA = named.filter((s) => shortSizeName(s.name) === "AA");
  const isBelow = belowA.length === 1 && at(letters[0]) === 65 && at(letters[letters.length - 1]) !== 90 && !named.some((s) => s.name === "BB");
  return isBelow ? [...belowA, ...letters] : letters;
}

/** Whether these sizes are all named by number, or all by letter, so they have one order. */
const isOneWay = (sizes: readonly NamedLayer[]) => new Set(sizes.map((s) => sizeOrder(s.name).by)).size <= 1;

/**
 * The layers named like ordinary sizes, in the layers' order. Those with marks round their name
 * count when that leaves the sizes named in one way: beside two sizes without marks, or a run of
 * letters, only those named by letter, as "1-" there is as likely a piece's number. One that's also
 * there without marks is left out.
 */
function ordinarySizes(plain: readonly NamedLayer[], tidied: readonly NamedLayer[]): NamedLayer[] {
  const isPlain = new Set(plain.filter((s) => isSizeName(s.name)).map((s) => s.id));
  const sizes = tidied.filter((s) => isSizeName(s.name));
  const names = new Set(sizes.filter((s) => isPlain.has(s.id)).map((s) => s.name.toUpperCase()));
  const all = sizes.filter((s) => isPlain.has(s.id) || !names.has(s.name.toUpperCase()));
  const byLetter = all.filter((s) => isPlain.has(s.id) || sizeOrder(s.name).by === "letter");
  const ways = isPlain.size < 2 && letterRun(plain).length === 0 ? [all, byLetter] : [byLetter];
  return ways.find(isOneWay) ?? sizes.filter((s) => isPlain.has(s.id));
}

/** Fewest numbers after a word that say it's a word for sizes: two could be any two of a pattern's pieces or pages. */
const WORD_NUMBERS = 3;

/**
 * Sizes after a word that isn't known, in any language: the layers that share one, when what comes
 * after it is how sizes go and pieces, pages and layers don't. That's two sizes by letter ("Fit XS",
 * "Fit S"), but not a run of letters, or numbers that are all even or all odd ("EU32", "EU34",
 * "EU36"), as pieces are numbered one by one. None when more than one word is like that ("Front 8",
 * "Back 8"): those are pieces, each in every size.
 */
function sharedWordSizes(named: readonly NamedLayer[]): NamedLayer[] {
  const byWord = new Map<string, NamedLayer[]>();
  for (const s of named) {
    const word = s.name.match(WITH_ANY_WORD)?.[1].trim().toLowerCase();
    if (word) byWord.set(word, [...(byWord.get(word) ?? []), s]);
  }
  const isSizes = ([word, sizes]: [string, NamedLayer[]]) => {
    if (!isOneWay(sizes)) return false;
    if (sizeOrder(sizes[0].name).by === "letter") {
      // "Piece L" and "Piece M" with "Piece K" are the pieces' letters.
      const isOtherLetter = (s: NamedLayer) => !sizes.includes(s) && s.name.toLowerCase().startsWith(word) && /^[\s.:_]+[A-Z]$/i.test(s.name.slice(word.length));
      return sizes.length >= 2 && !named.some(isOtherLetter);
    }
    const numbers = sizes.filter((s) => splitSize(s.name).size !== "00").map((s) => sizeOrder(s.name).at);
    return new Set(numbers).size >= WORD_NUMBERS && numbers.every((n) => n % 2 === numbers[0] % 2);
  };
  const found = [...byWord].filter(isSizes);
  return found.length === 1 ? found[0][1] : [];
}

/**
 * The layers named like sizes, as sizes, smallest to largest, by their tidy names (`sizeNameOf`).
 * Sizes named in more than one way (numbers and letters) have no one order, so they keep the
 * layers' order. Without two of those, layers named A, B, C… one after another are the sizes, in
 * that order. S, M and L in such a run are its letters, unless another size named by letter (XS,
 * XL, 1X) says they're sizes, or there are two numbered sizes: then the run is as likely the pieces.
 * With none of these, sizes after a word the layers share ("EU32") are looked for.
 */
export function guessSizes(layers: readonly { id: string; name: string }[]): { id: string; name: string }[] {
  const plain = layers.filter((l) => !isSetAsideLayer(l.id)).map((l) => ({ id: l.id, name: ownName(l.name) }));
  const tidied = plain.map((s) => ({ id: s.id, name: sizeNameOf(s.name) }));
  const ordinary = ordinarySizes(plain, tidied);
  // Those after a word for "size" first, apart from the rest: "A" beside "Size A" is a piece. Then
  // without the marked ones when they break the run, as a "P-" after A to K does.
  const hasWord = (s: NamedLayer) => shortSizeName(s.name) !== s.name;
  const isBare = (s: NamedLayer) => !hasWord(s);
  const run = [tidied.filter(hasWord), tidied.filter(isBare), plain.filter(isBare)].map(letterRun).find((r) => r.length > 0) ?? [];
  const sizes = ordinary.length < 2 && run.length === 0 ? [sharedWordSizes(tidied), ordinary].find((s) => s.length > 0) ?? [] : ordinary;
  const inRun = new Set(run.map((s) => s.id));
  const others = sizes.filter((s) => !inRun.has(s.id));
  const besideOthers = others.length >= 2 || (sizes.length >= 2 && others.some((s) => sizeOrder(s.name).by === "letter"));
  if (run.length > 0 && !besideOthers) return run;
  if (!isOneWay(sizes)) return sizes;
  return sizes
    .map((s, i) => ({ s, at: sizeOrder(s.name).at, i }))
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
 * It keeps the word before it ("Size 38", "EU38") and the layer it's in ("Sizes / 38"), but not marks round the name ("XL-" gives
 * "XXL"). Null when there's no telling.
 */
export function nextSizeName(names: readonly string[], dir: 1 | -1): string | null {
  if (names.length === 0) return null;
  const end = dir > 0 ? names[names.length - 1] : names[0];
  const own = sizeNameOf(end);
  const parent = end.slice(0, end.length - end.split(" / ").pop()!.length);
  const prefix = splitSize(own).word;
  // The sizes inward from the end, nearest first, without the word before them.
  const cores = (dir > 0 ? [...names].reverse() : [...names]).map((n) => splitSize(sizeNameOf(n)).size);
  const next = nextCore(cores, cores);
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
      const digits = all.some((n) => /^\d+X[SL]$/i.test(n));
      return digits || away > 3 ? `${away - 1}X${side}` : `${"X".repeat(away - 1)}${side}`;
    }
    if (/^[A-Z]$/.test(last)) {
      const code = last.charCodeAt(0) + dir;
      return code >= 65 && code <= 90 ? String.fromCharCode(code) : null;
    }
    return null;
  }
}
