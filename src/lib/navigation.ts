import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { getSessionCalibration } from "@/lib/calibration-session";

/** The two things you do with an open pattern, switched with the rail's toggle. */
export type PatternMode = "edit" | "project";

/** The edit view saves the pattern before projecting, so the projection has the change. */
let beforeLeavingEdit: (() => Promise<boolean>) | null = null;
type PendingEditTool = "trace" | "split";
let pendingEditTool: PendingEditTool | null = null;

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
 * Opens the current pattern to edit or project it. The first Project of a session starts with
 * calibration; after that it goes straight to projecting.
 * From the library it's a new history entry; switching modes (`replace`) isn't, so Back from
 * either mode goes back to the library.
 */
export async function openPatternMode(mode: PatternMode, options: { replace?: boolean; tool?: PendingEditTool } = {}) {
  if (state.view === "edit" && mode !== "edit" && beforeLeavingEdit) {
    if (!(await beforeLeavingEdit())) return;
  }
  pendingEditTool = mode === "edit" ? (options.tool ?? null) : null;
  if (mode === "project") {
    const checked = !!getSessionCalibration();
    Engine.settings.isCalibrating = !checked;
  }
  if (options.replace) state.replaceView(mode);
  else state.view = mode;
}

/** Closes the open pattern and goes back to the library. */
export function closePattern() {
  if (state.view === "load") return;
  if (history.state?.fromLoad && history.length > 1) {
    history.back();
    setTimeout(() => {
      if (state.view !== "load") state.replaceView("load");
    }, 100);
  } else {
    state.replaceView("load");
  }
}
