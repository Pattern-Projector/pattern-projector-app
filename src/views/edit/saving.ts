/**
 * Keeping the edited pattern: knowing when it has changes, saving them as the person works and
 * when they leave, and the chip that says when saving has gone wrong.
 */
import { setBeforeLeavingEdit } from "@/lib/navigation";
import { state } from "@/state";
import { showToast } from "@/lib/dom";
import { t } from "@/lib/i18n";
import * as Engine from "@/views/edit/engine";
import type { EditActions } from "@/views/edit/toolbar";
import { getProject } from "@/lib/storage";
import {
  acquireProjectLock,
  getRuntimeSaveState,
  handleSaveStatusAction,
  isFileSystemAccessSupported,
  savePattern,
  type SavePatternResult,
  subscribeSaveState,
} from "@/lib/save";
import { getProjectSaveStatus, isProjectInFile, isSaveProblem } from "@/lib/save-status";
import { renderSaveStatus } from "@/components/save-status";
import { isNativePlatform } from "@/lib/native-file-picker";

let backupNudgeShownThisSession = false;
/** How long after a change it's saved, at the soonest. */
const AUTOSAVE_DELAY_MS = 2000;
/** How long the pattern's left alone before it's saved. */
const AUTOSAVE_QUIET_MS = 2000;
/** The longest a save waits for a pause. */
const AUTOSAVE_MAX_WAIT_MS = 20_000;
const NUDGE_CHANGES = 25;
const NUDGE_MS = 15 * 60 * 1000;

interface EditSaver {
  /** Something in the pattern changed. */
  markDirty(): void;
  isDirty(): boolean;
  /** Saves now, from Save (not the quiet saves as they work). */
  save(): Promise<boolean>;
  /** Shows or hides the chip for a saving problem. */
  refreshStatusChip(): Promise<void>;
  /** Stops listening and keeps what isn't saved yet. */
  destroy(): void;
}

