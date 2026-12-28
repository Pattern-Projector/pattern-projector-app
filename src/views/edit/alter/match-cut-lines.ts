/**
 * Matching the cut lines of one piece on another: after a front is cut on a leg line, the back is
 * offered with the line that ends at the same place on the side seam. It starts Choose cut lines
 * there with the lines that match picked, to check and apply. The two are separate from then on.
 */
import * as Engine from "@/views/edit/engine";
import { alterState } from "./state";
import { layerNamed } from "./dart-geometry";
import { matchesOn, pickMatching, type CutsMade } from "./cut-lines";
import { cancelAlteration, startAlteration } from "./lifecycle";
import { repeatPieces } from "./repeat";
import { alterationSteps, originalOf } from "./steps";

/** Another version of the same piece: every line would match. */
const isSamePiece = (a: paper.Layer, b: paper.Layer) =>
  Math.abs(a.bounds.width - b.bounds.width) < 1 && Math.abs(a.bounds.height - b.bounds.height) < 1;

/**
 * The piece that matches the most of the lines a piece was just cut on, and isn't cut on its own yet. Null if none does.
 * Of those that match as many, it's the nearest: another cup size's pieces match too, but are printed farther off.
 * They're looked at one at a time, so the app isn't held up. Null too if something else is started by then.
 */
export async function pieceToMatch(piece: paper.Layer, made: CutsMade): Promise<string | null> {
  const original = layerNamed(originalOf(piece));
  let best: { name: string; count: number } | null = null;
  const { center } = (original ?? piece).bounds;
  const away = (l: paper.Layer) => l.bounds.center.getDistance(center);
  for (const other of repeatPieces(piece).sort((a, b) => away(a) - away(b))) {
    if (alterationSteps(other).some((s) => s.type === "cut_lines") || (original && isSamePiece(original, other))) continue;
    await new Promise((done) => setTimeout(done));
    if (alterState.mode !== "none" || !piece.isInserted() || !other.isInserted()) return null;
    const count = matchesOn(other, made);
    if (count > (best?.count ?? 0)) best = { name: other.name, count };
  }
  return best?.name ?? null;
}

/** Starts Choose cut lines on a piece, with the lines that match another piece's picked, if given. False if it can't. */
export function startCutLines(name: string, made?: CutsMade): boolean {
  cancelAlteration();
  const piece = layerNamed(name);
  if (!piece) return false;
  piece.activate();
  Engine.settings.activeLayerName = name;
  startAlteration("cut_lines");
  if (alterState.mode !== "cut_lines") return false;
  if (made) pickMatching(made);
  return true;
}
