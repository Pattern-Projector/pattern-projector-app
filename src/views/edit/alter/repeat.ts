/**
 * Repeating a step on another piece, to match it there: a lengthen on the back like the front's, say.
 * Offered for lengthen or shorten and blend between sizes, which have to match where pieces are sewn.
 * It starts the same alteration with the same settings, its points put in the same places on the
 * other piece, to check, move and apply. The two are separate from then on.
 *
 * The same place is as far up from the piece's bottom edge and as far across its width, or the
 * mirror of that when the two pieces face opposite ways (a front and back drawn side seam to side seam).
 * For a lengthen or shorten, up is along the piece's grainline, so a piece drawn on its side works
 * the same as one standing up. A lengthen on a printed lengthen or shorten line goes on the other
 * piece's matching printed line, and its cut always reaches across the piece.
 */
import paper from "paper";
import * as Engine from "@/views/edit/engine";
import type { SavedAlteration, SlashSettings } from "./types";
import { alterState } from "./state";
import { alterationDef, settingsOf } from "./registry";
import { layerNamed } from "./dart-geometry";
import { ORIGIN, PAIR_GAP, placeOf, reachAcross, turned, type Frame, type PiecePlace, type Shape } from "./printed-lines";
import { resetAlteredLayer } from "./utils";
import { hasPoints, withPoints, type XY } from "./saved-points";
import { alterationSteps } from "./steps";

/** Where a point on one piece goes on another. */
interface Placing {
  to: (p: XY) => XY;
  mirrored: boolean;
}

/** How near a cut is to a printed line, in pattern units, to count as on it: a little to one side, as cuts often are. */
const ON_LINE = 96;

function placingOn(from: Frame, onto: Frame): Placing {
  const [a, b] = [from.bounds, onto.bounds];
  const mirrored = !!from.centre && !!onto.centre && from.centre !== onto.centre;
  return {
    mirrored,
    to: (point) => {
      const p = turned(point, from.turn);
      const across = (p.x - a.left) / a.width;
      const up = a.bottom - p.y;
      // Off the top of a shorter piece, as far up it for its height instead.
      const y = b.bottom - (up > b.height ? (up / a.height) * b.height : up);
      const placed = turned({ x: mirrored ? b.right - across * b.width : b.left + across * b.width, y }, -onto.turn);
      return { x: placed.x, y: placed.y };
    },
  };
}

/** A step's settings, with its points where they go on the other piece. */
function placedSettings(step: SavedAlteration, settings: unknown, placing: Placing, grainAngle: number | null): unknown {
  const placed = withPoints(settings, placing.to);
  if (step.type !== "slash_spread") return placed;
  const slash = placed as SlashSettings;
  // It moves along this piece's own grainline, if it did along the other's.
  const along = slash.grainAngle == null ? null : grainAngle;
  // Which side of a straight cut moves is told from the way it's drawn, which turns over with the mirror.
  const swapSide = placing.mirrored && !slash.slashCorners?.length ? !slash.swapSide : !!slash.swapSide;
  return { ...slash, grainAngle: along, swapSide };
}

/** A single straight cut: the only kind that's put on a printed line or stretched across the piece. */
const isPlainCut = (s: SlashSettings) => !!s.slashStart && !!s.slashEnd && !s.slashCorners?.length && !s.relief && !s.several;

/** The cut's middle, as far down the grain frame as it is. */
const cutDepth = (s: SlashSettings, turn: number) => (turned(s.slashStart!, turn).y + turned(s.slashEnd!, turn).y) / 2;

/** Where a cut on a printed band of `from` goes down the grain frame of `onto`, or null if it isn't on one or there's none to match. */
function onPrintedLine(saved: SlashSettings, placed: SlashSettings, from: PiecePlace, onto: PiecePlace): number | null {
  const start = turned(saved.slashStart!, from.grain.turn);
  const end = turned(saved.slashEnd!, from.grain.turn);
  if (Math.abs(end.y - start.y) > 0.14 * Math.abs(end.x - start.x)) return null;
  const depth = (start.y + end.y) / 2;
  const index = from.bands.findIndex((b) => depth >= b.top - ON_LINE && depth <= b.bottom + ON_LINE);
  if (index < 0) return null;
  // The same one counted from the bottom if both have as many, otherwise the nearest to where it went.
  const here = cutDepth(placed, onto.grain.turn);
  const nearest = [...onto.bands].sort((m, n) => Math.abs((m.top + m.bottom) / 2 - here) - Math.abs((n.top + n.bottom) / 2 - here))[0];
  const band = from.bands.length === onto.bands.length ? onto.bands[index] : nearest && Math.abs((nearest.top + nearest.bottom) / 2 - here) <= 2 * PAIR_GAP ? nearest : null;
  if (!band) return null;
  // As far between its lines, and as far past them, as it was.
  const was = from.bands[index];
  const span = was.bottom - was.top;
  const along = span > 1 ? Math.min(1, Math.max(0, (depth - was.top) / span)) : 0.5;
  return band.top + along * (band.bottom - band.top) + (depth - (was.top + along * span));
}

