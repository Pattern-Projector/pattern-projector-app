/**
 * Adding a size that was missed when a pattern's sizes, told apart by line style, were given layers
 * (by Clean up, New size or hiding one): its lines get a layer too, in its place among the others.
 */
import { placeAmongSizes } from "@/lib/pattern-geometry/size-place";
import { bboxOf } from "@/lib/pattern-geometry/polygon";
import type { PatternLayer } from "@/lib/pattern-layers";
import { t } from "@/lib/i18n";
import { gradablePieces, hideWhereSizesArePicked, layerOfMost, linesInStyles, newLayerId, putOnLayers, sizeLayers } from "./grade-size";
import { showPatternLayers } from "./layers";
import { itemToPolylines } from "./piece-detect";
import { settings } from "./state";
import { leftOverStyles, sizeOutlinesOf } from "./size-outlines";

/** The number in a name the app gives a size ("Dress / Size 3"), or null for any other name. */
function numberOf({ name }: PatternLayer): number | null {
  const [before, after] = t("Edit.sizeNumbered").split("{n}");
  const own = name.split(" / ").pop()!;
  const n = own.startsWith(before) && own.endsWith(after) ? own.slice(before.length, own.length - after.length) : "";
  return /^\d+$/.test(n) ? Number(n) : null;
}

/**
 * Whether a missed size can be added: the sizes have layers, named by their number. Among sizes with
 * names of their own, there's no telling what it would be called.
 */
export function canAddMissedSizes(): boolean {
  const numbers = sizeLayers().map(numberOf);
  return numbers.length >= 2 && numbers.every((n, i) => n !== null && (i === 0 || n === numbers[i - 1]! + 1));
}

/** What adding missed sizes did. */
interface AddedSizes {
  /** The new sizes' names, smallest first. */
  added: string[];
  /** Whether other sizes have new numbers. */
  renumbered: boolean;
  /** The lines of those that weren't added, as they aren't beside the other sizes. */
  notPlaced: paper.Item[];
}

/** The missed sizes drawn in these styles (see `leftOverStyles`), each with its place among the others and its lines, smallest first. */
export function placeMissedSizes(styles: readonly string[]) {
  const count = sizeLayers().length;
  const pieces = gradablePieces().flatMap(sizeOutlinesOf);
  const placed = [...linesInStyles(styles, leftOverStyles())].map(([style, lines]) => {
    const runs = lines.flatMap((i) => itemToPolylines(i).map((l) => ({ points: l.points, closed: !!l.closed })));
    const box = bboxOf(runs.flatMap((r) => r.points));
    return { style, lines, place: placeAmongSizes(runs, pieces, count), reach: box.maxX - box.minX + (box.maxY - box.minY) };
  });
  // Two between the same sizes: the larger reaches further.
  return placed.sort((a, b) => (a.place ?? 0) - (b.place ?? 0) || a.reach - b.reach);
}

/**
 * Gives the sizes drawn in these styles a layer each, and numbers the sizes again in order. Doesn't
 * record the step: the caller does, before.
 */
export function addMissedSizes(styles: readonly string[]): AddedSizes {
  const sizes = sizeLayers();
  const styleOf = leftOverStyles();
  const found = placeMissedSizes(styles);
  const placed = found.filter((f) => f.place !== null);
  const done: AddedSizes = { added: [], renumbered: false, notPlaced: found.filter((f) => f.place === null).flatMap((f) => f.lines) };
  if (placed.length === 0) return done;

  const layerOf = new Map<string, string>();
  const isNew = new Set<string>();
  // Backwards, so the places of those before stay the same.
  const inOrder = [...sizes];
  const from = new Map<string, string>();
  for (const { style, place, lines } of [...placed].reverse()) {
    const id = newLayerId();
    const next = inOrder[place!];
    const beside = next ?? inOrder[inOrder.length - 1];
    const layer: PatternLayer = { id, name: "", visible: true };
    const all = settings.patternLayers!;
    // Layers are listed smallest first or largest first.
    const isUp = all.indexOf(sizes[0]) < all.indexOf(sizes[sizes.length - 1]);
    const at = all.indexOf(beside) + (isUp === !next ? 1 : 0);
    settings.patternLayers = [...all.slice(0, at), layer, ...all.slice(at)];
    inOrder.splice(place!, 0, layer);
    isNew.add(id);
    layerOf.set(style, id);
    const own = layerOfMost(lines);
    from.set(id, own ? `${own.name} / ` : "");
    hideWhereSizesArePicked(id, sizes);
  }
  const first = numberOf(sizes[0])!;
  const names = new Map(inOrder.map((l, i) => [l.id, `${from.get(l.id) ?? l.name.slice(0, l.name.length - l.name.split(" / ").pop()!.length)}${t("Edit.sizeNumbered").replace("{n}", String(first + i))}`]));
  done.added = inOrder.filter((l) => isNew.has(l.id)).map((l) => names.get(l.id)!.split(" / ").pop()!);
  done.renumbered = sizes.some((l) => names.get(l.id) !== l.name);
  settings.patternLayers = settings.patternLayers!.map((l) => (names.has(l.id) ? { ...l, name: names.get(l.id)! } : l));
  putOnLayers(layerOf, styleOf);
  showPatternLayers();
  return done;
}
