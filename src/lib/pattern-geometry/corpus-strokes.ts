/**
 * Reading the pattern corpus (corpus/, not in the repo) for the eval tests: the lines of an SVG
 * from the import view, or of a PDF stitched and processed as the import view does.
 */
import fs from "node:fs";
import { multiplyMatrix, parsePathSubpaths, parseSvgTransformAttr } from "./svg-path";
import { guessCutStyles } from "./pieces";
import { guessSizes } from "./sizes";
import { sizeOutlines, type SizedPiece } from "./size-outlines";
import { IDENTITY_MATRIX, type Matrix2D, type Stroke } from "./types";
import { detectStitching, type PageOutline, type StitchGuess } from "@/lib/auto-stitch";
import { getPageNumbers } from "@/lib/pagination";
import { pdfjsEngine } from "@/worker/pdf-engine/pdfjs-engine";
import { processSvgContent } from "@/worker/svg-processor";

/** A page of the pattern: its drawing, and where it sits in the shared space. */
interface PageSpot {
  root: Element;
  x: number;
  y: number;
}

/** A pattern's lines, whether each style is dashed, and the pattern layer each line is in (by its name), if any. */
interface CorpusStrokes {
  strokes: Stroke[];
  dashed: Map<string, boolean>;
  layerOf: Map<string, string>;
}

/**
 * Every element inside `root` that passes, in order. The tests' DOM (jsdom) never lets go of a document once
 * querySelectorAll has searched it, and the whole corpus doesn't fit in memory.
 */
function elementsIn(root: Element, passes: (el: Element) => boolean): Element[] {
  const found: Element[] = [];
  const walk = (parent: Element) => {
    for (let el = parent.firstElementChild; el; el = el.nextElementSibling) {
      if (passes(el)) found.push(el);
      walk(el);
    }
  };
  walk(root);
  return found;
}

/** Waited for before each file: vitest reports an error when a test keeps it from running for a minute. */
export const betweenFiles = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The name of the pattern layer (a size, often) an element is in: its nearest layer group's label. */
function layerNameOf(el: Element): string | null {
  for (let n: Element | null = el.parentElement; n; n = n.parentElement) {
    if (n.getAttribute("inkscape:groupmode") === "layer") return n.getAttribute("inkscape:label");
  }
  return null;
}

/** The matrix that places an element, from its own transform and each group's up to `root`. */
function placementOf(el: Element, root: Element | null): Matrix2D {
  let t = IDENTITY_MATRIX;
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    const attr = n.getAttribute("transform");
    if (attr) t = multiplyMatrix(parseSvgTransformAttr(attr), t);
  }
  return t;
}

/** Every path on the pages as a stroke in the shared space, styled by its style group. */
export function readStrokes(pages: readonly PageSpot[]): CorpusStrokes {
  const strokes: Stroke[] = [];
  const dashed = new Map<string, boolean>();
  const layerOf = new Map<string, string>();
  pages.forEach(({ root, x, y }, pageIndex) => {
    const m: Matrix2D = [1, 0, 0, 1, x, y];
    elementsIn(root, (el) => el.localName === "path" && el.hasAttribute("data-element-id")).forEach((p) => {
      const d = p.getAttribute("d");
      const id = p.getAttribute("data-element-id");
      const styleKey = p.getAttribute("data-style-group-id");
      const paint = p.getAttribute("stroke");
      // A line painted with a pattern or gradient (a grid, a hatch) isn't a line of the pattern.
      if (!d || !id || !styleKey || paint === null || paint === "none" || paint.startsWith("url(")) return;
      const polylines = parsePathSubpaths(d, multiplyMatrix(m, placementOf(p, root))).filter((s) => s.points.length >= 2);
      if (polylines.length === 0) return;
      dashed.set(styleKey, p.hasAttribute("stroke-dasharray"));
      strokes.push({ id: `${pageIndex}:${id}`, styleKey, polylines });
      const layer = layerNameOf(p);
      if (layer) layerOf.set(`${pageIndex}:${id}`, layer);
    });
  });
  return { strokes, dashed, layerOf };
}

/** Pattern units (96 to the inch) to points (72), which the corpus readers work in. */
const UNITS_TO_POINTS: Matrix2D = [0.75, 0, 0, 0.75, 0, 0];

/**
 * Every line of an SVG the app saved (from the edit view, one drawing rather than pages), in
 * points, styled by its style group. Fills (text drawn as shapes, solid marks) are left out.
 */
export function savedSvgStrokes(svg: string): CorpusStrokes {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const strokes: Stroke[] = [];
  const dashed = new Map<string, boolean>();
  const layerOf = new Map<string, string>();
  elementsIn(doc.documentElement, (el) => el.localName === "path" && el.hasAttribute("data-paper-data")).forEach((p, i) => {
    const d = p.getAttribute("d");
    let data: { styleGroupId?: string } = {};
    try {
      data = JSON.parse(p.getAttribute("data-paper-data") ?? "{}");
    } catch {
      return;
    }
    const styleKey = data.styleGroupId;
    if (!d || !styleKey?.startsWith("path__")) return;
    const polylines = parsePathSubpaths(d, multiplyMatrix(UNITS_TO_POINTS, placementOf(p, null))).filter((s) => s.points.length >= 2);
    if (polylines.length === 0) return;
    // The style key's fourth part is its dashes: "none" for a solid line.
    dashed.set(styleKey, styleKey.split("__")[3] !== "none");
    strokes.push({ id: `${i}`, styleKey, polylines });
    const layer = layerNameOf(p);
    if (layer) layerOf.set(`${i}`, layer);
  });
  return { strokes, dashed, layerOf };
}

