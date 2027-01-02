import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { getSessionCalibration } from "@/lib/calibration-session";
import { STORAGE_KEYS } from "@/lib/storage-keys";

/** The two things you do with an open pattern, switched with the rail's toggle. */
export type PatternMode = "edit" | "project";

/** The edit view saves the pattern before projecting, so the projection has the change. */
let beforeLeavingEdit: (() => Promise<boolean>) | null = null;
type PendingEditTool = "trace" | "split";
let pendingEditTool: PendingEditTool | null = null;
let pendingImportTarget: PatternMode | null = null;

function readLastModeMap(): Record<string, PatternMode> {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PATTERN_LAST_MODE);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function getPatternLastMode(projectId: string | null | undefined): PatternMode {
  if (!projectId) return "project";
  const mode = readLastModeMap()[projectId];
  return mode === "edit" || mode === "project" ? mode : "project";
}

export function setPatternLastMode(projectId: string | null | undefined, mode: PatternMode) {
  if (!projectId) return;
  try {
    const map = readLastModeMap();
    map[projectId] = mode;
    localStorage.setItem(STORAGE_KEYS.PATTERN_LAST_MODE, JSON.stringify(map));
  } catch {}
}

/**
 * Where a pattern opens when nobody chose: photos need tracing, so they open in Edit; everything
 * else is ready to project.
 */
export function defaultOpenMode(fileName: string | undefined | null): PatternMode {
  return fileName && /\.(png|jpe?g|gif)$/i.test(fileName) ? "edit" : "project";
}

export function setPendingImportTarget(mode: PatternMode | null) {
  pendingImportTarget = mode;
}

export function peekPendingImportTarget(): PatternMode | null {
  return pendingImportTarget;
}

export function consumePendingImportTarget(): PatternMode | null {
  const target = pendingImportTarget;
  pendingImportTarget = null;
  return target;
}

export function setBeforeLeavingEdit(fn: (() => Promise<boolean>) | null) {
  beforeLeavingEdit = fn;
}

/** Returns and clears the initial tool requested when opening Edit from Import (e.g. "Trace pieces" or "Edit pieces"). */
export function consumePendingEditTool(): PendingEditTool | null {
  const tool = pendingEditTool;
  pendingEditTool = null;
  return tool;
}

/**
 * Opens the current pattern to edit or project it. The first Project after opening a pattern starts
 * with calibration; after that, switching modes goes straight to projecting.
 * From the library it's a new history entry; switching modes (`replace`) isn't, so Back from
 * either mode goes back to the library.
 */
export async function openPatternMode(mode: PatternMode, options: { replace?: boolean; tool?: PendingEditTool } = {}) {
  if (state.view === "edit" && mode !== "edit" && beforeLeavingEdit) {
    if (!(await beforeLeavingEdit())) return;
  }
  pendingEditTool = mode === "edit" ? (options.tool ?? null) : null;
  if (mode === "project") {
    const switching = state.view === "edit" || state.view === "project";
    Engine.settings.isCalibrating = !switching || !getSessionCalibration();
  }
  if (state.currentProjectId) {
    setPatternLastMode(state.currentProjectId, mode);
  }
  if (options.replace) state.replaceView(mode);
  else state.view = mode;
}

/** Closes the open pattern and goes back to the library. */
export function closePattern() {
  if (state.view === "load") return;
  // A view that has to ask first (unsaved changes) asks once, here. Going back through the history
  // as well would ask a second time, and the answer would be needed twice.
  if (state.onNavigateRequest) {
    state.onNavigateRequest("load", () => {
      state.onNavigateRequest = null;
      closePattern();
    });
    return;
  }
  if (history.state?.fromLoad && history.length > 1) {
    // Back normally lands on the library. If it lands somewhere else (an entry left over from
    // before a reload), or doesn't arrive, go there directly, but not later: by then the person
    // may already have opened another pattern.
    let wentBack = false;
    const onBack = () => {
      wentBack = true;
      if (state.view !== "load") state.replaceView("load");
    };
    window.addEventListener("popstate", onBack, { once: true });
    history.back();
    setTimeout(() => {
      window.removeEventListener("popstate", onBack);
      if (!wentBack && state.view !== "load") state.replaceView("load");
    }, 100);
  } else {
    state.replaceView("load");
  }
}
