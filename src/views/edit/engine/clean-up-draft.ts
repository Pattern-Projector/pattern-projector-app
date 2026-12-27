/**
 * An unfinished clean-up (clean-up.ts), kept in the pattern as a draft until it's applied or cancelled.
 * Its new outlines are lines in their pieces, so they're saved, undone, and moved with them. They're
 * on a hidden layer of their own, with no colour, and nothing else in the app counts them (see
 * `isSetAside`). What they're for, and what's ticked, is `settings.cleanUp` (lib/clean-up-draft.ts). Until it's
 * applied, the lines the pattern had are the pattern.
 */
import { CLEAN_UP_LINE, type CleanUpDraft, type DraftOutline, type DraftPiece } from "@/lib/clean-up-draft";
import { CLEAN_UP_DRAFT_LAYER } from "@/lib/pattern-layers";
import type { BBox } from "@/lib/pattern-geometry/polygon";
import type { Point2D } from "@/lib/pattern-geometry/types";
import { alteredPieces, planCleanUpInBackground, type CleanUpPlan, type Fixing } from "./clean-up";
import { cleanLayer, type CleanedUp } from "./clean-up-apply";
import { pickLineAt, type CleanUpFixes } from "./clean-up-fixes";
import { giveStyleSizesLayers, gradablePieces } from "./grade-size";
import { historyStamp } from "./history";
import { showPatternLayers } from "./layers";
import { addOriginalLinesLayer } from "./original-lines";
import { collectLeafItems } from "./piece-detect";
import { outlinesToClean, type OutlinesToClean, type SizeToClean } from "./size-outlines";
import { isLayoutCopy, paperScope, settings } from "./state";

/**
 * What a path on the draft's layer is: an outline's new line, which its points are edited on; its shape
 * as it was found; the line as it was before any editing, when that has fewer points than what was
 * found; a gap filled in in it; a stretch that needs a look, as it's guessed or on the wrong line; or where an outline is that has no new line.
 */
type DraftPath = "line" | "found" | "unedited" | "gap" | "look" | "box";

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
interface DraftedOutline extends DraftOutline {
  /** The line it would be: the new one or, when it's clean already, the one there. */
  line: paper.Path | null;
  found: paper.Path | null;
  /** The line before any editing: nearly what was found, with fewer points where it can do with fewer. */
  unedited: paper.Path | null;
  gaps: paper.Path[];
  /** The stretches to look at in one that's guessed or cut short (`look`). */
  lookAt: paper.Path[];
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
      return shape ? [{ ...o, line, found: part("found", o.id), unedited: part("unedited", o.id) ?? part("found", o.id), gaps: parts.get(`gap ${o.id}`) ?? [], lookAt: parts.get(`look ${o.id}`) ?? [], shape }] : [];
    });
    const layer = outlines[0]?.shape.layer;
    return layer ? [{ ...piece, layer, name: piece.name ?? layer.name, outlines }] : [];
  });
  return (lastRead = { of, stamp, pieces, lines, own });
}

const boxOf = ({ bounds }: paper.Item): BBox => ({ minX: bounds.left, minY: bounds.top, maxX: bounds.right, maxY: bounds.bottom });

/** A piece as it's listed. */
export interface ListedPiece {
  id: string;
  name: string;
  box: BBox;
  outlines: Pick<DraftedOutline, "id" | "size" | "state" | "line" | "found" | "unedited" | "gaps" | "lookAt" | "look" | "checked">[];
  unclosed: number[];
  /** Already altered: it's made again from its steps, so it's left as it is. */
  altered: boolean;
}

/** The pieces found, each once: one whose sizes were each found as a piece is all of them. */
function groupedPieces(layer?: paper.Layer): ListedPiece[] {
  const groups = new Map<string, DraftedPiece[]>();
  for (const p of drafted()?.pieces ?? []) if (!layer || p.layer === layer) groups.set(p.id, [...(groups.get(p.id) ?? []), p]);
  return [...groups.values()].map((group) => ({
    id: group[0].id,
    name: group[0].name,
    box: boxOf(group[0].outlines[0].shape),
    outlines: group.flatMap((p) => p.outlines),
    unclosed: group.flatMap((p) => p.unclosed),
    altered: false,
  }));
}

