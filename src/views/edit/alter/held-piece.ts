/**
 * What's kept from one move to the next while an alteration's mark is dragged, so a phone keeps up
 * with the finger. The piece as it was can't change part way through a drag, so its cutting line is
 * found once; and a copy of it that the alteration hasn't changed yet (its template's still being
 * put on) is left as it is, not copied and drawn again for every move.
 */
interface Held {
  /** The cutting line found on the piece as it was. */
  outline: { of: paper.Layer; line: paper.Path | null } | null;
  /** The copy, while it's still just as the piece was. */
  untouched: { copy: paper.Layer; of: paper.Layer } | null;
}
let held: Held | null = null;

/** A mark's being dragged, from its first move. */
export function holdPiece() {
  held ??= { outline: null, untouched: null };
}

/** Let go: everything's worked out afresh from here on. */
export function letGoOfPiece() {
  held = null;
}

/** The cutting line of the piece as it was (`find` looks for it), found once a drag. It isn't to be changed. */
export function heldOutline(of: paper.Layer, find: (layer: paper.Layer) => paper.Path | null): paper.Path | null {
  if (!held) return find(of);
  if (held.outline?.of !== of) held.outline = { of, line: find(of) };
  return held.outline.line;
}

/** Says the copy freshCopy gave wasn't changed, so the next move of this drag can use it as it is. */
export function leftUntouched(copy: paper.Layer | null, of: paper.Layer | null) {
  if (held && copy && of) held.untouched = { copy, of };
}

/** Whether the copy is still as the piece was. Asked once: what's done with it next may change it. */
export function takeUntouched(copy: paper.Layer | null, of: paper.Layer | null): boolean {
  const same = !!held?.untouched && held.untouched.copy === copy && held.untouched.of === of;
  if (held) held.untouched = null;
  return same;
}
