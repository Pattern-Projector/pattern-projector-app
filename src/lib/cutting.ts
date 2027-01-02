/**
 * Cutting info: what Lay out needs to know about each piece (how many to cut, from which fabric,
 * on the fold or not) and the fabrics of a pattern. This is plain data with no paper.js, so it
 * can be read, saved and migrated anywhere. See claude/cutting-info-plan.md.
 */
import { cutInfoRows, type CutInfo, type LegacyCutInfo } from "@/lib/pattern-geometry/cut-notes";
import type { FabricUnit } from "@/views/edit/engine/state";

export type FabricKind = "main" | "contrast" | "lining" | "interfacing";

/** The id of the fabric every pattern starts with. */
export const MAIN_FABRIC_ID = "main";

/** Most pieces one row can ask for. */
export const MAX_CUT_COUNT = 8;

/** How many to cut when nothing says: most pieces are a pair or on the fold, and a pair never leaves one short. */
const DEFAULT_CUT_COUNT = 2;

/** One fabric a piece is cut from. */
export interface CutRow {
  /** A fabric id from the pattern's fabrics. */
  fabric: string;
  /** How many pieces in all, 1 to 8. */
  count: number;
  /**
   * How many of them are turned over (cut as the piece's mirror image). Left out, it's half of
   * them, rounded down: 2 is a pair, 3 a pair and one more. On the fold it doesn't apply (an
   * opened-out piece is the same either way up).
   */
  mirrored?: number;
  onFold: boolean;
}

/** How a piece is cut. */
export interface PieceCutting {
  /** One row per fabric. No rows: left out. */
  rows: CutRow[];
  /** The note it was read from, as printed. */
  source?: string;
  /** The person has looked at it. False for a guess. */
  confirmed: boolean;
}

/** A fabric the pattern is cut from, and how it's laid out. */
export interface Fabric {
  id: string;
  kind: FabricKind;
  /** Only when renamed; otherwise the kind's own name is shown. */
  name?: string;
  /** In `unit` (inches or centimetres, as are the gap and the layout's numbers). 0 until set. */
  width: number;
  length: number;
  /** The length was worked out from the layout, not typed, so it's kept up with the layout. */
  autoLength?: boolean;
  unit: "in" | "cm";
  /** The units the width and length are typed in (in the same system as `unit`). */
  widthUnit?: FabricUnit;
  lengthUnit?: FabricUnit;
  /** A nap or a one-way print: pieces can't be turned round. */
  nap: boolean;
  /** Added from the Fabrics list, so it's kept while no piece is cut from it. */
  added?: boolean;
  /** Folded in half along the grain, so each placement cuts two layers. */
  folded: boolean;
  gap: number;
  /**
   * Where each copy of a piece went on this fabric, by piece name: the matrix from the piece to
   * its copy (paper.js Matrix values), one for each copy Lay out shows.
   */
  placements: Record<string, number[][]>;
  /** Set by Fit on fabric: from then on, Lay out shows the copies each piece needs. */
  laidOut?: boolean;
  /**
   * Set once `placements` hold every copy, the first too (the pieces stay where the pattern has
   * them). Patterns laid out before moved the pieces onto the fabric and kept only the extra copies.
   */
  copiesAll?: boolean;
  /** Patterns laid out before: where each piece itself lay on this fabric (the first point of its outline). */
  origins?: Record<string, [number, number]>;
}

/** A new fabric. Its id is its kind's name; a second fabric of a kind needs an id of its own. */
export function newFabric(kind: FabricKind = "main", id: string = kind === "main" ? MAIN_FABRIC_ID : kind): Fabric {
  return { id, kind, width: 0, length: 0, unit: "in", nap: false, folded: false, gap: 0, placements: {}, copiesAll: true };
}

export function clampCutCount(count: number): number {
  return Math.min(MAX_CUT_COUNT, Math.max(1, Math.round(Number.isFinite(count) ? count : 1)));
}

/** How many of a row's pieces are turned over: what it says, or half of them (pairs). None on the fold. */
export function turnedOver(row: CutRow): number {
  if (row.onFold) return 0;
  const count = clampCutCount(row.count);
  if (row.mirrored === undefined || !Number.isFinite(row.mirrored)) return Math.floor(count / 2);
  return Math.min(count, Math.max(0, Math.round(row.mirrored)));
}

/** How many of a row's pieces are cut the right way up (as the piece is drawn). */
export function rightWayUp(row: CutRow): number {
  return clampCutCount(row.count) - turnedOver(row);
}

/** Whether a row is cut the usual way: in pairs (an odd one is a pair and one more), or on the fold. */
export function isUsualTurn(row: CutRow): boolean {
  return turnedOver(row) === (row.onFold ? 0 : Math.floor(clampCutCount(row.count) / 2));
}

