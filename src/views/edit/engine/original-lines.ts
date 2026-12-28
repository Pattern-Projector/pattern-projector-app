/**
 * A pattern's old outlines, kept after they're drawn again as one clean line each (clean-up.ts).
 * Each piece holds its own, locked, on a layer of the pattern's that starts hidden, so they move
 * with the piece and can be shown to compare. They're only to look at: nothing else in the
 * app counts them as lines of the piece, hidden or shown.
 */
import { isSetAsideLayer, ORIGINAL_LINES_LAYER } from "@/lib/pattern-layers";
import { t } from "@/lib/i18n";
import { settings } from "./state";

/** Whether an item is an old outline kept to compare, or part of one. */
export function isOriginalLine(item: paper.Item | null | undefined): boolean {
  for (let at = item; at; at = at.parent) if (at.data?.layer === ORIGINAL_LINES_LAYER) return true;
  return false;
}

/** Whether an item is on (or in something on) a layer that isn't the pattern's: its old outlines, or the new ones of an unfinished clean-up. */
export function isSetAside(item: paper.Item | null | undefined): boolean {
  for (let at = item; at; at = at.parent) if (isSetAsideLayer(at.data?.layer)) return true;
  return false;
}

/** The pattern's layer for them, added (hidden) if it has none yet. */
export function addOriginalLinesLayer() {
  const layers = settings.patternLayers ?? [];
  if (layers.some((l) => l.id === ORIGINAL_LINES_LAYER)) return;
  // Layers with one name are one layer when the file's opened again, so it needs its own.
  const base = t("Edit.originalLines");
  let name = base;
  for (let n = 2; layers.some((l) => l.name === name); n++) name = `${base} ${n}`;
  settings.patternLayers = [...layers, { id: ORIGINAL_LINES_LAYER, name, visible: false }];
}

/** How many lines are put in a piece in one go. */
const AT_A_TIME = 10000;

/** Keeps lines, already in the piece's own units, as its old outlines, under the rest of it. */
export function keepOriginalLines(piece: paper.Layer, lines: paper.Item[]) {
  for (const line of lines) {
    line.selected = false;
    line.locked = true;
    line.data = { ...line.data, layer: ORIGINAL_LINES_LAYER };
  }
  // Some at a time: a pattern drawn as shapes can have more than fit in one call.
  for (let end = lines.length; end > 0; end -= AT_A_TIME) piece.insertChildren(0, lines.slice(Math.max(0, end - AT_A_TIME), end));
}

/** Gives a piece made from another (an alteration's result) a copy of the old outlines the other has, as they were. */
export function bringOriginalLines(from: paper.Layer | null | undefined, to: paper.Layer) {
  if (!from || from === to || to.children.some(isOriginalLine)) return;
  for (const item of [...from.children].reverse()) {
    if (isOriginalLine(item)) to.insertChild(0, item.clone({ insert: false, deep: true }));
  }
}
