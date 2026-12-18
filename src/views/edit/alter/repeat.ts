/**
 * Repeating a step on another piece, to match it there: a lengthen on the back like the front's, say.
 * Offered for lengthen or shorten and blend between sizes, which have to match where pieces are sewn.
 * It starts the same alteration with the same settings, its points put in the same places on the
 * other piece, to check, move and apply. The two are separate from then on.
 *
 * The same place is as far up from the piece's bottom edge and as far across its width, or the
 * mirror of that when the two pieces face opposite ways (a front and back drawn side seam to side seam).
 */
import * as Engine from "@/views/edit/engine";
import type { SavedAlteration, SlashSettings } from "./types";
import { alterState } from "./state";
import { alterationDef, settingsOf } from "./registry";
import { outlineOf, layerNamed } from "./dart-geometry";
import { findCentreFrontSide, resetAlteredLayer } from "./utils";
import { hasPoints, withPoints, type XY } from "./saved-points";
import { alterationSteps } from "./steps";

/** Where a point on one piece goes on another. */
interface Placing {
  to: (p: XY) => XY;
  mirrored: boolean;
}

/** What a piece's places are measured from: the edges of its outline, and the side its centre is on. */
interface PiecePlace {
  bounds: paper.Rectangle;
  centre: ReturnType<typeof findCentreFrontSide>;
}

export function placeOf(piece: paper.Layer): PiecePlace | null {
  const bounds = outlineOf(piece)?.bounds;
  return bounds && bounds.width >= 1 && bounds.height >= 1 ? { bounds, centre: findCentreFrontSide(piece) } : null;
}

function placingOn(from: PiecePlace, onto: PiecePlace): Placing {
  const [a, b] = [from.bounds, onto.bounds];
  const sides = [from.centre, onto.centre];
  const mirrored = sides.includes("left") && sides.includes("right");
  return {
    mirrored,
    to: (p) => {
      const across = (p.x - a.left) / a.width;
      const up = a.bottom - p.y;
      // Off the top of a shorter piece, as far up it for its height instead.
      const y = b.bottom - (up > b.height ? (up / a.height) * b.height : up);
      return { x: mirrored ? b.right - across * b.width : b.left + across * b.width, y };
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
  const settings = settingsOf(step);
  const onto = layerNamed(alterState.originalLayerName);
  if (settings == null || !onto) return;
  const def = alterationDef(step.type);
  const fresh = def.current();
  const { grainAngle } = alterState;
  const here = placeOf(onto);
  if (from && here) {
    const placing = placingOn(from, here);
    startWith(step, placedSettings(step, settings, placing, grainAngle));
    // Each mark settles onto this piece's lines and darts, as when it's dragged there.
    if (hasPoints(settings)) for (const { key, point } of def.handles?.() ?? []) def.moveHandle?.(key, point);
    if (def.isReady()) return;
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