/** The cut moved `by` down the grain frame turned by `turn`. */
function moved(s: SlashSettings, by: number, turn: number): SlashSettings {
  const shift = (p: XY) => {
    const q = turned(p, turn).add(new paper.Point(0, by)).rotate(-turn, ORIGIN);
    return { x: q.x, y: q.y };
  };
  return { ...s, slashStart: shift(s.slashStart!), slashEnd: shift(s.slashEnd!) };
}

/** The cut along its own line from just before the piece to just past it, or null where its line misses the piece. */
function cutAcross(s: SlashSettings, shape: Shape): SlashSettings | null {
  const reach = reachAcross(shape, s.slashStart!, s.slashEnd!);
  return reach && { ...s, slashStart: { x: reach.start.x, y: reach.start.y }, slashEnd: { x: reach.end.x, y: reach.end.y } };
}

/**
 * A lengthen's straight cut, put on the other piece's matching printed line if it was on one, and
 * reaching across the piece. Moved back onto the piece if it went off it, and null if it still misses.
 */
function settledCut(saved: SlashSettings, placed: SlashSettings, from: PiecePlace, onto: PiecePlace): SlashSettings | null {
  const turn = onto.grain.turn;
  const printed = onPrintedLine(saved, placed, from, onto);
  const cut = printed == null ? placed : moved(placed, printed - cutDepth(placed, turn), turn);
  const across = cutAcross(cut, onto.shape);
  if (across) return across;
  const { top, bottom, height } = onto.grain.bounds;
  const depth = cutDepth(cut, turn);
  const inside = Math.min(bottom - height * 0.1, Math.max(top + height * 0.1, depth));
  return cutAcross(moved(cut, inside - depth, turn), onto.shape);
}

/** The settings that aren't places on the piece (the amount, say), on top of the ones it starts with here. */
function carriedSettings(saved: unknown, fresh: unknown): unknown {
  if (!fresh || typeof fresh !== "object") return null;
  return { ...fresh, ...Object.fromEntries(Object.entries(saved as object).filter(([, value]) => !hasPoints(value))) };
}

/** Starts the open alteration again, with `settings`. */
function startWith(step: SavedAlteration, settings: unknown) {
  const def = alterationDef(step.type);
  def.reset();
  resetAlteredLayer();
  def.start(settings);
}

/**
 * Sets the alteration just started (as a new one) to how `step` was made on another piece. `from` is
 * where that piece was before it. Where its places don't fit this piece, they start as they would for a new one.
 */
export function setAsOn(step: SavedAlteration, from: PiecePlace | null) {
  const made = settingsOf(step);
  const onto = layerNamed(alterState.originalLayerName);
  if (made == null || !onto) return;
  const def = alterationDef(step.type);
  const settings = def.forAnotherPiece?.(made) ?? made;
  const fresh = def.current();
  const { grainAngle } = alterState;
  const here = placeOf(onto);
  if (from && here) {
    // A lengthen goes by the grain; anything else (a blend, with its own angle) by the page.
    const lengthen = step.type === "slash_spread" && !!(settings as SlashSettings).lengthen;
    const placing = lengthen ? placingOn(from.grain, here.grain) : placingOn(from.screen, here.screen);
    const placed = placedSettings(step, settings, placing, grainAngle);
    // A cut that can't be made to cross the piece starts as a new one's would.
    const settled = lengthen && isPlainCut(placed as SlashSettings) ? settledCut(settings as SlashSettings, placed as SlashSettings, from, here) : placed;
    if (settled) {
      startWith(step, settled);
      // Each mark settles onto this piece's lines and darts, as when it's dragged there.
      if (hasPoints(settings)) for (const { key, point } of def.handles?.() ?? []) def.moveHandle?.(key, point);
        if (def.isReady()) return;
    }
  }
  const carried = carriedSettings(settings, fresh);
  if (carried) startWith(step, carried);
}

/** Whether a step can be repeated on another piece. */
export function canRepeat(step: SavedAlteration): boolean {
  const settings = settingsOf(step);
  return settings != null && !!alterationDef(step.type).repeats?.(settings);
}

/** The pieces a step of `piece` can be repeated on: not one altered along with another, as those are changed together. */
export function repeatPieces(piece: paper.Layer): paper.Layer[] {
  return Engine.getLayoutPieces().filter((l) => l !== piece && (!l.data?.alterationRecord || alterationSteps(l).length > 0));
}
