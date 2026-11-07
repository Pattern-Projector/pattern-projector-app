import { paperScope, settings, setActiveTracePath } from "./state";
import type paper from "paper";

export interface HistoryEntry {
  stateStr: string;
  label: string;
}

export interface HistoryHooks {
  onPreSnapshot?: () => void;
  onPostRestore?: () => void;
  saveSettings?: () => void;
  isLayerLocked?: (layer: paper.Layer | null | undefined) => boolean;
  isLayerVisible?: (layer: paper.Layer | null | undefined) => boolean;
}

let historyStack: HistoryEntry[] = [];
let historyIndex = -1;
let hooks: HistoryHooks = {};

export function setHistoryHooks(newHooks: HistoryHooks) {
  hooks = { ...hooks, ...newHooks };
}

export function purgeHelperAndBackgroundItems() {
  if (!paperScope || !paperScope.project) return;
  const bgLayers = paperScope.project.layers.filter(l => l.name === 'Background');
  bgLayers.forEach(l => l.remove());
  const staleHelpers = paperScope.project.getItems({
    match: (i: paper.Item) => i.name === 'fabricBoundary' || !!i.data?.isHelper
  });
  staleHelpers.forEach(i => i.remove());
}

export function getDefaultActionLabel(tool: string): string {
  switch (tool) {
    case "select": return "Moved";
    case "node": return "Moved points";
    case "trace": return settings.traceIsGrainline ? "Added a grainline" : "Drew a line";
    case "rectangle": return "Drew a rectangle";
    case "notch": return "Added a notch";
    case "guideline": return "Drew a guideline";
    case "text": return "Added text";
    case "stamp": return "Added a symbol";
    case "seam_allowance": return "Added seam allowance";
    case "duplicate": return settings.duplicateMode === "linked_mirror" ? "Mirrored a piece" : settings.duplicateMode === "unfold" || settings.duplicateMode === "mirror_line" ? "Unfolded a piece" : "Copied a piece";
    case "alter": return "Altered";
    case "layout": return "Laid out on fabric";
    default: return "Changed";
  }
}

/** What the history is about: the pattern, not the tools' settings or the view. A change to
 * anything else alone isn't a step, and going back keeps where the view is. */
const PATTERN_KEYS = ["paperJSON", "guidelines", "hiddenLayerNames", "fabricDimensions", "groups"];
const KEPT_ON_RESTORE = ["zoom", "panX", "panY"];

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

function patternKey(stateStr: string): string {
  try {
    const obj = JSON.parse(stateStr);
    const key: Record<string, unknown> = {};
    for (const k of PATTERN_KEYS) key[k] = obj[k];
    if (typeof key.paperJSON === "string") {
      try {
        key.paperJSON = withoutHelpers(JSON.parse(key.paperJSON));
      } catch {}
    }
    return JSON.stringify(key);
  } catch {
    return stateStr;
  }
}

/** The label of a change that's been started (pushHistory, called before most changes) but not
 * yet recorded. */
let pendingLabel: string | null = null;

function append(stateStr: string, label: string): boolean {
  const top = historyStack[historyIndex];
  if (historyIndex >= 0 && top && patternKey(top.stateStr) === patternKey(stateStr)) return false;
  historyStack = historyStack.slice(0, historyIndex + 1);
  historyStack.push({ stateStr, label });
  if (historyStack.length > 50) historyStack.shift();
  historyIndex = historyStack.length - 1;
  return true;
}

/**
 * Records the pattern as it is now. Called before a change (the gestures), it records what came
 * before (when that's not recorded yet) and keeps the label for the change, which commitHistory
 * then records; called after one, it records the change.
 */
export function pushHistory(actionLabel?: string) {
  hooks.onPreSnapshot?.();
  if (paperScope && paperScope.project) {
    const activeLayer = paperScope.project.activeLayer;
    if (activeLayer && activeLayer.name !== 'Background') {
      settings.activeLayerName = activeLayer.name;
    }
    const bgLayers = paperScope.project.layers.filter(l => l.name === 'Background');
    bgLayers.forEach(l => l.remove());
    settings.paperJSON = paperScope.project.exportJSON({ asString: true });
    bgLayers.forEach(l => {
      paperScope!.project.insertLayer(0, l);
    });
  }

  const label = actionLabel || pendingLabel || getDefaultActionLabel(settings.activeTool);
  if (append(JSON.stringify(settings), label)) pendingLabel = null;
  pendingLabel = actionLabel || getDefaultActionLabel(settings.activeTool);

  hooks.onPostRestore?.();
  hooks.saveSettings?.();
}

/**
 * Records a change made since the last pushHistory, from the settings as last saved (saveSettings
 * keeps the pattern in them). Called when the toolbar and drawer are redrawn, and before going
 * back or forward.
 */
export function commitHistory(): boolean {
  if (historyIndex < 0) return false;
  const added = append(JSON.stringify(settings), pendingLabel || getDefaultActionLabel(settings.activeTool));
  // Either way the gesture's over: a label kept for a change that never came is dropped.
  pendingLabel = null;
  return added;
}

/** Names the change about to be made, for one that's recorded later (an alteration, when applied). */
export function setPendingHistoryLabel(label: string) {
  pendingLabel = label;
}

function restoreFromSnapshot(snapshotStr: string) {
  const snapshot = JSON.parse(snapshotStr);
  for (const k of KEPT_ON_RESTORE) delete snapshot[k];
  Object.assign(settings, snapshot);
  // A line being drawn was in the pattern that's replaced: start the next one afresh.
  setActiveTracePath(null);
  settings.currentTracePoints = [];
  if (settings.paperJSON && paperScope) {
    paperScope.project.clear();
    paperScope.project.importJSON(settings.paperJSON);
    purgeHelperAndBackgroundItems();
    for (const l of paperScope.project.layers) {
      if (hooks.isLayerLocked) l.locked = hooks.isLayerLocked(l);
      if (hooks.isLayerVisible) l.visible = hooks.isLayerVisible(l);
    }
  }
  hooks.onPostRestore?.();
  hooks.saveSettings?.();
}

export function undo(): boolean {
  commitHistory();
  pendingLabel = null;
  if (historyIndex > 0) {
    historyIndex--;
    restoreFromSnapshot(historyStack[historyIndex].stateStr);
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
    restoreFromSnapshot(historyStack[historyIndex].stateStr);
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
  restoreFromSnapshot(historyStack[historyIndex].stateStr);
  return true;
}

export function resetHistory(initialLabel = "Initial") {
  pendingLabel = null;
  historyStack = [{ stateStr: JSON.stringify(settings), label: initialLabel }];
  historyIndex = 0;
}

export function getHistoryList(): { label: string; index: number; isCurrent: boolean }[] {
  return historyStack.map((item, idx) => ({
    label: item.label,
    index: idx,
    isCurrent: idx === historyIndex
  }));
}
