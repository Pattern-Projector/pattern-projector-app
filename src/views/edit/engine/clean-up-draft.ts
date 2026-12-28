/**
 * An unfinished clean-up (clean-up.ts), kept in the pattern as a draft until it's applied or cancelled.
 * Its new outlines are lines in their pieces, so they're saved, undone, and moved with them. They're
 * on a hidden layer of their own, with no colour, and nothing else in the app counts them (see
 * `isSetAside`). What they're for is `settings.cleanUp` (lib/clean-up-draft.ts). Until it's
 * applied, the lines the pattern had are the pattern.
 */
import { CLEAN_UP_LINE, type CleanUpDraft, type DraftOutline, type DraftPiece } from "@/lib/clean-up-draft";
import { CLEAN_UP_DRAFT_LAYER } from "@/lib/pattern-layers";
import type { BBox } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { alteredPieces, planCleanUpInBackground, type CleanUpPlan } from "./clean-up";
import { cleanLayer, type CleanedUp } from "./clean-up-apply";
import { besideFilledLines } from "./filled-dashes";
import { giveStyleSizesLayers, gradablePieces } from "./grade-size";
import { historyStamp } from "./history";
import { showPatternLayers } from "./layers";
import { addOriginalLinesLayer, isOriginalLine, keepOriginalLines } from "./original-lines";
import { collectLeafItems, itemInLayer } from "./piece-detect";
import { outlinesToClean } from "./size-outlines";
import { isLayoutCopy, paperScope, settings } from "./state";

/**
 * What a path on the draft's layer is: an outline's new line, which its points are edited on; its shape
 * as it was found; the line as it was before any editing, when that has fewer points than what was
 * found; a gap filled in in it; a stretch that needs a look, as it's guessed or on the wrong line; a dart inside it; where an outline is that has no new line; or a line
 * of the pattern's whose dashes are filled shapes, to take their place.
 */
type DraftPath = "line" | "found" | "unedited" | "gap" | "look" | "dart" | "box" | "filled";

/** What a "filled" one has in its data: the numbers of its shapes, and the data it'll have in the pattern. */
interface FilledData {
  shapes: number[];
  own: Record<string, unknown>;
}

const isDraftItem = (item: paper.Item) => item.data?.layer === CLEAN_UP_DRAFT_LAYER;
const lineNumber = (item: paper.Item): number | undefined => item.data?.[CLEAN_UP_LINE];

/** Whether a line is one an unfinished clean-up is about (or in one): it's changed by applying that, and not by hand until then. */
export function isHeldLine(item: paper.Item | null | undefined): boolean {
  if (!settings.cleanUp) return false;
  for (let at = item; at; at = at.parent) if (lineNumber(at) !== undefined) return true;
  return false;
}

/** Whether a piece has any of those lines. */
export const hasHeldLines = (piece: paper.Layer) => !!settings.cleanUp && !!piece.getItem({ match: (i: paper.Item) => lineNumber(i) !== undefined });

const pieceLayers = () => paperScope?.project.layers.filter((l) => l.name !== "Background" && !isLayoutCopy(l)) ?? [];

function forgetNumber(item: paper.Item) {
  const { [CLEAN_UP_LINE]: _, ...data } = item.data;
  item.data = data;
}

/** Takes a clean-up's lines, and the numbers of the lines it's about, out of a piece or a copy of something in one. */
export function withoutDraftLines(root: paper.Item) {
  root.getItems({ match: isDraftItem }).forEach((i) => i.remove());
  for (const item of [root, ...root.getItems({ match: (i: paper.Item) => lineNumber(i) !== undefined })]) if (lineNumber(item) !== undefined) forgetNumber(item);
}

/** An outline of the draft, with its lines in the pattern. */
interface DraftedOutline extends Omit<DraftOutline, "darts"> {
  /** The line it would be: the new one or, when it's clean already, the one there. */
  line: paper.Path | null;
  found: paper.Path | null;
  /** The line before any editing: nearly what was found, with fewer points where it can do with fewer. */
  unedited: paper.Path | null;
  gaps: paper.Path[];
  /** The stretches to look at in one that's guessed or cut short (`look`). */
  lookAt: paper.Path[];
  /** Its darts' new lines, and the numbers of the lines they were drawn with. */
  darts: { line: paper.Path; lines: number[] }[];
  /** Something as big as it is, where it is. */
  shape: paper.Item;
}

interface DraftedPiece extends Omit<DraftPiece, "outlines"> {
  layer: paper.Layer;
  name: string;
  outlines: DraftedOutline[];
}

