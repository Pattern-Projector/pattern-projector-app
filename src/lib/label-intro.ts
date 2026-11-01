import { state } from "@/state";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { STORAGE_KEYS } from "@/lib/storage-keys";

/**
 * New users see button labels for their first few sessions in the project view, where the
 * tools are icon-only once learned. After that the labels turn off, with a one-time note on how
 * to bring them back. Anyone who sets "Show Button Labels" themselves skips all of this.
 */
export const LABEL_INTRO_SESSIONS = 3;

let countedThisLoad = false;

function readCount(): number {
  try {
    return parseInt(localStorage.getItem(STORAGE_KEYS.LABEL_INTRO_SESSIONS) || "0", 10) || 0;
  } catch {
    return 0;
  }
}

/** Call when the project view opens; counts at most once per app load. */
export function noteProjectSession() {
  if (countedThisLoad || !state.isLabelIntroActive) return;
  countedThisLoad = true;
  const count = readCount() + 1;
  try {
    localStorage.setItem(STORAGE_KEYS.LABEL_INTRO_SESSIONS, String(count));
  } catch {}
  if (count <= LABEL_INTRO_SESSIONS) return;

  try {
    localStorage.setItem(STORAGE_KEYS.LABEL_INTRO_DONE, "true");
  } catch {}
  state.endLabelIntro();
  showToast(t("Core.labelsHiddenToast"), 5000);
}

/** Starts counting project sessions for the new-user labels. */
export function initLabelIntro() {
  if (state.view === "project") noteProjectSession();
  state.onViewChange((view) => {
    if (view === "project") noteProjectSession();
  });
}

/** Test helper. */
export function resetLabelIntroForTests() {
  countedThisLoad = false;
}
