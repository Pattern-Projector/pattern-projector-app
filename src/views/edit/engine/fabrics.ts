/**
 * The pattern's fabrics: finding one by its kind, naming the kinds a cutting row can be on, and
 * adding the ones a piece's rows need. The names shown for them are the views' (they translate).
 */
import { newFabric, type CutRow, type Fabric, type FabricKind } from "@/lib/cutting";
import { settings } from "./state";

/** The kinds of fabric, in the order they're offered. */
export const FABRIC_KINDS: FabricKind[] = ["main", "contrast", "lining", "interfacing"];

/** The kind a fabric id means when the pattern has no such fabric yet (a row guessed from a note says "lining"). */
function kindOfId(id: string): FabricKind | null {
  return (FABRIC_KINDS as string[]).includes(id) ? (id as FabricKind) : null;
}

/** The fabric with this id; a kind's name with no fabric of it yet gives the one it would be (not added). */
export function findFabric(id: string): Fabric | null {
  const found = settings.fabrics.find((f) => f.id === id);
  if (found) return found;
  const kind = kindOfId(id);
  return kind ? newFabric(kind, id) : null;
}

/** Adds the fabric of a kind the pattern has none of, and returns it (or the one it has). */
export function addFabricOfKind(kind: FabricKind): Fabric {
  const existing = settings.fabrics.find((f) => f.kind === kind);
  if (existing) return existing;
  const fabric = newFabric(kind);
  settings.fabrics.push(fabric);
  return fabric;
}

/** Adds the fabrics rows are on that the pattern doesn't have yet. */
export function ensureFabricsFor(rows: readonly CutRow[]) {
  for (const row of rows) {
    if (settings.fabrics.some((f) => f.id === row.fabric)) continue;
    const kind = kindOfId(row.fabric);
    if (kind) addFabricOfKind(kind);
  }
}