/** The pieces found, each once, in a plan that isn't made a draft of, as nothing in it can be drawn again. */
function planned(plan: CleanUpPlan): ListedPiece[] {
  const all = plan.layers.flatMap((l) => l.pieces);
  return all
    .filter((p, i) => all.findIndex((o) => o.id === p.id) === i)
    .map(({ id, name, box }) => {
      const group = all.filter((p) => p.id === id);
      const outlines = group.flatMap((p) => p.outlines).map(({ outline, already, attached }, i) => ({ id: i, size: outline.size, state: already ? ("already" as const) : attached ? ("attached" as const) : ("left" as const), line: already, found: null, unedited: null, gaps: [], lookAt: [] }));
      return { id, name, box, outlines, unclosed: group.flatMap((p) => p.unclosed), altered: false };
    });
}

/**
 * The pieces to list: every one there's something to say about, altered ones too. One whose outlines
 * are all clean already is left out. They're the draft's or, without one, a plan's.
 */
export function cleanUpPieces(plan?: CleanUpPlan): ListedPiece[] {
  return [
    ...(plan ? planned(plan) : groupedPieces()).filter((p) => p.unclosed.length > 0 || p.outlines.some((o) => o.state === "drawn" || o.state === "attached")),
    ...alteredPieces().map((l) => ({ id: `altered ${l.name}`, name: l.name, box: boxOf(l), outlines: [], unclosed: [], altered: true })),
  ];
}

/** Whether any outlines were found. */
export const foundOutlines = () => (drafted()?.pieces.length ?? 0) > 0;

