import paper from "paper";
import { exportPatternJSON, isLayoutCopy, notePatternSnap, paperScope, patternSnapOf, settings, setActiveTracePath, snapshotProject, whereDiffers } from "./state";
import { assemble, restorePattern, sameSnaps, snapStrings, type PatternSnap } from "./pattern-snapshot";
import { t } from "@/lib/i18n";
import { repairFillRules } from "./fill-rule";
import { showPatternLayers } from "./layers";

/**
 * A step: the settings as they were. The pattern itself (paper.js's JSON, megabytes for a big
 * pattern) is kept apart from the rest, in parts (pattern-snapshot.ts) that steps share where it
 * didn't change, so recording and comparing steps doesn't copy or re-read it.
 */
interface HistoryEntry {
  /** The pattern as one string, when it isn't kept in parts. */
  paperJSON: string | undefined;
  /** The pattern in parts. */
  snap?: PatternSnap;
  /** The settings without the pattern, as JSON. */
  rest: string;
  /** The settings that are part of the pattern (PATTERN_KEYS, without the pattern), as JSON. */
  patternRest: string;
  /** A hash of the pattern without helpers or selection (see patternKey), worked out when first
   * compared: the pattern itself again would double what each step keeps. */
  key?: string;
  label: string;
}

interface HistoryHooks {
  onPreSnapshot?: () => void;
  onPostRestore?: () => void;
  /** After going back or forward to another state (not after recording one). */
  onRestored?: () => void;
  /** After a finished change is recorded. */
  onCommitted?: () => void;
  saveSettings?: (alreadySnapshotted?: boolean) => void;
  isLayerVisible?: (layer: paper.Layer | null | undefined) => boolean;
  onChange?: () => void;
  /** Whether an alteration is open: its working copy isn't part of the pattern yet, so a redraw
   * mustn't record it as a step (Undo after Cancel would bring it back). */
  isAlterationOpen?: () => boolean;
}

let historyStack: HistoryEntry[] = [];
let historyIndex = -1;
let hooks: HistoryHooks = {};

/** Changes whenever a step is recorded, undone or redone: what's worked out from the pattern can be kept until it does. */
export function historyStamp(): string {
  return `${historyIndex}:${historyStack.length}`;
}

export function setHistoryHooks(newHooks: HistoryHooks) {
  hooks = { ...hooks, ...newHooks };
}

/**
 * Takes out the background and the helpers: a pattern read in whole may have old ones in it. With
 * `keepBackground`, the background layer stays as it is (nothing was read into it), but for the
 * copies laid out on the fabrics: they're made again from the step's settings (and, left, would
 * say they're where they were before going back). The helpers in the pattern's layers go.
 */
function purgeHelperAndBackgroundItems(keepBackground = false) {
  if (!paperScope || !paperScope.project) return;
  const bgLayers = paperScope.project.layers.filter(l => l.name === 'Background');
  if (!keepBackground) bgLayers.forEach(l => l.remove());
  const inBackground = (i: paper.Item) => i.layer?.name === 'Background';
  const stale = paperScope.project.getItems({
    match: (i: paper.Item) =>
      keepBackground && inBackground(i)
        ? isLayoutCopy(i)
        : i.name === 'fabricBoundary' || !!i.data?.isHelper,
  });
  stale.forEach(i => i.remove());
}

function getDefaultActionLabel(tool: string): string {
  switch (tool) {
    case "select": return t("Edit.historyMoved");
    case "trace": return t("Edit.historyDrewLine");
    case "node": return t("Edit.historyMovedPoints");
    case "rectangle": return t("Edit.historyDrewRect");
    case "notch": return t("Edit.historyAddNotch");
    case "guideline": return t("Edit.historyDrewGuideline");
    case "text": return t("Edit.historyAddText");
    case "stamp": return t("Edit.historyAddStamp");
    case "seam_allowance": return t("Edit.historyAddSeam");
    case "alter": return t("Edit.historyAltered");
    case "layout": return t("Edit.historyLaidOut");
    default: return t("Edit.historyChanged");
  }
}