/** The draft with its lines found in the pattern. */
interface Drafted {
  of: CleanUpDraft;
  /** The step it was read at: a piece can be renamed, or its lines replaced, with the draft the same. */
  stamp: string;
  pieces: DraftedPiece[];
  /** The pattern's lines it's about, by their numbers. */
  lines: Map<number, paper.Item>;
  /** Every line of the draft's own. */
  own: paper.Item[];
}

/** As last read: settings.cleanUp is a new object whenever it changes, by Undo too. */
let lastRead: Drafted | null = null;

/** The draft, or null when there's none. */
function drafted(): Drafted | null {
  const of = settings.cleanUp;
  if (!of || !paperScope) return (lastRead = null);
  const stamp = historyStamp();
  if (lastRead?.of === of && lastRead.stamp === stamp && lastRead.own[0]?.project === paperScope.project) return lastRead;
  const lines = new Map<number, paper.Item>();
  const own: paper.Item[] = [];
  const parts = new Map<string, paper.Path[]>();
  for (const layer of pieceLayers()) {
    for (const item of layer.getItems({ match: (i: paper.Item) => isDraftItem(i) || lineNumber(i) !== undefined })) {
      if (!isDraftItem(item)) {
        lines.set(lineNumber(item)!, item);
        continue;
      }
      own.push(item);
      if (item.data.draft === "filled") lines.set(lineNumber(item)!, item);
      const { draft, outline } = item.data as { draft: DraftPath; outline: number };
      parts.set(`${draft} ${outline}`, [...(parts.get(`${draft} ${outline}`) ?? []), item as paper.Path]);
    }
  }
  const part = (kind: DraftPath, id: number) => parts.get(`${kind} ${id}`)?.[0] ?? null;
  const pieces = of.pieces.flatMap((piece): DraftedPiece[] => {
    const outlines = piece.outlines.flatMap((o): DraftedOutline[] => {
      const there = o.state === "already" ? (lines.get(o.already!) as paper.Item | undefined) : undefined;
      const line = there ? ((there.className === "CompoundPath" ? there.children[0] : there) as paper.Path) : part("line", o.id);
      const shape = line ?? part("box", o.id);
      const dartLines = parts.get(`dart ${o.id}`) ?? [];
      const darts = (o.darts ?? []).flatMap((lines, i) => dartLines.filter((l) => l.data.dart === i).slice(0, 1).map((line) => ({ line, lines })));
      return shape ? [{ ...o, darts, line, found: part("found", o.id), unedited: part("unedited", o.id) ?? part("found", o.id), gaps: parts.get(`gap ${o.id}`) ?? [], lookAt: parts.get(`look ${o.id}`) ?? [], shape }] : [];
    });
    const layer = outlines[0]?.shape.layer;
    return layer ? [{ ...piece, layer, name: piece.name ?? layer.name, outlines }] : [];
  });
  return (lastRead = { of, stamp, pieces, lines, own });
}

const boxOf = ({ bounds }: paper.Item): BBox => ({ minX: bounds.left, minY: bounds.top, maxX: bounds.right, maxY: bounds.bottom });

/** A piece as it's listed: one whose sizes were each found as a piece is all of them. */
export interface ListedPiece {
  id: string;
  name: string;
  layer: paper.Layer;
  box: BBox;
  outlines: Pick<DraftedOutline, "id" | "size" | "state" | "line" | "unedited" | "gaps" | "lookAt" | "look" | "darts">[];
  unclosed: number[];
  /** Whether it has lines of sizes that weren't found. */
  missed: boolean;
}

/** The pieces to list, each once. One whose outlines are all clean already is left out. */
export function cleanUpPieces(): ListedPiece[] {
  const groups = new Map<string, DraftedPiece[]>();
  for (const p of drafted()?.pieces ?? []) groups.set(p.id, [...(groups.get(p.id) ?? []), p]);
  return [...groups.values()]
    .map((group) => ({
      id: group[0].id,
      name: group[0].name,
      layer: group[0].layer,
      box: boxOf(group[0].outlines[0].shape),
      outlines: group.flatMap((p) => p.outlines),
      unclosed: group.flatMap((p) => p.unclosed),
      missed: group.some((p) => p.missed),
    }))
    .filter((p) => p.unclosed.length > 0 || p.outlines.some((o) => o.state === "drawn" || o.state === "attached"));
}

/** How far a line has to be from where it was to have been edited there, in pattern units: more than saving it rounds off. */
const EDITED = 0.05;

const isAt = (a: paper.Point, b: paper.Point) => Math.abs(a.x - b.x) <= EDITED && Math.abs(a.y - b.y) <= EDITED;

