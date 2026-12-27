/**
 * An unfinished clean-up (views/edit/engine/clean-up-draft.ts), as it's saved with the pattern. Its new
 * lines are in the pattern's SVG, on a hidden layer of their own (CLEAN_UP_DRAFT_LAYER). What they're
 * for, and what's been ticked, is in the pattern block. Lines of the pattern it's about are known by a
 * number each has in its data (CLEAN_UP_LINE), as their ids are new every time the pattern's opened.
 */
import { readPatternBlock, writePatternBlock } from "@/lib/pattern-block";
import { CLEAN_UP_DRAFT_LAYER, readHiddenInSvgText, setHiddenInSvgText } from "@/lib/pattern-layers";

/** A line's number, in its data, while there's an unfinished clean-up. */
export const CLEAN_UP_LINE = "cleanUpLine";

/** An outline found, and what's to be done about it. */
export interface DraftOutline {
  /** Its lines on the draft's layer have this in their data. */
  id: number;
  /** Its size, by its place in the draft's. */
  size: number;
  /** The lines it was found from, by their numbers. */
  lines: number[];
  /** Drawn again; or one clean line already; or left as it is, as something's made from it, or as it can't be drawn. */
  state: "drawn" | "already" | "attached" | "left";
  /** The number of the one line it is already. */
  already?: number;
  /** It needs a look as a whole: it's partly guessed from the other sizes, or it's cut short. */
  look?: "guessed" | "short";
  /** Someone's said its red parts look right, so they're not marked any more. */
  checked?: boolean;
}

export interface DraftPiece {
  /** Its row in the list: several can share one, where each of their sizes was found as a piece. */
  id: string;
  /** Its name in the list, when that isn't its layer's. */
  name?: string;
  outlines: DraftOutline[];
  /** Sizes with lines in the piece but no outline that closes. */
  unclosed: number[];
}

export interface CleanUpDraft {
  /** The pattern's sizes: each on a layer or, until it has one, in a line style. None for a pattern with one size. */
  sizes: { name: string; layer?: string; style?: string }[];
  pieces: DraftPiece[];
  /** Pieces unticked, by id, and sizes, by their place. */
  piecesOff: string[];
  sizesOff: number[];
  /** Lines left out of the outlines, by their numbers. */
  leftOut: number[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const numbers = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n) && n >= 0);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
const textOrNone = (v: unknown) => v === undefined || typeof v === "string";

/** An unfinished clean-up read from a pattern block, or null when there's none, or it isn't one. */
export function readCleanUpDraft(saved: unknown): CleanUpDraft | null {
  if (!isObject(saved)) return null;
  const { sizes, pieces, piecesOff, sizesOff, leftOut } = saved;
  if (!Array.isArray(sizes) || !sizes.every((s) => isObject(s) && typeof s.name === "string" && textOrNone(s.layer) && textOrNone(s.style))) return null;
  const isSize = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0 && n < Math.max(1, sizes.length);
  const isOutline = (o: unknown) =>
    isObject(o) && Number.isInteger(o.id) && isSize(o.size) && numbers(o.lines) && ["drawn", "already", "attached", "left"].includes(o.state as string) && (o.state === "already") === Number.isInteger(o.already) && (o.checked === undefined || typeof o.checked === "boolean") && [undefined, "guessed", "short"].includes(o.look as undefined);
  const isPiece = (p: unknown) => isObject(p) && typeof p.id === "string" && textOrNone(p.name) && Array.isArray(p.outlines) && p.outlines.every(isOutline) && numbers(p.unclosed) && p.unclosed.every(isSize);
  if (!Array.isArray(pieces) || !pieces.every(isPiece) || !strings(piecesOff) || !numbers(sizesOff) || !numbers(leftOut)) return null;
  return { sizes, pieces, piecesOff, sizesOff, leftOut } as CleanUpDraft;
}

/** A pattern's SVG without its unfinished clean-up, for a file to share: the pattern as it is until that's applied. */
export function withoutCleanUpDraft(svgText: string): string {
  if (!svgText.includes(CLEAN_UP_DRAFT_LAYER) && !svgText.includes(CLEAN_UP_LINE)) return svgText;
  const doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
  if (doc.documentElement.localName !== "svg") return svgText;
  doc.querySelectorAll(`[data-layer="${CLEAN_UP_DRAFT_LAYER}"]`).forEach((el) => el.remove());
  doc.querySelectorAll(`[data-paper-data*="${CLEAN_UP_LINE}"]`).forEach((el) => {
    try {
      const { [CLEAN_UP_LINE]: _, ...data } = JSON.parse(el.getAttribute("data-paper-data")!);
      if (Object.keys(data).length > 0) el.setAttribute("data-paper-data", JSON.stringify(data));
      else el.removeAttribute("data-paper-data");
    } catch {
      // Not data the app wrote.
    }
  });
  const text = new XMLSerializer().serializeToString(doc);
  const hidden = readHiddenInSvgText(text).layers.filter((id) => id !== CLEAN_UP_DRAFT_LAYER);
  const shown = setHiddenInSvgText(text, "layer", hidden.map((id) => ({ id, name: id, visible: false })));
  if (!readPatternBlock(shown)?.cleanUp) return shown;
  return writePatternBlock(shown, (block) => ({ ...block!, cleanUp: undefined }));
}