/**
 * A row with `up` pieces the right way up and `over` turned over (at least 1 and at most 8 in all).
 * The usual split isn't written down, so a row stays as it was saved before there was a choice.
 */
export function withTurns(row: CutRow, up: number, over: number): CutRow {
  const count = clampCutCount(up + over);
  const mirrored = Math.min(count, Math.max(0, Math.round(over)));
  const next: CutRow = { ...row, count };
  delete next.mirrored;
  if (mirrored !== Math.floor(count / 2)) next.mirrored = mirrored;
  return next;
}

/** How a piece was cut before cutting rows: one choice for the whole piece. */
export type LegacyCutChoice = "skip" | "one" | "pair" | "fold" | "pairFold";

/** Old choice to rows, all on one fabric: skip is no rows, one is 1, pair 2, fold 1 on the fold, pairFold 2 on the fold. */
export function rowsFromLegacyChoice(choice: LegacyCutChoice, fabric: string = MAIN_FABRIC_ID): CutRow[] {
  switch (choice) {
    case "skip":
      return [];
    case "one":
      return [{ fabric, count: 1, onFold: false }];
    case "pair":
      return [{ fabric, count: 2, onFold: false }];
    case "fold":
      return [{ fabric, count: 1, onFold: true }];
    case "pairFold":
      return [{ fabric, count: 2, onFold: true }];
  }
}

/** The fabric a kind of fabric means: the first the pattern has of that kind, or the id it will have once it's added. */
export function fabricIdForKind(kind: FabricKind, fabrics: readonly Fabric[] = []): string {
  return fabrics.find((f) => f.kind === kind)?.id ?? (kind === "main" ? MAIN_FABRIC_ID : kind);
}

/**
 * A guess at how a piece is cut: a row for each fabric its note names (the note's kinds, as the
 * pattern's fabrics), otherwise a pair on Main. A kind the pattern has no fabric for yet gets the
 * id it will have when it's added.
 */
export function guessCutting(info: CutInfo | LegacyCutInfo | null | undefined, fabrics: readonly Fabric[] = []): PieceCutting {
  const rows: CutRow[] = [];
  for (const note of cutInfoRows(info)) {
    const fabric = fabricIdForKind(note.fabric, fabrics);
    if (rows.some((row) => row.fabric === fabric)) continue;
    rows.push({ fabric, count: clampCutCount(note.count), onFold: note.onFold });
  }
  if (rows.length === 0) rows.push({ fabric: MAIN_FABRIC_ID, count: DEFAULT_CUT_COUNT, onFold: false });
  return { rows, ...(info?.raw ? { source: info.raw } : {}), confirmed: false };
}

/** The pattern's fabrics from what was saved: its list, or the one fabric older patterns kept. Always at least Main. */
export function fabricsFromSaved(saved: { fabrics?: unknown; fabricDimensions?: unknown } | null | undefined): Fabric[] {
  const list: Fabric[] = [];
  if (Array.isArray(saved?.fabrics)) {
    for (const raw of saved.fabrics as Partial<Fabric>[]) {
      if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || list.some((f) => f.id === raw.id)) continue;
      list.push({ ...newFabric(raw.kind ?? "main", raw.id), copiesAll: false, ...raw, placements: { ...(raw.placements ?? {}) }, ...(raw.origins ? { origins: { ...raw.origins } } : {}) });
    }
  } else if (saved?.fabricDimensions && typeof saved.fabricDimensions === "object") {
    const old = saved.fabricDimensions as Partial<Fabric> & { directional?: boolean };
    const { directional, ...rest } = old;
    list.push({ ...newFabric("main"), copiesAll: false, ...rest, nap: old.nap ?? !!directional, folded: !!old.folded, gap: old.gap ?? 0, placements: {} });
  }
  if (!list.some((f) => f.id === MAIN_FABRIC_ID)) list.unshift(newFabric("main"));
  return list;
}

/** Whether the pieces have been fitted on the fabric (older patterns: it has copies placed on it). */
export function isLaidOut(fabric: Fabric): boolean {
  return !!fabric.laidOut || Object.keys(fabric.placements).length > 0;
}

/** Whether the fabrics hold anything worth saving: a name, a size, a placement, or more than Main. */
export function fabricsWorthSaving(fabrics: readonly Fabric[]): boolean {
  return fabrics.length > 1 || fabrics.some((f) => !!f.name || (f.width > 0 && f.length > 0) || !!f.laidOut || Object.keys(f.placements).length > 0 || Object.keys(f.origins ?? {}).length > 0);
}
