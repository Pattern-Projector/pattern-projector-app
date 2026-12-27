/**
 * Why no sizes were found in a pattern, and details of it to send when asking for help. The details are
 * counts and what the lines look like: nothing of the pattern's shapes, words, names or file.
 */
import { someFilledLines } from "./filled-dashes";
import { gradablePieces, linesInStyles, sizeLayers, sizeOrderRequest, sizeSearchState, sizesStamp } from "./grade-size";
import { collectLeafItems } from "./piece-detect";
import { searchForOutlines, type OutlineSearch, type OutlinesFound } from "./size-order";
import { isSizeLine, lineLookOf, sizeStyles, type LineLook } from "./size-outlines";
import { settings } from "./state";

/**
 * What kept the sizes from being found: still looking, a search that was given up, a picture with no lines, dashes
 * drawn as filled shapes, lines picked that make no outlines, one line style for everything, or styles that
 * make too few outlines. `empty` is a pattern with nothing to say about.
 */
export type NoSizesReason = "looking" | "failed" | "picture" | "filled" | "picked" | "alike" | "outlines" | "empty";

interface NoSizes {
  reason: NoSizesReason;
  /** The line styles in the pattern. */
  styles: string[];
  /** What the lines drawn as filled shapes look like, of those looked at. */
  filled: string[];
}

/** What a line looks like, in words: its colour, width and dashes, in the file's units. */
function describeLook({ look, color }: { look: LineLook; color: string }): string {
  const dashes = look.dashes.map((n) => +n.toFixed(1)).join("/");
  return `${color} ${+look.width.toFixed(2)} wide, ${dashes ? `dashes ${dashes}` : "solid"}`;
}

/** Everything drawn in the pieces that sizes are looked for in. */
function drawnItems(): paper.Item[] {
  const leaves: paper.Item[] = [];
  for (const piece of gradablePieces()) collectLeafItems(piece, leaves, true);
  return leaves;
}

/** The last answer, and what it was for: working it out goes through every line. */
let last: { stamp: string; answer: NoSizes } | null = null;

/** Why the pattern has no sizes. Only for one where none were found. */
export function whyNoSizes(): NoSizes {
  const state = sizeSearchState();
  if (state === "looking") return { reason: "looking", styles: [], filled: [] };
  const stamp = `${state}:${sizesStamp()}`;
  if (last?.stamp === stamp) return last.answer;
  const items = drawnItems();
  const styleOf = sizeStyles();
  const styles = [...new Set(items.filter(isSizeLine).flatMap((item) => styleOf(item) ?? []))];
  const filled = [...new Set(someFilledLines(gradablePieces()).map((line) => describeLook(lineLookOf(line))))];
  const reason = (): NoSizesReason => {
    if (state === "failed") return "failed";
    // One style of them is as likely a page's edge.
    if (filled.length >= 2) return "filled";
    if ((settings.styleSizes ?? []).length >= 2) return "picked";
    if (styles.length === 0) return items.some((i) => i.className === "Raster") ? "picture" : "empty";
    return styles.length === 1 ? "alike" : "outlines";
  };
  last = { stamp, answer: { reason: reason(), styles, filled } };
  return last.answer;
}

/** Longest to wait for the outlines to be counted. */
const COUNT_TIMEOUT_MS = 10000;

/** How many outlines each of these line styles makes, counted away from the page, or null if that fails or takes too long. */
function countOutlines(keys: string[]): Promise<number[] | null> {
  const requests: OutlineSearch[] = keys.length > 0 ? sizeOrderRequest().pieces.map((piece) => ({ ...piece, keys })) : [];
  const count = (found: readonly OutlinesFound[]) => keys.map((_, i) => found.reduce((sum, { outlines }) => sum + outlines.filter((o) => o.size === i).length, 0));
  if (typeof Worker === "undefined" || requests.length === 0) return Promise.resolve(count(searchForOutlines(requests)));
  return new Promise((resolve) => {
    const worker = new Worker(new URL("../../../worker/outline-worker.ts", import.meta.url), { type: "module" });
    const finish = (counts: number[] | null) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(counts);
    };
    const timer = setTimeout(() => finish(null), COUNT_TIMEOUT_MS);
    worker.onmessage = (e: MessageEvent<OutlinesFound[]>) => finish(count(e.data));
    worker.onerror = (e) => {
      // Said in the details: not an error for the page to show.
      e.preventDefault();
      finish(null);
    };
    worker.postMessage(requests);
  });
}

/** Most line styles listed: a pattern in many colours can have hundreds. */
const MOST_LISTED = 40;

/** What was found while looking for sizes, as text to send. In English, for whoever gets it. */
export async function sizeDetails(): Promise<string> {
  const { reason, styles, filled } = whyNoSizes();
  const items = drawnItems();
  const picked = settings.styleSizes ?? [];
  const lines = linesInStyles(styles);
  const drawn = (style: string) => (lines.get(style) ?? []).reduce((sum, l) => sum + ((l as paper.Path).length || 0), 0);
  const listed = [...styles].sort((a, b) => drawn(b) - drawn(a)).slice(0, MOST_LISTED);
  // Taken before waiting: the pattern can be changed or closed in the meantime.
  const looks = listed.map((style) => {
    const alike = lines.get(style) ?? [];
    const longest = alike.reduce((a, b) => (((b as paper.Path).length || 0) > ((a as paper.Path).length || 0) ? b : a));
    return `${describeLook(lineLookOf(longest))}: ${alike.length} lines, ${Math.round(drawn(style))} long${picked.includes(style) ? ", picked" : ""}`;
  });
  const count = (names: string[]) => items.filter((i) => names.includes(i.className)).length;
  const layers = settings.patternLayers ?? [];
  const head = [
    `Pattern Projector ${__BUILD_DATE__.slice(0, 10)} (${__BUILD_ID__})`,
    `Sizes not found: ${reason}`,
    `Pieces: ${gradablePieces().length}`,
    `Layers: ${layers.length}, named like sizes: ${sizeLayers().length}`,
    `Lines: ${items.filter(isSizeLine).length}, other shapes: ${items.filter((i) => ["Path", "CompoundPath", "Shape"].includes(i.className) && !isSizeLine(i)).length}, text: ${count(["PointText"])}, pictures: ${count(["Raster"])}`,
    `Styles picked as sizes: ${picked.length}`,
    `Dashes drawn as shapes: ${filled.length === 0 ? "none seen" : filled.slice(0, MOST_LISTED).join("; ")}`,
  ];
  const outlines = await countOutlines(listed);
  return [
    ...head,
    `Line styles: ${styles.length}${styles.length > listed.length ? `, the ${listed.length} longest listed` : ""}`,
    ...looks.map((look, i) => `${i + 1}. ${look}, ${outlines ? `${outlines[i]} outlines` : "outlines not counted"}`),
  ].join("\n");
}
