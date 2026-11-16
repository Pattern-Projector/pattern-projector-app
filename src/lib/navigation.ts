import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { isRasterImageName } from "@/lib/file-utils";
import { askToExtend } from "@/views/load/extend-prompt";
import { getSessionCalibration } from "@/lib/calibration-session";

/** The two things you do with an open pattern, switched with the rail's toggle. */
export type PatternMode = "edit" | "project";

/** The edit view saves the pattern before projecting, so the projection has the change. */
let beforeLeavingEdit: (() => Promise<boolean>) | null = null;

export function setBeforeLeavingEdit(fn: (() => Promise<boolean>) | null) {
  beforeLeavingEdit = fn;
}

/**
 * Opens the current pattern to edit or project it. The first Project of a session starts with
 * calibration (and the suggestion of extended mode); after that it goes straight to projecting.
 * From the library it's a new history entry; switching modes (`replace`) isn't, so Back from
 * either mode goes back to the library.
 */
export async function openPatternMode(mode: PatternMode, options: { replace?: boolean } = {}) {
  if (state.view === "edit" && mode !== "edit" && beforeLeavingEdit) {
    if (!(await beforeLeavingEdit())) return;
  }
  let target: "edit" | "project" | "import" = mode;
  if (mode === "project") {
    // A photo is calibrated in its own import.
    if (isRasterImageName(state.currentFileName)) {
      target = "import";
    } else {
      const checked = !!getSessionCalibration();
      if (!checked) await askToExtend();
      Engine.settings.isCalibrating = !checked;
    }
  }
  if (options.replace) state.replaceView(target);
  else state.view = target;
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