/** Whether a line hasn't been edited. */
const isUnedited = (line: paper.Path, { segments }: paper.Path) =>
  line.segments.length === segments.length && line.segments.every((s, i) => isAt(s.point, segments[i].point) && isAt(s.handleIn, segments[i].handleIn) && isAt(s.handleOut, segments[i].handleOut));

/** How far apart the places looked at along a red part are, to see whether it's been edited. */
const LOOK_EVERY = 24;

/** Those of an outline's red parts where its line hasn't been edited. */
function stillThere(parts: paper.Path[], { line, unedited }: ListedPiece["outlines"][number]): paper.Path[] {
  if (!line || !unedited) return [];
  if (parts.length === 0 || isUnedited(line, unedited)) return parts;
  return parts.filter((part) => {
    const count = Math.max(2, Math.ceil(part.length / LOOK_EVERY));
    // Where the line went there: over a gap at a corner, that isn't straight across it.
    return Array.from({ length: count + 1 }, (_, i) => part.getPointAt((part.length * i) / count)).every((p) => {
      const was = unedited.getNearestPoint(p);
      return line.getNearestPoint(was).getDistance(was) <= EDITED;
    });
  });
}

/** A filled gap this wide, in pattern units (3/8 in), needs a look. Nearly every size has narrower ones, where it's plain how the line goes on. */
const WIDE_GAP = 36;

/**
 * The wide gaps filled in in an outline that still need a look: not once the line's been edited there. That's told from the line itself, so Undo marks them again.
 */
export const gapsToCheck = (outline: ListedPiece["outlines"][number]) => stillThere(outline.gaps.filter((g) => g.length >= WIDE_GAP), outline);

/** The same, for the stretches of one that's guessed or cut short. */
export const stretchesToCheck = (outline: ListedPiece["outlines"][number]) => stillThere(outline.lookAt, outline);

/** The outline whose points are being edited, by its id. */
let editing: number | null = null;

/** Opens an outline's new line for its points to be edited (or none): the Points tool works on that line only. */
export function editOutline(id: number | null) {
  editing = id;
}

/** The outline whose points are being edited, its line, all its lines (that one, then its darts') and the id of its piece. Null outside the Points tool, or when the draft hasn't got it. */
export function editedOutline(): { id: number; line: paper.Path; lines: paper.Path[]; piece: string } | null {
  if (editing === null || settings.activeTool !== "node") return null;
  for (const piece of drafted()?.pieces ?? []) {
    const outline = piece.outlines.find((o) => o.id === editing);
    if (outline?.line) return { id: outline.id, line: outline.line, lines: [outline.line, ...outline.darts.map((d) => d.line)], piece: piece.id };
  }
  return null;
}

/** After Undo or Redo: an outline that isn't there any more isn't being edited, so the Points tool has nothing to work on. */
export function checkEditedOutline() {
  if (editing === null || editedOutline()) return;
  editing = null;
  if (settings.cleanUp) settings.activeTool = "select";
}

/** Changes when a layer's lines do, or where they are. */
function linesStamp(layer: paper.Layer): string {
  const leaves: paper.Item[] = [];
  collectLeafItems(layer, leaves, true);
  // Two points say when it's been flipped about its own middle, which its box doesn't.
  const places = (item: paper.Item): string => (item.className === "CompoundPath" ? (item.children[0] ? places(item.children[0]) : "") : ((item as paper.Path).segments ?? []).slice(0, 2).map((s) => `${s.point.x},${s.point.y}`).join(" "));
  return leaves.map((i) => `${i.id} ${i.bounds.x} ${i.bounds.y} ${i.bounds.width} ${i.bounds.height} ${places(i)}`).join("|");
}

/** Lets go of what's kept to be quick: it would keep a pattern that's closed or changed alive. */
export function forgetCleanUp() {
  lastRead = null;
}

/** Works out what a clean-up would do. `onDone` gets null if it couldn't be. Returns a way to stop it. */
export function findCleanUp(onDone: (plan: CleanUpPlan | null) => void): () => void {
  const stamps = () => gradablePieces().map(linesStamp).join("\n");
  let stop = () => {};
  let stopped = false;
  const find = () => {
    const before = stamps();
    let done = false;
    const stopThis = planCleanUpInBackground((plan) => {
      done = true;
      if (stopped) return;
      // The pattern's been changed since: what was found isn't there any more.
      if (plan && stamps() !== before) find();
      else onDone(plan);
    });
    if (!done) stop = stopThis;
  };
  find();
  return () => {
    stopped = true;
    stop();
  };
}