/** The pages of an SVG from the import view: each page's place is on it. */
export function svgPages(svg: string): PageSpot[] {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  return elementsIn(doc.documentElement, (el) => el.localName === "svg" && el.classList.contains("pattern-page")).map((root) => ({
    root,
    x: Number(root.getAttribute("data-x")) || 0,
    y: Number(root.getAttribute("data-y")) || 0,
  }));
}

/** A page of a PDF that's been stitched: its number, from 0, and its size. */
interface StitchedPage extends PageSpot {
  number: number;
  width: number;
  height: number;
}

/** A PDF's pages, stitched as auto stitch guesses and processed as the import view does, with the guess and how many pages it has. */
export async function stitchedPdf(path: string): Promise<{ guess: StitchGuess | null; pageCount: number; pages: StitchedPage[] }> {
  const doc = await pdfjsEngine.open(new Uint8Array(fs.readFileSync(path)), "pdf");
  const outlines: PageOutline[] = [];
  for (let i = 0; i < doc.pageCount; i++) outlines.push(await doc.outline(i));
  const guess = detectStitching(outlines);
  const lineCount = Math.max(1, guess?.lineCount ?? 1);
  const numbers = guess ? getPageNumbers(guess.pageRange, outlines.length, lineCount) : outlines.map((_, i) => i);
  // The grid's squares are as big as the biggest page in it, as in the import view.
  const placed = numbers.filter((n) => n >= 0).map((n) => outlines[n]);
  const width = Math.max(0, ...placed.map((p) => p.width));
  const height = Math.max(0, ...placed.map((p) => p.height));
  const byColumn = (guess?.lineDirection ?? "column") !== "row";
  const rows = byColumn ? Math.ceil(numbers.length / lineCount) : lineCount;
  const pages: StitchedPage[] = [];
  for (const [idx, number] of numbers.entries()) {
    // A blank page still takes its place in the grid.
    if (number < 0) continue;
    const svg = processSvgContent(await doc.renderSvg(number, { enabledLayers: null }), idx);
    const col = byColumn ? idx % lineCount : Math.floor(idx / lineCount);
    const row = byColumn ? Math.floor(idx / lineCount) : idx % lineCount;
    const visualRow = guess?.verticalAlignment === "bottom" ? rows - 1 - row : row;
    pages.push({
      root: new DOMParser().parseFromString(svg, "image/svg+xml").documentElement,
      x: col * (width - (guess?.horizontalMargin ?? 0)),
      y: visualRow * (height - (guess?.verticalMargin ?? 0)),
      number,
      width: outlines[number].width,
      height: outlines[number].height,
    });
  }
  doc.close();
  return { guess, pageCount: outlines.length, pages };
}

/** The pages of a PDF, stitched as auto stitch guesses. */
export const pdfPages = async (path: string): Promise<PageSpot[]> => (await stitchedPdf(path)).pages;

/**
 * A pattern's sizes: its size layers, smallest first, when it has two or more, with all of each
 * layer's lines as one style (sizes are often told apart by their dashes). Otherwise the guessed
 * cut styles. With them, the lines, restyled by size.
 */
export function corpusSizes({ strokes, dashed, layerOf }: CorpusStrokes): { strokes: Stroke[]; sizeKeys: string[]; by: string } {
  const names = [...new Set(layerOf.values())];
  const layers = guessSizes(names.map((name) => ({ id: name, name }))).map((size) => size.id);
  if (layers.length < 2) {
    const styles = [...dashed].map(([key, d]) => ({ key, dashed: d }));
    return { strokes, sizeKeys: guessCutStyles(strokes, styles).styleKeys, by: "style" };
  }
  const keyed = strokes.map((s) => {
    const layer = layerOf.get(s.id);
    return layer && layers.includes(layer) ? { ...s, styleKey: `size ${layer}` } : s;
  });
  return { strokes: keyed, sizeKeys: layers.map((l) => `size ${l}`), by: "layer" };
}

/** A pattern's pieces, with the lines and sizes they were found by. One with no sizes can still have them by its dashes, as the edit view finds with one piece. */
export function sizedPieces(read: CorpusStrokes): { strokes: Stroke[]; sizeKeys: string[]; by: string; pieces: SizedPiece[]; outlineStrokeIds: ReadonlySet<string> } {
  const { strokes, sizeKeys: named, by } = corpusSizes(read);
  const dashed = named.length < 2 ? guessCutStyles(strokes, [...read.dashed].map(([key, d]) => ({ key, dashed: d })), undefined, true).styleKeys : [];
  const sizeKeys = dashed.length > 1 ? dashed : named;
  return { strokes, sizeKeys, by, ...sizeOutlines(strokes, sizeKeys) };
}