/** The outlines of a piece that would be drawn again, with the sizes and pieces ticked. */
export function outlinesToSwap(piece: ListedPiece): ListedPiece["outlines"] {
  if (!settings.cleanUp) return [];
  const { piecesOff, sizesOff } = settings.cleanUp;
  return piecesOff.includes(piece.id) ? [] : piece.outlines.filter((o) => o.state === "drawn" && !sizesOff.includes(o.size));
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
function stillThere(parts: paper.Path[], { line, unedited, checked }: ListedPiece["outlines"][number]): paper.Path[] {
  if (checked || !line || !unedited) return [];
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

/**
 * The gaps filled in in an outline that still need a look: not once it's been said they look right,
 * or the line's been edited there. That's told from the line itself, so Undo marks them again.
 */
export const gapsToCheck = (outline: ListedPiece["outlines"][number]) => stillThere(outline.gaps, outline);

/** The same, for the stretches of one that's guessed or cut short. */
export const stretchesToCheck = (outline: ListedPiece["outlines"][number]) => stillThere(outline.lookAt, outline);

/** Gaps this close together (1/2 in) are one place to look at: they're mostly the same one in each size. */
const SAME_PLACE = 48;

/** How many places the gaps and stretches to check in a piece's outlines are at. */
export function placesToCheck(outlines: ListedPiece["outlines"]): number {
  const left = outlines.flatMap((o) => [...gapsToCheck(o), ...stretchesToCheck(o)]).map((g) => g.bounds.center);
  let places = 0;
  for (let next = left.pop(); next; next = left.pop()) {
    places++;
    const place = [next];
    for (const at of place) for (let i = left.length - 1; i >= 0; i--) if (left[i].getDistance(at) <= SAME_PLACE) place.push(...left.splice(i, 1));
  }
  return places;
}

/** The widest gap to check in any of these outlines, in pattern units. */
export const widestGap = (outlines: ListedPiece["outlines"]) => Math.max(0, ...outlines.flatMap((o) => gapsToCheck(o).map((g) => g.length)));

/** Notes that these outlines' red parts look right. Doesn't record the step: the caller does, before. */
export function markChecked(outlines: ListedPiece["outlines"]) {
  const ids = new Set(outlines.map((o) => o.id));
  settings.cleanUp = { ...settings.cleanUp!, pieces: settings.cleanUp!.pieces.map((p) => ({ ...p, outlines: p.outlines.map((o) => (ids.has(o.id) ? { ...o, checked: true } : o)) })) };
}

/** The outline whose points are being edited, by its id. */
let editing: number | null = null;

/** Opens an outline's new line for its points to be edited (or none): the Points tool works on that line only. */
export function editOutline(id: number | null) {
  editing = id;
}

/** The outline whose points are being edited, its line and the id of its piece. Null outside the Points tool, or when the draft hasn't got it. */
export function editedOutline(): { id: number; line: paper.Path; piece: string } | null {
  if (editing === null || settings.activeTool !== "node") return null;
  for (const piece of drafted()?.pieces ?? []) {
    const outline = piece.outlines.find((o) => o.id === editing);
    if (outline?.line) return { id: outline.id, line: outline.line, piece: piece.id };
  }
  return null;
}

/** After Undo or Redo: an outline that isn't there any more isn't being edited, so the Points tool has nothing to work on. */
export function checkEditedOutline() {
  if (editing === null || editedOutline()) return;
  editing = null;
  if (settings.cleanUp) settings.activeTool = "select";
}

/** Lines (by their ids) to leave out of the outlines by hand, or to put back. */
export interface HandFix {
  lines: string[];
  putBack: boolean;
}

/** The lines left out by hand. */
export function linesLeftOut(): paper.Item[] {
  const draft = drafted();
  return draft?.of.leftOut.flatMap((n) => draft.lines.get(n) ?? []) ?? [];
}

/** What's been fixed by hand and one more, with the lines' ids as they are now. */
function fixesWith(fix: HandFix): CleanUpFixes {
  const leftOut = new Set(linesLeftOut().map((l) => String(l.id)));
  // Those still in the pattern.
  for (const { id } of linesWithIds(new Set(fix.lines))) {
    if (fix.putBack) leftOut.delete(String(id));
    else leftOut.add(String(id));
  }
  return { leftOut };
}

/** The lines with these ids. */
export const linesWithIds = (ids: ReadonlySet<string>): paper.Item[] => (ids.size === 0 ? [] : pieceLayers().flatMap((l) => l.getItems({ match: (i: paper.Item) => ids.has(String(i.id)) })));

/** Changes when a layer's lines do, or where they are. */
function linesStamp(layer: paper.Layer): string {
  const leaves: paper.Item[] = [];
  collectLeafItems(layer, leaves, true);
  // Two points say when it's been flipped about its own middle, which its box doesn't.
  const places = (item: paper.Item): string => (item.className === "CompoundPath" ? (item.children[0] ? places(item.children[0]) : "") : ((item as paper.Path).segments ?? []).slice(0, 2).map((s) => `${s.point.x},${s.point.y}`).join(" "));
  return leaves.map((i) => `${i.id} ${i.bounds.x} ${i.bounds.y} ${i.bounds.width} ${i.bounds.height} ${places(i)}`).join("|");
}

/** Each layer's lines, ready to look for outlines in, as last worked out. */
let lastLines = new Map<paper.Layer, { stamp: string; sizes: string; found: OutlinesToClean }>();
/** What was last found, to look again only for what a fix changes, and how the lines were then. */
let lastPlan: { plan: CleanUpPlan; stamps: string[] } | null = null;

/** Lets go of what's kept to be quick: it would keep a pattern that's closed or changed alive. */
export function forgetCleanUp() {
  lastRead = null;
  lastLines = new Map();
  lastPlan = null;
}

const sizesKey = (sizes: readonly SizeToClean[]) => JSON.stringify(sizes.map((s) => s.layer ?? s.style));

function linesOf(layer: paper.Layer): OutlinesToClean {
  const { sizes } = settings.cleanUp!;
  const [stamp, key] = [linesStamp(layer), sizesKey(sizes)];
  const last = lastLines.get(layer);
  if (last?.stamp === stamp && last.sizes === key) return last.found;
  const found = outlinesToClean(layer, sizes);
  lastLines.set(layer, { stamp, sizes: key, found });
  return found;
}

/** The line at a point that can be left out, or put back: the ids of all of it. Not in a piece or size that's unticked. */
export function cleanUpLineAt(at: Point2D, within: number): string[] | null {
  const draft = drafted();
  if (!draft) return null;
  const { leftOut, piecesOff, sizesOff } = draft.of;
  const off = new Set(sizesOff);
  const numbers = new Set([...leftOut, ...draft.pieces.filter((p) => !piecesOff.includes(p.id)).flatMap((p) => p.outlines.filter((o) => !off.has(o.size)).flatMap((o) => o.lines))]);
  const canPick = new Set([...numbers].flatMap((n) => (draft.lines.has(n) ? [String(draft.lines.get(n)!.id)] : [])));
  return pickLineAt(gradablePieces().map((layer) => ({ search: linesOf(layer).search, canPick })), at, within, off);
}

/** What was last found, if the pattern's lines are still as they were. */
function planStillGood(): CleanUpPlan | null {
  if (!lastPlan) return null;
  const { plan, stamps } = lastPlan;
  const layers = gradablePieces();
  const good = layers.length === stamps.length && sizesKey(plan.sizes) === sizesKey(settings.cleanUp!.sizes) && layers.every((l, i) => l === plan.layers[i].layer && linesStamp(l) === stamps[i]);
  return good ? plan : null;
}

/**
 * Works out what a clean-up would do, from the start or, for the draft there is, with something fixed
 * by hand. `onDone` gets null if it couldn't be. Returns a way to stop it.
 */
export function findCleanUp(onDone: (plan: CleanUpPlan | null) => void, fix?: HandFix): () => void {
  const stamps = () => gradablePieces().map(linesStamp).join("\n");
  let stop = () => {};
  let stopped = false;
  const find = () => {
    const before = stamps();
    const fixing: Fixing | undefined = fix && { fixes: fixesWith(fix), sizes: settings.cleanUp!.sizes, from: planStillGood(), named: groupedPieces };
    let done = false;
    const stopThis = planCleanUpInBackground((plan) => {
      done = true;
      if (stopped) return;
      // The pattern's been changed since: what was found isn't there any more.
      if (plan && stamps() !== before) find();
      else onDone(plan);
    }, fixing);
    if (!done) stop = stopThis;
  };
  find();
  return () => {
    stopped = true;
    stop();
  };
}

/** Two shapes this close, in place and length, are the same. */
const SAME_SHAPE = 0.5;

function sameShape(a: paper.Path, b: paper.Path): boolean {
  const [p, q] = [a.bounds, b.bounds];
  return [p.x - q.x, p.y - q.y, p.width - q.width, p.height - q.height, a.length - b.length].every((d) => Math.abs(d) <= SAME_SHAPE);
}

/**
 * Whether a drafted outline stays as it is when it's found again as `path`. One that's guessed can come out a little
 * different as another size changes: if it's been edited by hand, that's kept.
 */
const keepsLine = ({ line, found, unedited, look }: DraftedOutline, path: paper.Path): boolean =>
  !!found && (sameShape(found, path) || (look === "guessed" && !isUnedited(line!, unedited!)));

/** Whether there's anything in a plan to make a draft of. */
export const hasAnythingToDraft = (plan: CleanUpPlan) => plan.layers.some((l) => l.pieces.some((p) => p.outlines.some((o) => o.clean)));

/**
 * Puts what was found in the pattern as its draft or, when it has one, changes only the lines that
 * came out different: what's ticked stays as it was, and so do lines changed since. Doesn't record the
 * step: the caller does, before.
 */
export function draftCleanUp(plan: CleanUpPlan) {
  const before = drafted();
  if (!before) dropDraft();
  const items = new Map(plan.layers.flatMap((l) => [...l.found.items]));
  let next = Math.max(0, ...(before?.lines.keys() ?? [])) + 1;
  const inUse = new Set<number>();
  const numberOf = (id: string) => {
    const item = items.get(id)!;
    if (lineNumber(item) === undefined) item.data = { ...item.data, [CLEAN_UP_LINE]: next++ };
    inUse.add(lineNumber(item)!);
    return lineNumber(item)!;
  };
  const add = (layer: paper.Layer, path: paper.Path, draft: DraftPath, outline: number) => {
    path.set({ strokeColor: null, fillColor: null, visible: false, locked: true, data: { layer: CLEAN_UP_DRAFT_LAYER, draft, outline } });
    layer.addChild(path);
  };
  const line = (a: Point2D, b: Point2D) => new paperScope!.Path({ segments: [[a.x, a.y], [b.x, b.y]], insert: false });

  const left = new Map(before?.pieces.flatMap((p) => p.outlines).map((o) => [o.id, o]));
  let nextOutline = Math.max(0, ...left.keys()) + 1;
  const pieces: DraftPiece[] = plan.layers.flatMap(({ layer, pieces }) =>
    pieces.map(({ id, name, outlines, unclosed }) => ({
      id,
      ...(name === layer.name ? {} : { name }),
      unclosed,
      outlines: outlines.map(({ outline: { size, loop }, clean, toEdit, already, attached, look }): DraftOutline => {
        const ids = [...new Set(loop.strokeIds)];
        const lines = ids.map(numberOf);
        const state = clean ? "drawn" : already ? "already" : attached ? "attached" : "left";
        const was = [...left.values()].find((o) => o.size === size && o.state === state && o.lines.join() === lines.join() && (o.look === "guessed") === (look?.why === "guessed") && (!clean || keepsLine(o, clean.path)));
        if (was) {
          left.delete(was.id);
          // The sizes next to it can have changed, and what's said about it with them.
          if (was.look !== "guessed") {
            was.lookAt.forEach((i) => i.remove());
            for (const part of look?.at ?? []) add(layer, part.clone({ insert: false }), "look", was.id);
          }
          return { id: was.id, size, lines, state, ...(was.already === undefined ? {} : { already: was.already }), ...(look ? { look: look.why } : {}), ...(was.checked ? { checked: true } : {}) };
        }
        const outline = nextOutline++;
        if (clean) {
          add(layer, (toEdit ?? clean.path).clone({ insert: false }), "line", outline);
          if (toEdit) add(layer, toEdit.clone({ insert: false }), "unedited", outline);
          add(layer, clean.path.clone({ insert: false }), "found", outline);
          for (const { a, b } of clean.gaps) add(layer, line(a, b), "gap", outline);
          for (const part of look?.at ?? []) add(layer, part.clone({ insert: false }), "look", outline);
        } else if (!already) {
          const { minX, minY, maxX, maxY } = loop.bbox;
          add(layer, new paperScope!.Path.Rectangle({ from: [minX, minY], to: [maxX, maxY], insert: false }), "box", outline);
        }
        const one = already && lines[ids.findIndex((s) => items.get(s) === already || items.get(s) === already.parent)];
        return { id: outline, size, lines, state, ...(one === null ? {} : { already: one }), ...(look ? { look: look.why } : {}) };
      }),
    })),
  );
  const leftOut = [...plan.fixes.leftOut].map(numberOf);

  // What it was about, or had drawn, and isn't or hasn't now.
  for (const item of before?.own ?? []) if (left.has(item.data.outline)) item.remove();
  for (const [n, item] of before?.lines ?? []) if (!inUse.has(n)) forgetNumber(item);

  settings.cleanUp = { sizes: plan.sizes, pieces, piecesOff: before?.of.piecesOff ?? [], sizesOff: before?.of.sizesOff ?? [], leftOut };
  lastPlan = { plan, stamps: plan.layers.map((l) => linesStamp(l.layer)) };
}

const toggled = <T>(all: readonly T[], one: T): T[] => (all.includes(one) ? all.filter((o) => o !== one) : [...all, one]);

/** Ticks or unticks a piece. Like the rest here, the caller records the step, before. */
export function toggleCleanUpPiece(id: string) {
  settings.cleanUp = { ...settings.cleanUp!, piecesOff: toggled(settings.cleanUp!.piecesOff, id) };
}

/** Ticks or unticks a size, by its place in the draft's. */
export function toggleCleanUpSize(size: number) {
  settings.cleanUp = { ...settings.cleanUp!, sizesOff: toggled(settings.cleanUp!.sizesOff, size) };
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
    [...of.leftOut, ...outlines.flatMap((o) => o.lines)].every((n) => lines.has(n)) &&
    outlines.every((o) => o.state !== "drawn" || (o.line && o.found))
  );
}

/** After a pattern's opened: a draft that isn't all there (it was changed in another app, say) goes, and so does what's left of one. */
export function checkCleanUpDraft() {
  forgetCleanUp();
  const draft = drafted();
  if (!draft || !isWhole(draft)) dropDraft();
}

/**
 * Applies the draft: its outlines take the place of the lines they were drawn with, in the pieces and
 * sizes ticked, and it's gone. Sizes told apart by their dashes get a layer each first, which they need
 * once their lines are solid.
 */
export function applyCleanUp(): CleanedUp {
  const result: CleanedUp = { cleaned: [], unclosed: [], skipped: alteredPieces().map((l) => ({ piece: l.name, why: "altered" })) };
  if (!settings.cleanUp) return result;
  const styles = settings.cleanUp.sizes.flatMap((s) => (s.style ? [s.style] : []));
  // This changes the draft's sizes to the layers (layersForStyleSizes).
  if (styles.length > 0) giveStyleSizesLayers(styles);
  const { of, pieces, lines } = drafted()!;
  const { sizes, sizesOff, piecesOff } = of;
  const wanted = (size: number) => sizes.length === 0 || !sizesOff.includes(size);
  const idsOf = (numbers: readonly number[]) => numbers.flatMap((n) => (lines.has(n) ? [String(lines.get(n)!.id)] : []));
  const leftOut = new Set(idsOf(of.leftOut));
  // One that hasn't been edited goes in just as it was found, with all its points.
  const newLine = ({ line, found, unedited }: DraftedOutline) => copyOf(found && isUnedited(line!, unedited!) ? found : line!);
  const copyOf = (path: paper.Path) => {
    const copy = path.clone({ insert: false }) as paper.Path;
    copy.set({ visible: true, locked: false });
    return copy;
  };
  const layers = [...new Set(pieces.map((p) => p.layer))].map((layer) => ({
    layer,
    leftOut,
    items: outlinesToClean(layer, sizes).items,
    pieces: pieces
      .filter((p) => p.layer === layer)
      .map((p) => ({
        name: p.name,
        ticked: !piecesOff.includes(p.id),
        unclosed: p.unclosed,
        outlines: p.outlines.map((o) => ({
          size: o.size,
          strokeIds: idsOf(o.lines),
          clean: o.state === "drawn" && wanted(o.size) && !piecesOff.includes(p.id) ? { path: newLine(o), found: copyOf(o.found ?? o.line!), gaps: o.gaps.map((g) => g.length) } : null,
          already: o.state === "already" ? o.line : null,
          attached: o.state === "attached",
        })),
      })),
  }));
  dropDraft();
  for (const layer of layers) cleanLayer(layer, sizes, wanted, result);
  if (result.cleaned.length > 0) addOriginalLinesLayer();
  showPatternLayers();
  return result;
}