/** What the history is about: the pattern, not the tools' settings or the view. A change to
 * anything else alone isn't a step, and going back keeps where the view is. */
const PATTERN_KEYS = ["paperJSON", "guidelines", "hiddenPieceNames", "pieceOrder", "fabrics", "groups", "measurementSizes", "styleSizes", "cleanUp"];
const KEPT_ON_RESTORE = ["zoom", "panX", "panY", "showFabrics", "lineLengths", "keepMeasurements", "measureUnit"];

/** paper.js's exported JSON without the on-screen helpers (handles, guideline overlays), what's
 * selected or what's hidden with its layer: none is a change to the pattern (a hidden piece is, and
 * is kept by name, in hiddenPieceNames). Items are ["ClassName", { ...props, children }]. */
function withoutHelpers(node: unknown): unknown {
  if (Array.isArray(node)) {
    if (node.length === 2 && typeof node[0] === "string" && node[1] && typeof node[1] === "object" && !Array.isArray(node[1])) {
      const props = { ...(node[1] as Record<string, unknown>) };
      delete props.selected;
      delete props.fullySelected;
      delete props.visible;
      if (Array.isArray(props.children)) {
        props.children = (props.children as unknown[])
          .filter((c) => !(Array.isArray(c) && (c[1] as any)?.data?.isHelper))
          .map(withoutHelpers);
      }
      return [node[0], props];
    }
    return node.map(withoutHelpers);
  }
  return node;
}

/**
 * The pattern's JSON without helpers, what's selected or what's hidden, as withoutHelpers gives it. Parsing and
 * writing out a big pattern again is slow, and saving a step leaves its helpers out already
 * (snapshotProject): then only the rest is taken out, from the text. paper.js writes its
 * JSON with JSON.stringify, so it's the same text; and in it `"selected":` and `"visible":` are only ever
 * keys (in a string their quotes would be escaped), of an item, as nothing's data has one.
 */
