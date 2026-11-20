/**
 * Reading cutting notes ("Cut 2", "Cut 1 on fold", "Cut 2 fabric, cut 2 interfacing") from the
 * texts inside a piece. The words come from cut-words.ts, in every language it has. Many
 * patterns have no such text, or print it somewhere else, so what's read here is only a guess.
 */
import type { FabricKind } from "@/lib/cutting";
import { CUT_WORDS, wordAlternatives, wordsPattern, type CutWords, type CutWordTable } from "./cut-words";

/** One row of a note: how many of a piece to cut from a kind of fabric. */
export interface CutNote {
  fabric: FabricKind;
  count: number;
  onFold: boolean;
}

/** What was read inside a piece. */
export interface CutInfo {
  /** Every row found, one for each fabric. */
  rows: CutNote[];
  /** The notes the rows were read from, as printed. */
  raw: string;
}

/** What was kept for a piece before notes had several rows: one count and one fabric. */
export interface LegacyCutInfo {
  count?: number;
  onFold?: boolean;
  material?: "self" | "lining" | "interfacing";
  raw: string;
}

/** A note as saved: the rows it has now, or the single row older patterns kept. */
export function cutInfoRows(info: CutInfo | LegacyCutInfo | null | undefined): CutNote[] {
  if (!info) return [];
  if ("rows" in info && Array.isArray(info.rows)) return info.rows;
  const old = info as LegacyCutInfo;
  const fabric: FabricKind = old.material === "lining" ? "lining" : old.material === "interfacing" ? "interfacing" : "main";
  return [{ fabric, count: old.count ?? 1, onFold: !!old.onFold }];
}

/** The note's words ready to match: one regular expression for each kind of word. */
interface Matchers {
  cut: string | null;
  onFold: RegExp | null;
  foldLabel: RegExp | null;
  and: RegExp | null;
  /** Fabric words, longest first, with the kind each is. */
  fabrics: { kind: FabricKind; re: RegExp }[];
  number: string;
  numbers: Record<string, number>;
  /** "pair" after a number. */
  pair: string | null;
  /** The words between a count and the cut word in a language that puts the count first, or null when it doesn't. */
  times: string | null;
}

const FABRIC_KINDS: FabricKind[] = ["interfacing", "lining", "contrast", "main"];
const matchersCache = new WeakMap<Partial<CutWords>, Matchers>();

function compile(source: string | null): RegExp | null {
  return source ? new RegExp(source, "iu") : null;
}

function matchersFor(words: Partial<CutWords>): Matchers {
  const cached = matchersCache.get(words);
  if (cached) return cached;
  const whole = words.wholeWords;
  const numbers = words.numbers ?? {};
  const numberWords = Object.keys(numbers).length ? wordAlternatives(Object.keys(numbers)) : null;
  const made: Matchers = {
    cut: wordsPattern(words.cut, whole),
    onFold: compile(wordsPattern(words.onFold, whole)),
    foldLabel: compile(wordsPattern(words.foldLabel, whole)),
    and: compile(wordsPattern(words.and, whole)),
    fabrics: FABRIC_KINDS.flatMap((kind) => {
      const source = wordsPattern(words.fabrics?.[kind], whole);
      return source ? [{ kind, re: new RegExp(source, "iu") }] : [];
    }),
    // Digits not followed by more of a number, or a number word that stands on its own.
    number: `(\\d+(?![\\d.,/])${numberWords ? `|${numberWords}${whole === false ? "" : "(?![\\p{L}\\p{N}])"}` : ""})`,
    numbers,
    pair: wordsPattern(words.pair, whole),
    times: words.times ? wordAlternatives(words.times) : null,
  };
  matchersCache.set(words, made);
  return made;
}

/** The longest fabric word in a piece of a note, as its kind. */
function fabricIn(text: string, m: Matchers): FabricKind | null {
  let best: { kind: FabricKind; length: number } | null = null;
  for (const { kind, re } of m.fabrics) {
    const found = re.exec(text);
    if (found && (!best || found[0].length > best.length)) best = { kind, length: found[0].length };
  }
  return best?.kind ?? null;
}

function countOf(token: string, m: Matchers): number {
  const n = parseInt(token, 10);
  return Number.isFinite(n) ? n : (m.numbers[token.toLowerCase()] ?? NaN);
}

/** How many a piece of a note asks for, and whether it's only a guess from a bare "2x". */
interface Counted {
  count: number;
  /** "2x", "x2": says nothing else, so it could be a size label (2X) as well. */
  bare: boolean;
}

/**
 * "cut 2" (also "cut x2", "cut 2x", "cut 1 pair"), a number beside a fabric word ("2 lining"), or
 * a bare "2x", "x2", "×2" that is all the text says.
 */
function countIn(text: string, m: Matchers): Counted | null {
  const pairs = m.pair ? `(?:\\s*(${m.pair}))?` : "()";
  const strong: RegExp[] = [];
  if (m.cut) strong.push(new RegExp(`${m.cut}\\s*:?\\s*[x×]?\\s*${m.number}(?:\\s*[x×](?![\\s\\d]*\\d))?${pairs}`, "iu"));
  // "2x zuschneiden", "2 keer knippen": the count first, in the languages that say it that way.
  if (m.cut && m.times) strong.push(new RegExp(`(?<![\\d.,/])${m.number}\\s*(?:[x×]|${m.times})?\\s*:?\\s*${m.cut}`, "iu"));
  for (const fabric of m.fabrics) {
    strong.push(new RegExp(`(?<![\\d.,/])${m.number}${pairs}\\s+(?=${fabric.re.source})`, "iu"));
  }
  for (const re of strong) {
    const found = re.exec(text);
    const n = found ? countOf(found[1], m) : NaN;
    if (Number.isFinite(n) && n > 0) return { count: found![2] ? n * 2 : n, bare: false };
  }
  // 2x or 2 ×, x2, but not a size (10 x 20, 2" x 2", 3cm x 3cm), and only when that's all the text says
  const bare = /^\s*(?:(\d+)\s*[x×]|[x×]\s*(\d+))\s*[.:,;]?\s*$/iu.exec(fabricFree(text, m));
  const n = bare ? parseInt(bare[1] ?? bare[2], 10) : NaN;
  return n > 0 ? { count: n, bare: true } : null;
}

