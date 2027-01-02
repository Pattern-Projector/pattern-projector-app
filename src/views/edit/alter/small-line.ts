/**
 * Whether an alteration is going by the wrong line: one much smaller than the piece's outline in the sizes shown,
 * such as a star or a label's box, as when the outline itself doesn't quite close. Cleaning up often fixes that.
 */
import * as Engine from "@/views/edit/engine";
import { chosenLine, isHiddenSize } from "./utils";
import { layerNamed, linesOf, outlineOf } from "./dart-geometry";
import { canCleanUpFirst } from "./draw";
import { alterState } from "./state";
import type { AlterMode } from "./types";

/** A line that takes up less than this share of the space the piece's outline does is taken to be the wrong one. */
const LEAST_SHARE = 0.85;

/** These find each size's outline themselves. */
const FIND_THEIR_OWN: readonly AlterMode[] = ["cut_lines", "blend_sizes"];

/** What was found for each copy being altered: looking is slow, and the piece as it was doesn't change meanwhile. */
const found = new WeakMap<paper.Layer, boolean>();

/** Whether a piece's cutting line looks too small to be it. */
function hasSmallLine(piece: paper.Layer): boolean {
  const line = chosenLine(piece) ? null : outlineOf(piece);
  if (!line) return false;
  // Nothing on the piece is big enough for it to be: no need to look for its outlines, which is slow on a big one.
  const drawn = linesOf(piece).reduce<paper.Rectangle | null>((box, { bounds }) => (box ? box.unite(bounds) : bounds), null);
  if (!drawn || line.bounds.area >= LEAST_SHARE * drawn.area) return false;
  // A hidden piece's lines aren't looked at, and it's hidden while it's altered.
  const { visible } = piece;
  piece.visible = true;
  const outlines = Engine.pieceSizesOf(piece);
  piece.visible = visible;
  if (!outlines) return false;
  const { sizes, items } = outlines;
  const shown = sizes.filter(({ loop }) => !loop.strokeIds.some((id) => isHiddenSize(items.get(id)!)));
  const biggest = Math.max(0, ...shown.map(({ loop: { bbox } }) => (bbox.maxX - bbox.minX) * (bbox.maxY - bbox.minY)));
  return line.bounds.area < LEAST_SHARE * biggest;
}

/** Whether the alteration open may be going by the wrong line, and cleaning up could help. */
export function mayHaveWrongLine(): boolean {
  const [piece, copy] = [layerNamed(alterState.originalLayerName), layerNamed(alterState.alteredLayerName)];
  if (!piece || !copy || FIND_THEIR_OWN.includes(alterState.mode) || !canCleanUpFirst()) return false;
  if (!found.has(copy)) found.set(copy, hasSmallLine(piece));
  return found.get(copy)!;
}