export function patternText(paper: string): string {
  if (!paper.includes('"isHelper":true')) {
    return paper
      .replace(/,"(?:selected|fullySelected|visible)":(?:true|false)/g, "")
      .replace(/\{"(?:selected|fullySelected|visible)":(?:true|false),?/g, "{");
  }
  try {
    return JSON.stringify(withoutHelpers(JSON.parse(paper)));
  } catch {
    return paper;
  }
}

/** The settings as they are now, as a step. */
export function capture(label: string): HistoryEntry {
  const { paperJSON, ...rest } = settings as unknown as Record<string, unknown>;
  const patternRest: Record<string, unknown> = {};
  for (const k of PATTERN_KEYS) if (k !== "paperJSON") patternRest[k] = rest[k];
  const json = typeof paperJSON === "string" ? paperJSON : undefined;
  const snap = patternSnapOf(json);
  return {
    paperJSON: snap ? undefined : json,
    snap,
    rest: JSON.stringify(rest),
    patternRest: JSON.stringify(patternRest),
    label,
  };
}

/** The last pattern compared that wasn't recorded, so comparing it again costs nothing. */
let lastCompared: { paperJSON: string; key: string } | null = null;

/** A 53-bit hash of a text (cyrb53), from a seed. */
function hash53(text: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Stands for a text: its length and two hashes of it. Two patterns that differ won't share one. */
const fingerprint = (text: string) => `${text.length}:${hash53(text, 1)}:${hash53(text, 2)}`;

/** The step's pattern as one string. */
function patternOf(entry: HistoryEntry): string | undefined {
  return entry.snap ? assemble(entry.snap) : entry.paperJSON;
}

/** The step's pattern without helpers or selection, as a fingerprint. Slow for a big pattern, so kept. */
function patternKey(entry: HistoryEntry): string {
  if (entry.key !== undefined) return entry.key;
  const paper = patternOf(entry);
  if (paper === undefined) return (entry.key = "");
  if (lastCompared && lastCompared.paperJSON === paper) return (entry.key = lastCompared.key);
  const key = fingerprint(patternText(paper));
  lastCompared = { paperJSON: paper, key };
  return (entry.key = key);
}

/** Whether two steps hold the same pattern (the tools' settings and the view aside). */
export function samePattern(a: HistoryEntry, b: HistoryEntry): boolean {
  return a.patternRest === b.patternRest && samePaper(a, b);
}

/** Whether two steps' patterns are the same, helpers and what's selected aside. */
function samePaper(a: HistoryEntry, b: HistoryEntry): boolean {
  // Kept in parts: only the parts that aren't the very same are looked at.
  if (a.snap && b.snap) return sameSnaps(a.snap, b.snap, patternText);
  // The usual case when nothing changed: the very same text, with nothing to work out.
  if (!a.snap && !b.snap && a.paperJSON === b.paperJSON) return true;
  return patternKey(a) === patternKey(b);
}

/** The label of a change that's been started (pushHistory, called before most changes) but not
 * yet recorded. */
let pendingLabel: string | null = null;

/**
 * Whether two steps differ only in what laying out notes for itself: where a piece lies on a fabric
 * (`origins`, which follows the pattern), and where the copies of a piece go when the piece had
 * none noted before (new pieces, or copies shown for the first time). Moving a copy changes one
 * already noted, and is a step.
 */
function onlyLayoutNotes(a: HistoryEntry, b: HistoryEntry): boolean {
  if (!samePaper(a, b)) return false;
  let before: Record<string, unknown>;
  let after: Record<string, unknown>;
  try {
    before = JSON.parse(a.patternRest);
    after = JSON.parse(b.patternRest);
  } catch {
    return false;
  }
  for (const k of Object.keys({ ...before, ...after })) {
    if (k !== "fabrics" && JSON.stringify(before[k]) !== JSON.stringify(after[k])) return false;
  }
  type Noted = { id?: string; placements?: Record<string, unknown>; origins?: unknown };
  const was = (before.fabrics ?? []) as Noted[];
  const now = (after.fabrics ?? []) as Noted[];
  if (was.length !== now.length) return false;
  const withoutNotes = (f: Noted) => JSON.stringify(f, (k, v) => (k === "placements" || k === "origins" ? undefined : v));
  return was.every((f, i) => {
    if (withoutNotes(f) !== withoutNotes(now[i])) return false;
    return Object.entries(f.placements ?? {}).every(([name, at]) => JSON.stringify(now[i].placements?.[name]) === JSON.stringify(at));
  });
}

function append(label: string): boolean {
  const next = capture(label);
  const top = historyStack[historyIndex];
  if (historyIndex >= 0 && top && samePattern(top, next)) return false;
  // Laying out's own notes go with the step they follow from (a piece split, say), not
  // in a step of their own that Undo would take back with nothing to see.
  if (historyIndex >= 0 && top && onlyLayoutNotes(top, next)) {
    historyStack[historyIndex] = { ...next, label: top.label };
    hooks.onChange?.();
    return false;
  }
  historyStack = historyStack.slice(0, historyIndex + 1);
  historyStack.push(next);
  trimHistory();
  historyIndex = historyStack.length - 1;
  hooks.onChange?.();
  return true;
}

/**
 * How much history is kept. Each step keeps the whole pattern, so a big pattern's steps soon add up
 * to more memory than a phone or tablet gives a page: past `chars` (of the patterns' text, about a
 * byte each) the oldest steps go, but never below `minSteps`, and never more than `maxSteps`.
 */
export const historyLimits = { maxSteps: 50, minSteps: 5, chars: 40_000_000 };

/** The strings a step keeps its pattern in. */
function* textsOf(entry: HistoryEntry): Generator<string> {
  if (entry.snap) yield* snapStrings(entry.snap);
  else if (entry.paperJSON) yield entry.paperJSON;
}

/** Lets go of the oldest steps past the limits. */
function trimHistory() {
  while (historyStack.length > historyLimits.maxSteps) historyStack.shift();
  // What's unchanged from one step to the next (a pattern, or a part of one) is the same text,
  // counted once.
  const kept = new Map<string, number>();
  for (const entry of historyStack) for (const text of textsOf(entry)) kept.set(text, (kept.get(text) ?? 0) + 1);
  let total = 0;
  for (const text of kept.keys()) total += text.length;
  while (total > historyLimits.chars && historyStack.length > historyLimits.minSteps) {
    for (const text of textsOf(historyStack.shift()!)) {
      const left = kept.get(text)! - 1;
      if (left === 0) {
        kept.delete(text);
        total -= text.length;
      } else kept.set(text, left);
    }
  }
}

/** A change that isn't a step (a layer shown or hidden): the pattern still needs saving. */
export function markChanged() {
  hooks.onChange?.();
}

/**
 * Records the pattern as it is now. Called before a change (the gestures), it records what came
 * before (when that's not recorded yet) and keeps the label for the change, which commitHistory
 * then records; called after one, it records the change.
 */
export function pushHistory(actionLabel?: string) {
  hooks.onPreSnapshot?.();
  snapshotProject();

  const label = actionLabel || pendingLabel || getDefaultActionLabel(settings.activeTool);
  if (append(label)) pendingLabel = null;
  pendingLabel = actionLabel || getDefaultActionLabel(settings.activeTool);

  hooks.onPostRestore?.();
  hooks.saveSettings?.(true);
}

/**
 * Records a change made since the last pushHistory, from the settings as last saved (saveSettings
 * keeps the pattern in them). Called when the toolbar and drawer are redrawn, and before going
 * back or forward.
 */
export function commitHistory(): boolean {
  if (historyIndex < 0 || hooks.isAlterationOpen?.()) return false;
  const added = append(pendingLabel || getDefaultActionLabel(settings.activeTool));
  // Either way the gesture's over: a label kept for a change that never came is dropped.
  pendingLabel = null;
  if (added) hooks.onCommitted?.();
  return added;
}

/** Names the change about to be made, for one that's recorded later (an alteration, when applied). */
export function setPendingHistoryLabel(label: string) {
  pendingLabel = label;
}

const pieceNames = () => new Set(paperScope?.project?.layers.map((l) => l.name) ?? []);

function restoreFromSnapshot(entry: HistoryEntry) {
  const snapshot = JSON.parse(entry.rest);
  for (const k of KEPT_ON_RESTORE) delete snapshot[k];
  // Which layers show isn't part of a step: those there before and after stay as they are.
  const shown = new Map((settings.patternLayers ?? []).map((l) => [l.id, l.visible]));
  // Nor is the tool, in a clean-up: its list and its points each need theirs.
  const tool = settings.cleanUp ? settings.activeTool : "select";
  // The same for what each piece shows for itself.
  const { pieceLayers: shownOnPieces } = settings;
  const piecesBefore = pieceNames();
  Object.assign(settings, snapshot);
  if (settings.cleanUp) settings.activeTool = tool;
  for (const l of settings.patternLayers ?? []) l.visible = shown.get(l.id) ?? l.visible;
  // A line being drawn was in the pattern that's replaced: start the next one afresh.
  setActiveTracePath(null);
  settings.currentTracePoints = [];
  if (!(entry.snap && restoreParts(entry.snap))) {
    const json = patternOf(entry);
    if (json !== undefined) settings.paperJSON = json;
    if (settings.paperJSON) importPatternJSON(settings.paperJSON);
  }
  // A piece that's back (or has its old name back) shows what it did then, and so does a layer that's back.
  const shownThen = settings.pieceLayers;
  const layersNow = new Set((settings.patternLayers ?? []).map((l) => l.id));
  settings.pieceLayers = {};
  for (const name of pieceNames()) {
    const then = Object.entries(shownThen[name] ?? {});
    const own = piecesBefore.has(name) ? [...then.filter(([id]) => !shown.has(id)), ...Object.entries(shownOnPieces[name] ?? {})] : then;
    const kept = own.filter(([id]) => layersNow.has(id));
    if (kept.length > 0) settings.pieceLayers[name] = Object.fromEntries(kept);
  }
  showPatternLayers();
  // The piece that was being worked on then.
  paperScope?.project.layers.find((l) => l.name === settings.activeLayerName && l.name !== "Background")?.activate();
  hooks.onRestored?.();
  hooks.onPostRestore?.();
  hooks.saveSettings?.();
  hooks.onChange?.();
}

/** In tests, each pattern put back in parts is checked against the pattern it's to be. */
const checkRestores = import.meta.env.MODE === "test";

/**
 * Puts a step's pattern in place of the one there, changing only the parts that differ, then
 * tidies it as importPatternJSON does. False, having changed nothing, if it can't (its pieces
 * aren't the ones there): then it's read in whole.
 */
function restoreParts(snap: PatternSnap): boolean {
  const project = paperScope?.project;
  if (!project) return false;
  const added = restorePattern(project, snap);
  if (!added) return false;
  if (checkRestores) {
    // As reading the step in whole (what Undo did before) comes to, in a project of its own.
    const whole = new paper.Project(new paper.Size(1, 1));
    whole.importJSON(assemble(snap));
    const want = patternText(whole.exportJSON({ asString: true }) as string);
    whole.remove();
    project.activate();
    const got = patternText(exportPatternJSON());
    if (want !== got) throw new Error(`The pattern put back in parts isn't the step's, ${whereDiffers(want, got)}`);
  }
  added.forEach(repairFillRules);
  // The background's as it was, so only what's changed in the pattern is drawn again.
  purgeHelperAndBackgroundItems(true);
  for (const l of project.layers) {
    if (hooks.isLayerVisible) l.visible = hooks.isLayerVisible(l);
  }
  notePatternSnap(snap);
  return true;
}

/** Puts a pattern kept as paper.js's JSON (a step's) in place of the one there, as going back to
 * that step does. */
export function importPatternJSON(json: string) {
  if (!paperScope) return;
  paperScope.project.clear();
  paperScope.project.importJSON(json);
  // Steps saved before fill rules were repaired on the way in.
  repairFillRules(paperScope.project);
  purgeHelperAndBackgroundItems();
  for (const l of paperScope.project.layers) {
    if (hooks.isLayerVisible) l.visible = hooks.isLayerVisible(l);
  }
}

export function undo(): boolean {
  commitHistory();
  pendingLabel = null;
  if (historyIndex > 0) {
    historyIndex--;
    restoreFromSnapshot(historyStack[historyIndex]);
    return true;
  }
  return false;
}

export function canUndo(): boolean {
  return historyIndex > 0;
}

export function canRedo(): boolean {
  return historyIndex < historyStack.length - 1;
}

export function redo(): boolean {
  commitHistory();
  pendingLabel = null;
  if (historyIndex < historyStack.length - 1) {
    historyIndex++;
    restoreFromSnapshot(historyStack[historyIndex]);
    return true;
  }
  return false;
}

export function goToHistoryIndex(targetIndex: number): boolean {
  commitHistory();
  pendingLabel = null;
  if (targetIndex < 0 || targetIndex >= historyStack.length || targetIndex === historyIndex) {
    return false;
  }
  historyIndex = targetIndex;
  restoreFromSnapshot(historyStack[historyIndex]);
  return true;
}

export function resetHistory(initialLabel = "Initial") {
  pendingLabel = null;
  historyStack = [capture(initialLabel)];
  lastCompared = null;
  historyIndex = 0;
}

export function getHistoryList(): { label: string; index: number; isCurrent: boolean }[] {
  return historyStack.map((item, idx) => ({
    label: item.label,
    index: idx,
    isCurrent: idx === historyIndex
  }));
}
