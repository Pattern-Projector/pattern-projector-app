/**
 * What's kept from one move to the next while an alteration's mark is dragged, so a phone keeps up
 * with the finger. The piece as it was can't change part way through a drag, so its cutting line is
 * found once; and a copy of it that the alteration hasn't changed yet (its template's still being
 * put on) is left as it is, not copied and drawn again for every move.
 */
interface Held {
  /** The cutting line found on the piece as it was. */
  outline: { of: paper.Layer; line: paper.Path | null } | null;
  /** The lines drawn dashed for each piece as it was. */
  ghosts: Map<paper.Layer, paper.PathItem[]>;
  /** The lines drawn on top of others just like them, on each piece as it was. */
  copies: Map<paper.Layer, ReadonlySet<paper.Path>>;
  /** The copy, while it's still just as the piece was. */
  untouched: { copy: paper.Layer; of: paper.Layer } | null;
  /** The kinds of helpers the whole pattern's been looked through for, so none are left over. */
  cleared: Set<string>;
}
let held: Held | null = null;

/** A mark's being dragged, from its first move. */
export function holdPiece() {
  held ??= { outline: null, ghosts: new Map(), copies: new Map(), untouched: null, cleared: new Set() };
}

/** Let go: everything's worked out afresh from here on. */
export function letGoOfPiece() {
  held = null;
}

/** Whether a mark's being dragged. What can't change while it is waits until it's let go. */
export const isPieceHeld = () => !!held;

/**
 * Whether the whole pattern has to be looked through for a kind of helper left on it: only on the
 * first move of a drag, as that's slow on a big pattern. After it, there are only the ones drawn since.
 */
export function looksForLeftovers(kind: string): boolean {
  if (held?.cleared.has(kind)) return false;
  held?.cleared.add(kind);
  return true;
}

/** The cutting line of the piece as it was (`find` looks for it), found once a drag. It isn't to be changed. */
export function heldOutline(of: paper.Layer, find: (layer: paper.Layer) => paper.Path | null): paper.Path | null {
  if (!held) return find(of);
  if (held.outline?.of !== of) held.outline = { of, line: find(of) };
  return held.outline.line;
}

/** The lines drawn dashed for a piece as it was (`find` looks for them), found once a drag. They aren't to be changed. */
export function heldGhosts(of: paper.Layer, find: () => paper.PathItem[]): paper.PathItem[] {
  const lines = held?.ghosts.get(of) ?? find();
  held?.ghosts.set(of, lines);
  return lines;
}

/** A piece's lines that are copies of others, as it was (`find` looks for them), found once a drag. */
export function heldCopies(of: paper.Layer, find: () => ReadonlySet<paper.Path>): ReadonlySet<paper.Path> {
  const copies = held?.copies.get(of) ?? find();
  held?.copies.set(of, copies);
  return copies;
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
