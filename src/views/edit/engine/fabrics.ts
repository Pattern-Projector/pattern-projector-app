/**
 * The pattern's fabrics: finding one by its kind, naming the kinds a cutting row can be on, and
 * adding the ones a piece's rows need. The names shown for them are the views' (they translate).
 */
import { MAIN_FABRIC_ID, newFabric, type CutRow, type Fabric, type FabricKind } from "@/lib/cutting";
import { getCutRow, getCutting, getLayoutPieces } from "./layout-copies";
import { settings } from "./state";
import { t } from "@/lib/i18n";

/** The kinds of fabric, in the order they're offered. */
export const FABRIC_KINDS: FabricKind[] = ["main", "contrast", "lining", "interfacing"];

/** The kind a fabric id means when the pattern has no such fabric yet (a row guessed from a note says "lining"). */
function kindOfId(id: string): FabricKind | null {
  return (FABRIC_KINDS as string[]).includes(id) ? (id as FabricKind) : null;
}

const KIND_NAMES: Record<FabricKind, string> = {
  main: "Edit.fabricMain",
  contrast: "Edit.fabricContrast",
  lining: "Edit.fabricLining",
  interfacing: "Edit.fabricInterfacing",
};

/** What a kind of fabric is called ("Lining"). */
export function fabricKindName(kind: FabricKind): string {
  return t(KIND_NAMES[kind]);
}

/** A fabric's name: the one it was given, otherwise its kind's. */
export function fabricName(id: string): string {
  const fabric = findFabric(id);
  if (!fabric) return id;
  return fabric.name ?? fabricKindName(fabric.kind);
}

/** Renames a fabric; passing its default kind name clears the custom name when it is that kind's default fabric. */
export function renameFabric(fabric: Fabric, nextName: string): string {
  const trimmed = nextName.trim();
  if (!trimmed) return fabricName(fabric.id);
  if (fabric.id === fabric.kind && trimmed === fabricKindName(fabric.kind)) delete fabric.name;
  else fabric.name = trimmed;
  return fabricName(fabric.id);
}

/** The fabric with this id; a kind's name with no fabric of it yet gives the one it would be (not added). */
function findFabric(id: string): Fabric | null {
  const found = settings.fabrics.find((f) => f.id === id);
  if (found) return found;
  const kind = kindOfId(id);
  return kind ? newFabric(kind, id) : null;
}

/** Copies measurement units from the pattern's first fabric onto a newly created fabric. */
function copyFirstFabricUnits(fabric: Fabric): void {
  const first = settings.fabrics[0];
  if (first) {
    Object.assign(fabric, {
      unit: first.unit,
      ...(first.widthUnit ? { widthUnit: first.widthUnit } : {}),
      ...(first.lengthUnit ? { lengthUnit: first.lengthUnit } : {}),
    });
  }
}

/** Adds the fabric of a kind the pattern has none of, and returns it (or the one it has). */
export function addFabricOfKind(kind: FabricKind): Fabric {
  const existing = settings.fabrics.find((f) => f.kind === kind);
  if (existing) return existing;
  const fabric = newFabric(kind);
  copyFirstFabricUnits(fabric);
  settings.fabrics.push(fabric);
  return fabric;
}

/** Adds a new fabric to the pattern: the next unused kind, or a numbered custom fabric once all kinds exist. */
export function addFabric(): Fabric {
  const nextKind = FABRIC_KINDS.find((k) => !settings.fabrics.some((f) => f.kind === k));
  if (nextKind) return addFabricOfKind(nextKind);
  let idx = 2;
  while (settings.fabrics.some((f) => f.id === `fabric-${idx}`)) idx++;
  const usedNames = new Set(settings.fabrics.map((f) => fabricName(f.id)));
  let n = settings.fabrics.length + 1;
  while (usedNames.has(t("Edit.fabricNumber").replace("{n}", String(n)))) n++;
  const fabric = newFabric("contrast", `fabric-${idx}`);
  fabric.name = t("Edit.fabricNumber").replace("{n}", String(n));
  copyFirstFabricUnits(fabric);
  settings.fabrics.push(fabric);
  return fabric;
}

/** The fabrics used by at least one piece. */
export function getUsedFabrics(): Fabric[] {
  const used = new Set<string>();
  for (const layer of getLayoutPieces()) {
    for (const row of getCutting(layer).rows) {
      used.add(row.fabric);
    }
  }
  return settings.fabrics.filter((f) => used.has(f.id));
}

/**
 * Takes away the fabrics nothing is cut from, such as the one a row was on before another was
 * picked. Main stays, and so does one added from the Fabrics list or given a name or settings.
 */
export function dropUnusedFabrics() {
  const used = new Set(getLayoutPieces().flatMap((l) => getCutting(l).rows.map((r) => r.fabric)));
  settings.fabrics = settings.fabrics.filter((f) =>
    f.id === MAIN_FABRIC_ID || used.has(f.id) || f.added || !!f.name || f.width > 0 || f.length > 0 || f.nap || f.folded || f.gap > 0);
}

/** The pieces cut from a fabric (they have a row on it), by name. */
function getPiecesOnFabric(fabricId: string): paper.Layer[] {
  return getLayoutPieces().filter((l) => !!getCutRow(l, fabricId));
}

/** The pieces shown on a fabric whose cutting is still a guess. */
export function getGuessedPieceNames(fabricId: string): string[] {
  return getPiecesOnFabric(fabricId).filter((l) => l.visible !== false && !getCutting(l).confirmed).map((l) => l.name);
}

/** Adds the fabrics rows are on that the pattern doesn't have yet. */
export function ensureFabricsFor(rows: readonly CutRow[]) {
  for (const row of rows) {
    if (settings.fabrics.some((f) => f.id === row.fabric)) continue;
    const kind = kindOfId(row.fabric);
    if (kind) addFabricOfKind(kind);
  }
}
