import { paperScope, settings, setActiveTracePath, snapshotProject } from "./state";
import { t } from "@/lib/i18n";
import { repairFillRules } from "./fill-rule";

/**
 * A step: the settings as they were. The pattern itself (paper.js's JSON, megabytes for a big
 * pattern) is kept as the string it already is, apart from the rest, so recording and comparing
 * steps doesn't copy or re-read it.
 */
interface HistoryEntry {
  paperJSON: string | undefined;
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

function purgeHelperAndBackgroundItems() {
  if (!paperScope || !paperScope.project) return;
  const bgLayers = paperScope.project.layers.filter(l => l.name === 'Background');
  bgLayers.forEach(l => l.remove());
  const staleHelpers = paperScope.project.getItems({
    match: (i: paper.Item) => i.name === 'fabricBoundary' || !!i.data?.isHelper
  });
  staleHelpers.forEach(i => i.remove());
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
const PATTERN_KEYS = ["paperJSON", "guidelines", "hiddenPieceNames", "fabrics", "groups", "measurementSizes", "styleSizes"];
const KEPT_ON_RESTORE = ["zoom", "panX", "panY", "showFabrics"];

/** paper.js's exported JSON without the on-screen helpers (handles, guideline overlays) or what's
 * selected: neither is part of the pattern. Items are ["ClassName", { ...props, children }]. */
function withoutHelpers(node: unknown): unknown {
  if (Array.isArray(node)) {
    if (node.length === 2 && typeof node[0] === "string" && node[1] && typeof node[1] === "object" && !Array.isArray(node[1])) {
      const props = { ...(node[1] as Record<string, unknown>) };
      delete props.selected;
      delete props.fullySelected;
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
 * The pattern's JSON without helpers or what's selected, as withoutHelpers gives it. Parsing and
 * writing out a big pattern again is slow, and saving a step leaves its helpers out already
 * (snapshotProject): then only what's selected is taken out, from the text. paper.js writes its
 * JSON with JSON.stringify, so it's the same text; and in it `"selected":` is only ever a key
 * (in a string its quotes would be escaped), of an item, as nothing's data has one.
 */
export function patternText(paper: string): string {
  if (!paper.includes('"isHelper":true')) {
    return paper
      .replace(/,"(?:selected|fullySelected)":(?:true|false)/g, "")
      .replace(/\{"(?:selected|fullySelected)":(?:true|false),?/g, "{");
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
  return {
    paperJSON: typeof paperJSON === "string" ? paperJSON : undefined,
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

/** The step's pattern without helpers or selection, as a fingerprint. Slow for a big pattern, so kept. */
function patternKey(entry: HistoryEntry): string {
  if (entry.key !== undefined) return entry.key;
  const paper = entry.paperJSON;
  if (paper === undefined) return (entry.key = "");
  if (lastCompared && lastCompared.paperJSON === paper) return (entry.key = lastCompared.key);
  const key = fingerprint(patternText(paper));
  lastCompared = { paperJSON: paper, key };
  return (entry.key = key);
}

/** Whether two steps hold the same pattern (the tools' settings and the view aside). */
export function samePattern(a: HistoryEntry, b: HistoryEntry): boolean {
  if (a.patternRest !== b.patternRest) return false;
  // The usual case when nothing changed: the very same text, with nothing to work out.
  if (a.paperJSON === b.paperJSON) return true;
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
  if (a.paperJSON !== b.paperJSON && patternKey(a) !== patternKey(b)) return false;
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

/** Lets go of the oldest steps past the limits. */
function trimHistory() {
  while (historyStack.length > historyLimits.maxSteps) historyStack.shift();
  // A pattern unchanged from one step to the next is the same text, counted once.
  const kept = new Map<string, number>();
  for (const entry of historyStack) if (entry.paperJSON) kept.set(entry.paperJSON, (kept.get(entry.paperJSON) ?? 0) + 1);
  let total = 0;
  for (const text of kept.keys()) total += text.length;
  while (total > historyLimits.chars && historyStack.length > historyLimits.minSteps) {
    const text = historyStack.shift()!.paperJSON;
    if (!text) continue;
    const left = kept.get(text)! - 1;
    if (left === 0) {
      kept.delete(text);
      total -= text.length;
    } else kept.set(text, left);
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
  if (historyIndex < 0) return false;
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

function restoreFromSnapshot(entry: HistoryEntry) {
  const snapshot = JSON.parse(entry.rest);
  if (entry.paperJSON !== undefined) snapshot.paperJSON = entry.paperJSON;
  for (const k of KEPT_ON_RESTORE) delete snapshot[k];
  Object.assign(settings, snapshot);
  // A line being drawn was in the pattern that's replaced: start the next one afresh.
  setActiveTracePath(null);
  settings.currentTracePoints = [];
  if (settings.paperJSON && paperScope) {
    paperScope.project.clear();
    paperScope.project.importJSON(settings.paperJSON);
    // Steps saved before fill rules were repaired on the way in.
    repairFillRules(paperScope.project);
    purgeHelperAndBackgroundItems();
    for (const l of paperScope.project.layers) {
      if (hooks.isLayerVisible) l.visible = hooks.isLayerVisible(l);
    }
  }
  hooks.onRestored?.();
  hooks.onPostRestore?.();
  hooks.saveSettings?.();
  hooks.onChange?.();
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