/** The text without its fabric words ("2x lining" is as bare as "2x"). */
function fabricFree(text: string, m: Matchers): string {
  return m.fabrics.reduce((rest, { re }) => rest.replace(new RegExp(re.source, "giu"), " "), text);
}

interface ParsedNote {
  rows: CutNote[];
  /** Which rows are only bare counts (2x), by position. */
  bare: boolean[];
  /** Says it goes on the fold in a part with no count: "Place on fold", or "Cut 2 / on fold". */
  foldAlone: boolean;
}

function parseNote(raw: string, m: Matchers): ParsedNote {
  const parts = raw.split(/[,;·•|/\n]/u).flatMap((p) => (m.and ? p.split(new RegExp(m.and.source, "giu")) : [p]));
  const rows: CutNote[] = [];
  const bare: boolean[] = [];
  let foldAlone = false;
  for (const part of parts) {
    const text = part.trim();
    if (!text) continue;
    const onFold = !!m.onFold?.test(text);
    const counted = countIn(text, m);
    if (counted === null) {
      foldAlone ||= onFold;
      continue;
    }
    rows.push({ fabric: fabricIn(text, m) ?? "main", count: counted.count, onFold });
    bare.push(counted.bare);
  }
  return { rows, bare, foldAlone };
}

/** How much of a note a language's words read: rows, a fabric other than the main one, the fold. */
function readScore(note: ParsedNote): number {
  return note.rows.length * 4 + (note.rows.some((r) => r.fabric !== "main") ? 2 : 0) + (note.foldAlone || note.rows.some((r) => r.onFold) ? 1 : 0);
}

/**
 * A note read in whichever language reads the most of it (every one is tried; the first of those
 * that read the same wins, so English comes first). Languages share words ("cortar", "klipp"), and
 * the one that knows more of the note ("na dobra") is the one it's written in.
 */
function readNote(raw: string, tables: CutWordTable): ParsedNote | null {
  let best: { note: ParsedNote; score: number } | null = null;
  for (const words of Object.values(tables)) {
    const note = parseNote(raw, matchersFor(words));
    if (note.rows.length === 0 && !note.foldAlone) continue;
    const score = readScore(note);
    if (!best || score > best.score) best = { note, score };
  }
  return best?.note ?? null;
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Whether a text is a cutting note ("Cut 2", "Place on fold"), not a piece's name. */
export function isCutNote(text: string, tables: CutWordTable = CUT_WORDS): boolean {
  const raw = squash(text);
  return raw.length > 0 && readNote(raw, tables) !== null;
}

/** Whether a text marks the fold beside a straight side ("Place on fold"), not a note on how many to cut. */
export function isFoldLabel(text: string, tables: CutWordTable = CUT_WORDS): boolean {
  const raw = squash(text);
  if (!raw) return false;
  const note = readNote(raw, tables);
  if (note && note.rows.length > 0) return false;
  return note !== null || Object.values(tables).some((words) => matchersFor(words).foldLabel?.test(raw));
}

/**
 * Reads the cutting notes in a piece's texts. Every row is kept: "Cut 2 fabric, cut 2
 * interfacing" is two, and so are two texts. A note that only says "on the fold" puts every row
 * on the fold, or makes one row of one if there are none. A fabric printed twice is read once.
 */
export function parseCutInfo(textsInPiece: readonly { text: string }[], tables: CutWordTable = CUT_WORDS): CutInfo | null {
  /** What each fabric was read as: the first count a note gave it, or bare counts (2x) that all agree. */
  const found = new Map<FabricKind, { strong: CutNote | null; bare: CutNote[]; onFold: boolean }>();
  const printed: string[] = [];
  let foldAlone = false;
  for (const item of textsInPiece) {
    const raw = squash(item.text);
    if (!raw) continue;
    const note = readNote(raw, tables);
    if (!note) continue;
    if (!printed.includes(raw)) printed.push(raw);
    foldAlone ||= note.foldAlone;
    note.rows.forEach((row, i) => {
      const entry = found.get(row.fabric) ?? { strong: null, bare: [], onFold: false };
      entry.onFold ||= row.onFold;
      if (!note.bare[i]) entry.strong ??= row;
      else entry.bare.push(row);
      found.set(row.fabric, entry);
    });
  }
  const rows: CutNote[] = [];
  for (const [fabric, entry] of found) {
    // Bare counts that differ are more likely size labels (1X, 2X, 3X) than a count.
    const bare = entry.bare.length > 0 && entry.bare.every((r) => r.count === entry.bare[0].count) ? entry.bare[0] : null;
    const chosen = entry.strong ?? bare;
    if (chosen) rows.push({ fabric, count: chosen.count, onFold: entry.onFold });
  }
  if (rows.length === 0 && !foldAlone) return null;
  if (rows.length === 0) rows.push({ fabric: "main", count: 1, onFold: true });
  else if (foldAlone) for (const row of rows) row.onFold = true;
  return { rows, raw: printed.join("; ") };
}
