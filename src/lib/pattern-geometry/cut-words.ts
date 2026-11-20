/**
 * The words patterns print for how to cut a piece, one table per language: cut, on the fold, the
 * kinds of fabric, and number words. This is read from the pattern, not shown to the person, so
 * it isn't in `messages/`. The note is in the pattern's language, not the app's: a German pattern
 * opened with the app in English still says "2x zuschneiden". Every table is tried on a note.
 *
 * The tables are keyed by the same codes as `messages/` (`fr`, `nb-NO`, `pt-BR`, `zh-Hans`…), and
 * a test fails when a language there has no entry, so adding a translation can't forget these.
 * Machine-translated words go on the same review list as machine-translated strings, keyed like
 * `cutWords.fold`: sewing words translate badly ("fold" isn't always what's printed on a pattern).
 */
import type { FabricKind } from "@/lib/cutting";

export interface CutWords {
  /** "cut", "cut out": the word before how many. */
  cut: string[];
  /** "on fold", "on the fold": a piece cut on the fold. */
  onFold: string[];
  /** Printed beside a straight side to mark the fold ("fold", "place on fold"). */
  foldLabel: string[];
  /** Joins two notes in one ("cut 2 fabric and 2 interfacing"). */
  and: string[];
  /** The kinds of fabric, as printed. */
  fabrics: Record<FabricKind, string[]>;
  /** How many, in words. */
  numbers: Record<string, number>;
  /** After a number, makes it pairs ("cut 1 pair" is 2). */
  pair: string[];
  /**
   * Whether a word has to stand on its own (not inside another word). True unless the language
   * has no spaces between words (Chinese) or a script `\b` can't see (Tamil): those match the
   * word alone.
   */
  wholeWords: boolean;
}

export type CutWordTable = Record<string, Partial<CutWords>>;

export const CUT_WORDS: CutWordTable = {
  en: {
    cut: ["cut out", "cut"],
    onFold: ["place on fold", "on the fold", "on fold"],
    foldLabel: ["fold"],
    and: ["and"],
    fabrics: {
      main: ["main fabric", "self fabric", "fashion fabric", "outer fabric", "fabric", "self", "main", "shell"],
      contrast: ["contrast fabric", "contrast"],
      lining: ["lining"],
      interfacing: ["fusible interfacing", "interfacing", "fusible", "interface"],
    },
    numbers: { one: 1, two: 2, pair: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 },
    pair: ["pairs", "pair"],
    wholeWords: true,
  },
  // Not translations: only the fold words the fold guess used to have. They go on the review list
  // with the rest when these languages come back.
  fr: { foldLabel: ["pli"] },
  de: { foldLabel: ["bruch"], wholeWords: false },
  es: { foldLabel: ["doblez"] },
};

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The words as alternatives, longest first, for building a larger expression. */
export function wordAlternatives(words: readonly string[]): string {
  return `(?:${[...words].sort((a, b) => b.length - a.length).map((w) => escape(w).replace(/\s+/g, "\\s+")).join("|")})`;
}

/** A matcher for any of the words, as whole words unless the language has none. Null with no words. */
export function wordsPattern(words: readonly string[] | undefined, wholeWords: boolean | undefined): string | null {
  if (!words?.length) return null;
  const body = wordAlternatives(words);
  return wholeWords === false ? body : `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`;
}