/** Whether there's anything in a plan to make a draft of. */
export const hasAnythingToDraft = (plan: CleanUpPlan) => plan.layers.some((l) => l.pieces.some((p) => p.outlines.some((o) => o.clean)));

/** Puts what was found in the pattern as its draft. Doesn't record the step: the caller does, before. */
export function draftCleanUp(plan: CleanUpPlan) {
  dropDraft();
  const items = new Map(plan.layers.flatMap((l) => [...l.found.items]));
  let lastLine = 0;
  const numberItem = (item: paper.Item) => {
    if (lineNumber(item) === undefined) item.data = { ...item.data, [CLEAN_UP_LINE]: ++lastLine };
    return lineNumber(item)!;
  };
  const numberOf = (id: string) => numberItem(items.get(id)!);
  const line = (a: Point2D, b: Point2D) => new paperScope!.Path({ segments: [[a.x, a.y], [b.x, b.y]], insert: false });
  let lastOutline = 0;
  const pieces: DraftPiece[] = plan.layers.flatMap(({ layer, pieces }) =>
    pieces.map(({ id, name, outlines, unclosed, missed }) => ({
      id,
      ...(name === layer.name ? {} : { name }),
      unclosed,
      ...(missed ? { missed } : {}),
      outlines: outlines.map(({ outline: { size, loop }, clean, toEdit, already, attached, look, darts }): DraftOutline => {
        const ids = [...new Set(loop.strokeIds)];
        const lines = ids.map(numberOf);
        const outline = ++lastOutline;
        const add = (path: paper.Path, draft: DraftPath, more: object = {}) => {
          path.set({ strokeColor: null, fillColor: null, visible: false, locked: true, data: { layer: CLEAN_UP_DRAFT_LAYER, draft, outline, ...more } });
          layer.addChild(path);
        };
        if (clean) {
          add((toEdit ?? clean.path).clone({ insert: false }), "line");
          if (toEdit) add(toEdit.clone({ insert: false }), "unedited");
          add(clean.path.clone({ insert: false }), "found");
          for (const { a, b } of clean.gaps) add(line(a, b), "gap");
          for (const part of look?.at ?? []) add(part.clone({ insert: false }), "look");
          darts.forEach(({ path }, dart) => add(path.clone({ insert: false }), "dart", { dart }));
        } else if (!already) {
          const { minX, minY, maxX, maxY } = loop.bbox;
          add(new paperScope!.Path.Rectangle({ from: [minX, minY], to: [maxX, maxY], insert: false }), "box");
        }
        return {
          id: outline,
          size,
          lines,
          state: clean ? "drawn" : already ? "already" : attached ? "attached" : "left",
          ...(already ? { already: lines[ids.findIndex((s) => items.get(s) === already || items.get(s) === already.parent)] } : {}),
          ...(look ? { look: look.why } : {}),
          ...(darts.length > 0 ? { darts: darts.map((d) => d.strokeIds.map(numberOf)) } : {}),
        };
      }),
    })),
  );
  // The lines drawn as filled shapes that are a size's, or in an outline. Others stay shapes.
  for (const { layer, found, filled } of plan.layers) {
    const styles = new Map(found.search.strokes.map((s) => [s.id, s.styleKey]));
    for (const { line, shapes } of filled) {
      const id = String(line.id);
      if (lineNumber(line) === undefined && !found.search.keys.includes(styles.get(id)!)) continue;
      numberOf(id);
      const { [CLEAN_UP_LINE]: number, ...own } = line.data;
      const data: FilledData = { shapes: shapes.map(numberItem), own };
      line.set({ visible: false, locked: true, data: { layer: CLEAN_UP_DRAFT_LAYER, draft: "filled" satisfies DraftPath, [CLEAN_UP_LINE]: number, ...data } });
      layer.addChild(line);
    }
  }
  settings.cleanUp = { sizes: plan.sizes, pieces };
}

/** Takes the draft away, with the pattern as it was. */
export function dropDraft() {
  settings.cleanUp = null;
  pieceLayers().forEach(withoutDraftLines);
  forgetCleanUp();
}

/** Whether the pattern has all the lines its draft is about, and its layers. */
function isWhole({ of, pieces, lines }: Drafted): boolean {
  const layers = new Set((settings.patternLayers ?? []).map((l) => l.id));
  const outlines = pieces.flatMap((p) => p.outlines);
  return (
    of.sizes.every((s) => !s.layer || layers.has(s.layer)) &&
    outlines.length === of.pieces.flatMap((p) => p.outlines).length &&
    outlines.flatMap((o) => [...o.lines, ...o.darts.flatMap((d) => d.lines)]).every((n) => lines.has(n)) &&
    of.pieces.flatMap((p) => p.outlines).every(({ id, darts }) => (darts?.length ?? 0) === outlines.find((o) => o.id === id)?.darts.length) &&
    outlines.every((o) => o.state !== "drawn" || (o.line && o.found))
  );
}