export function createEditSaver(o: {
  fileName: string;
  container: HTMLElement;
  statusSlot: HTMLElement;
  isDestroyed: () => boolean;
  getActions: () => EditActions | undefined;
}): EditSaver {
  let fileName = o.fileName;
  const isDestroyed = o.isDestroyed;
  let isDirty = false;
  let autosaveTimer: number | null = null;
  let nativeHomeTimer: number | null = null;
  let isSaving = false;
  let saveQueued = false;
  let changesSinceFile = 0;
  /** The changes the app's own copy has (changesSinceFile when it was saved): none newer, nothing to save on leaving. */
  let keptChanges = -1;
  let firstUnsavedEditAt: number | null = null;
  /** The pattern's latest changes aren't in a file: the Save button shows its dot. */
  let notInFile = false;
  let releaseProjectLock = acquireProjectLock(state.currentProjectId);
  /** The dot on Save: there are changes that aren't in a file yet. */
  const syncSaveDot = () => {
    const show = isDirty || notInFile;
    const actions = o.getActions();
    if (actions) actions.isDirty = show;
    // Save is on the rail and in the drawer.
    [document, o.container].forEach((root) =>
      root.querySelectorAll(".btn-edit-save").forEach((btn) => btn.classList.toggle("is-dirty", show)),
    );
  };

  /** Shown only when saving has gone wrong. Otherwise the dot on Save says enough. */
  const refreshSaveStatusChip = async () => {
    if (isDestroyed()) return;
    const projectId = state.currentProjectId;
    const record = projectId ? await getProject(projectId) : undefined;
    if (isDestroyed()) return;
    notInFile = !isProjectInFile(record);
    syncSaveDot();
    const rt = getRuntimeSaveState(projectId);
    const status = getProjectSaveStatus({
      record: record ?? { name: state.currentFileName || "pattern.svg", revision: 1 },
      permission: rt.permission,
      isSaving: rt.isSaving,
      workingCopyFailed: rt.workingCopyFailed,
      homeWriteFailed: rt.homeWriteFailed,
      fileChangedOutside: rt.fileChangedOutside,
      supportsFilePicker: isFileSystemAccessSupported() && (typeof navigator === "undefined" || !navigator.webdriver),
    });
    if (!isSaveProblem(status.kind)) {
      o.statusSlot.replaceChildren();
      return;
    }
    o.statusSlot.replaceChildren(
      renderSaveStatus({
        status,
        variant: "chip",
        onAction: async (action) => {
          if (!state.currentProjectId) return;
          const projectId = state.currentProjectId;
          const svg = Engine.exportSVG();
          const res = await handleSaveStatusAction(projectId, action, svg || undefined);
          if (svg && isOpenCopy(res, projectId)) await useSaved(res, svg);
          if (res.fileSaved) markClean();
          void refreshSaveStatusChip();
        },
      }),
    );
  };

  const unsubscribeSaveState = subscribeSaveState(() => {
    void refreshSaveStatusChip();
  });

  const updateDirtyIndicator = () => {
    syncSaveDot();
    void refreshSaveStatusChip();
  };

  const markClean = () => {
    isDirty = false;
    changesSinceFile = 0;
    keptChanges = -1;
    firstUnsavedEditAt = null;
    waitingSince = null;
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    updateDirtyIndicator();
  };

  // Saving a big pattern holds everything up for a moment (most of a second on a slow tablet), so
  // it waits for a pause: not while the pointer's busy on the pattern or a line is being drawn.
  // Someone who never stops still has their work saved, after AUTOSAVE_MAX_WAIT_MS.
  let lastInputAt = 0;
  let waitingSince: number | null = null;
  const noteInput = () => {
    lastInputAt = Date.now();
  };
  const inputOptions = { capture: true, passive: true } as const;
  for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "keydown"]) o.container.addEventListener(type, noteInput, inputOptions);

  const scheduleAutosave = () => {
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
    }
    waitingSince ??= Date.now();
    const fire = () => {
      autosaveTimer = null;
      const now = Date.now();
      const busy = now - lastInputAt < AUTOSAVE_QUIET_MS || !!Engine.activeTracePath;
      if (busy && now - (waitingSince ?? now) < AUTOSAVE_MAX_WAIT_MS) {
        autosaveTimer = window.setTimeout(fire, Math.max(250, AUTOSAVE_QUIET_MS - (now - lastInputAt)));
        return;
      }
      waitingSince = null;
      void triggerAutosave();
    };
    autosaveTimer = window.setTimeout(fire, AUTOSAVE_DELAY_MS);

    if (isNativePlatform()) {
      if (nativeHomeTimer) {
        window.clearTimeout(nativeHomeTimer);
      }
      nativeHomeTimer = window.setTimeout(() => {
        nativeHomeTimer = null;
        if (!isDestroyed() && isDirty) {
          void save({ silent: true });
        }
      }, 10000);
    }
  };

  const triggerAutosave = async () => {
    if (isDestroyed() || !isDirty) return;
    if (isSaving) {
      saveQueued = true;
      return;
    }
    isSaving = true;
    try {
      await save({ silent: true, workingCopyOnly: isNativePlatform() });
    } finally {
      isSaving = false;
      if (saveQueued) {
        saveQueued = false;
        scheduleAutosave();
      }
    }
  };

  const markDirty = () => {
    if (!isDirty) {
      isDirty = true;
      updateDirtyIndicator();
    }
    changesSinceFile++;
    if (firstUnsavedEditAt === null) {
      firstUnsavedEditAt = Date.now();
    }
    // One reminder a session, after a good stretch of work that isn't in a file.
    if (
      !backupNudgeShownThisSession &&
      notInFile &&
      (changesSinceFile >= NUDGE_CHANGES || Date.now() - firstUnsavedEditAt >= NUDGE_MS)
    ) {
      backupNudgeShownThisSession = true;
      showToast(t("Files.backupNudge"));
    }
    scheduleAutosave();
  };

  /** Whether a save made a copy of the pattern that's still open, rather than of one since closed. */
  const isOpenCopy = (res: SavePatternResult, savedId: string | null) =>
    !!savedId && res.projectId !== savedId && state.currentProjectId === savedId;

  /** Goes on with the pattern as it was just saved. After Save a copy, that's the copy and its file. */
  const useSaved = async (res: SavePatternResult, svg: string) => {
    if (state.currentProjectId !== res.projectId && !isDestroyed()) {
      releaseProjectLock();
      releaseProjectLock = acquireProjectLock(res.projectId);
    }
    fileName = res.record?.name || fileName;
    state.currentProjectId = res.projectId;
    state.currentSvg = svg;
    state.thumbnail = res.record?.thumbnail || state.thumbnail;
    state.fileData = new File([svg], fileName, {
      type: "image/svg+xml",
      lastModified: res.record?.lastOpenedAt || Date.now(),
    });
    state.currentFileName = fileName;
    const { invalidateLoadViewCache } = await import("@/views/load");
    invalidateLoadViewCache();
    // The project view shows this version from now on, not what it had cached.
    const { resetSession } = await import("@/views/import/engine");
    resetSession(state.currentFileName);
  };

  /** Whether the last save got as far as the app's own copy (the file may still be behind). */
  let lastSaveKept = false;

  /** Saves the edited pattern: the app's copy first, then its file. True once the file is written. */
  const save = async (options?: { silent?: boolean; workingCopyOnly?: boolean }): Promise<boolean> => {
    lastSaveKept = false;
    const changesSaved = changesSinceFile;
    const silent = Boolean(options?.silent);
    const capturedProjectId = state.currentProjectId;
    const capturedFileName = state.currentFileName;
    const capturedFileData = state.fileData;
    try {
      const svg = Engine.exportSVG();
      if (!svg) return false;
      const name = /\.svg$/i.test(fileName) ? fileName : `${fileName.replace(/\.[^/.]+$/, "") || "pattern"}.svg`;
      await Engine.saveSettings();

      const res = await savePattern({
        projectId: capturedProjectId,
        svg,
        name,
        silent,
        workingCopyOnly: options?.workingCopyOnly,
      });

      lastSaveKept = res.workingCopySaved;
      if (res.workingCopySaved) {
        keptChanges = changesSaved;
        const { invalidateLoadViewCache } = await import("@/views/load");
        invalidateLoadViewCache();
        // Choosing where a copy goes can take the app to the background, which saves the pattern
        // quietly and changes its file data: a copy is known by its project instead.
        const sameFile = state.currentFileName === capturedFileName && state.fileData === capturedFileData;
        if (sameFile || isOpenCopy(res, capturedProjectId)) await useSaved(res, svg);
      }

      // Never report clean from the working-copy write alone; only when the file itself was written.
      if (isDestroyed()) return res.fileSaved;
      if (res.fileSaved) {
        markClean();
      }
      return res.fileSaved;
    } catch (err) {
      console.error("Couldn't save the edited pattern", err);
      if (!silent && !isDestroyed()) {
        showToast(t("Edit.saveFailed"));
      }
      return false;
    }
  };

  const handleManualSave = async (): Promise<boolean> => {
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    return await save({ silent: false });
  };

  // Switching to Project from the rail keeps the changes first, without asking for a file.
  setBeforeLeavingEdit(async () => {
    if (autosaveTimer) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
    }
    if (!isDirty) return true;
    await save({ silent: true });
    return lastSaveKept;
  });

  const handleBeforeUnload = (e: BeforeUnloadEvent) => {
    if (isDirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  };
  window.addEventListener("beforeunload", handleBeforeUnload);

  const handleVisibilityOrHide = () => {
    if (document.visibilityState === "hidden" && isDirty) {
      void save({ silent: true, workingCopyOnly: isNativePlatform() });
    }
  };
  const handlePageHide = () => {
    if (isDirty) {
      void save({ silent: true, workingCopyOnly: isNativePlatform() });
    }
  };
  const handleNativePause = () => {
    if (isDirty) {
      void save({ silent: true });
    }
  };
  document.addEventListener("visibilitychange", handleVisibilityOrHide);
  window.addEventListener("pagehide", handlePageHide);
  document.addEventListener("pause", handleNativePause);

  return {
    markDirty,
    isDirty: () => isDirty,
    save: handleManualSave,
    refreshStatusChip: refreshSaveStatusChip,
    destroy: () => {
      setBeforeLeavingEdit(null);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      for (const type of ["pointerdown", "pointermove", "pointerup", "wheel", "keydown"]) o.container.removeEventListener(type, noteInput, inputOptions);
      document.removeEventListener("visibilitychange", handleVisibilityOrHide);
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("pause", handleNativePause);
      if (autosaveTimer) {
        window.clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      if (nativeHomeTimer) {
        window.clearTimeout(nativeHomeTimer);
        nativeHomeTimer = null;
      }
      // Not again when leaving already saved it: that save, done after the next view has read the
      // pattern, would start that view over (Project's "Getting your pattern ready" then never ends).
      if (isDirty && changesSinceFile !== keptChanges) {
        void save({ silent: true, workingCopyOnly: isNativePlatform() });
      }
      releaseProjectLock();
      unsubscribeSaveState();
    },
  };
}
