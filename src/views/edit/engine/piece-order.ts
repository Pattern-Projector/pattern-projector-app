/**
 * The order the pieces are listed in, which the person can change by dragging them. It's only the
 * list's: where pieces are on the pattern, and which is drawn over which, stay as they are. Until
 * it's changed, the piece drawn on top is listed first. It's saved with the pattern, and Project
 * lists the pieces the same way.
 */
import { getLayoutPieces } from "./layout-copies";
import { alterationOriginalName, withoutAltered } from "./layers";
import { settings } from "./state";

/** A saved order, or null if there isn't a usable one. */
export function readPieceOrder(saved: unknown): string[] | null {
  if (!Array.isArray(saved)) return null;
  const names = saved.filter((n): n is string => typeof n === "string");
  return names.length > 0 ? names : null;
}

/** A piece's place in the order: its own, or that of the piece it was made from by an alteration. -1 for a new piece. */
function placeOf(layer: paper.Layer, order: string[]): number {
  for (const name of [layer.name, alterationOriginalName(layer), withoutAltered(layer.name)]) {
    const at = name ? order.indexOf(name) : -1;
    if (at >= 0) return at;
  }
  return -1;
}

/** Pieces (as they're stacked, the bottom one first) in the order they're listed. New ones go at the top. */
export function inPieceOrder(layers: paper.Layer[]): paper.Layer[] {
  const topFirst = [...layers].reverse();
  const order = settings.pieceOrder;
  if (!order) return topFirst;
  const places = new Map(topFirst.map((l) => [l, placeOf(l, order)]));
  return topFirst.sort((a, b) => places.get(a)! - places.get(b)!);
}

/** The names to keep for pieces in this order. A piece's name from before it was altered is kept beside it, for when the alteration's undone. */
function namesOf(pieces: paper.Layer[]): string[] {
  return [...new Set(pieces.flatMap((l) => [l.name, alterationOriginalName(l)]).filter((n): n is string => !!n))];
}

/** The order as it's listed now, to save. None for a single piece. */
export function pieceOrderToSave(): string[] | undefined {
  const pieces = getLayoutPieces();
  return pieces.length > 1 ? namesOf(inPieceOrder(pieces)) : undefined;
}

/** Lists a piece just before another, or last. False if that's where it is already. */
export function listPieceBefore(piece: paper.Layer, next: paper.Layer | null): boolean {
  const listed = inPieceOrder(getLayoutPieces());
  const others = listed.filter((l) => l !== piece);
  const at = next ? others.indexOf(next) : others.length;
  if (at < 0 || listed.indexOf(piece) === at) return false;
  others.splice(at, 0, piece);
  settings.pieceOrder = namesOf(others);
  return true;
}