/** After a pattern's opened: a draft that isn't all there (it was changed in another app, say) goes, and so does what's left of one. */
export function checkCleanUpDraft() {
  forgetCleanUp();
  const draft = drafted();
  if (!draft || !isWhole(draft)) dropDraft();
}

/** The draft's lines whose dashes are filled shapes, put in the pattern as lines of its own, and the shapes to take out for them. */
function placeFilledLines(): { layer: paper.Layer; lines: paper.Path[]; shapes: Set<paper.Item> }[] {
  const { own, lines } = drafted()!;
  const placed = new Map<paper.Layer, { layer: paper.Layer; lines: paper.Path[]; shapes: Set<paper.Item> }>();
  for (const item of own) {
    if (item.data.draft !== "filled") continue;
    const { shapes, own: data } = item.data as FilledData;
    const layer = item.layer!;
    if (!placed.has(layer)) placed.set(layer, { layer, lines: [], shapes: new Set() });
    const at = placed.get(layer)!;
    at.lines.push(item as paper.Path);
    for (const n of shapes) if (lines.has(n)) at.shapes.add(lines.get(n)!);
    item.set({ visible: true, locked: false, data: { ...data, [CLEAN_UP_LINE]: lineNumber(item) } });
  }
  forgetCleanUp();
  return [...placed.values()];
}

/**
 * Applies the draft: its outlines take the place of the lines they were drawn with, and it's gone. Sizes told apart by their dashes get a layer each first, which they need
 * once their lines are solid.
 */
export function applyCleanUp(): CleanedUp {
  const result: CleanedUp = { cleaned: [], unclosed: [], skipped: alteredPieces().map((l) => ({ piece: l.name, why: "altered" })) };
  if (!settings.cleanUp) return result;
  const filled = placeFilledLines();
  const styles = settings.cleanUp.sizes.flatMap((s) => (s.style ? [s.style] : []));
  // This changes the draft's sizes to the layers (layersForStyleSizes).
  if (styles.length > 0) giveStyleSizesLayers(styles);
  const { of, pieces, lines } = drafted()!;
  const { sizes } = of;
  const idsOf = (numbers: readonly number[]) => numbers.flatMap((n) => (lines.has(n) ? [String(lines.get(n)!.id)] : []));
  // One that hasn't been edited goes in just as it was found, with all its points.
  const newLine = ({ line, found, unedited }: DraftedOutline) => copyOf(found && isUnedited(line!, unedited!) ? found : line!);
  const copyOf = (path: paper.Path) => {
    const copy = path.clone({ insert: false }) as paper.Path;
    copy.set({ visible: true, locked: false });
    return copy;
  };
  const layers = [...new Set(pieces.map((p) => p.layer))].map((layer) => ({
    layer,
    items: outlinesToClean(layer, sizes).items,
    pieces: pieces
      .filter((p) => p.layer === layer)
      .map((p) => ({
        name: p.name,
        unclosed: p.unclosed,
        outlines: p.outlines.map((o) => ({
          size: o.size,
          strokeIds: idsOf(o.lines),
          clean: o.state === "drawn" ? { path: newLine(o), found: copyOf(o.found ?? o.line!), gaps: o.gaps.map((g) => g.length) } : null,
          already: o.state === "already" ? o.line : null,
          attached: o.state === "attached",
          darts: o.darts.map((d) => ({ path: copyOf(d.line), strokeIds: idsOf(d.lines) })),
        })),
      })),
  }));
  dropDraft();
  for (const layer of layers) cleanLayer(layer, sizes, result);
  for (const { layer, lines, shapes } of filled) {
    // From the last back: taking one out moves all those after it, and there can be tens of thousands.
    const old = [...shapes].sort((a, b) => b.index - a.index).map((s) => {
      const shape = s.parent === layer ? s : itemInLayer(s, layer);
      shape.remove();
      return shape;
    }).reverse();
    layer.addChildren(old.flatMap((shape) => besideFilledLines(shape, lines) ?? []));
    keepOriginalLines(layer, old);
    // The shapes are what was there, not the line made from them.
    lines.filter(isOriginalLine).forEach((l) => l.remove());
  }
  if (result.cleaned.length > 0 || filled.length > 0) addOriginalLinesLayer();
  showPatternLayers();
  return result;
}
