import { el } from "@/lib/dom";
import { state } from "@/state";
import { useSaved } from "./project-save";

/** A chip that shows only when saving the project has gone wrong, with the way to put it right. */
export function createSaveStatusChip() {
  const element = el("div", {
    class: "edit-status-slot project-status-slot",
  });
  let destroyed = false;
  let unsubscribe: (() => void) | null = null;

  const refresh = async () => {
    if (destroyed || !state.currentProjectId) {
      element.replaceChildren();
      return;
    }
    const [{ getProject }, { getRuntimeSaveState, handleSaveStatusAction, isFileSystemAccessSupported }, { getProjectSaveStatus, isSaveProblem }, { renderSaveStatus }] =
      await Promise.all([
        import("@/lib/storage"),
        import("@/lib/save"),
        import("@/lib/save-status"),
        import("@/components/save-status"),
      ]);
    const record = await getProject(state.currentProjectId);
    if (destroyed || !record) return;
    const rt = getRuntimeSaveState(record.id);
    const status = getProjectSaveStatus({
      record,
      permission: rt.permission,
      isSaving: rt.isSaving,
      workingCopyFailed: rt.workingCopyFailed,
      homeWriteFailed: rt.homeWriteFailed,
      fileChangedOutside: rt.fileChangedOutside,
      supportsFilePicker: isFileSystemAccessSupported() && (typeof navigator === "undefined" || !navigator.webdriver),
    });
    // Shown only when saving has gone wrong.
    if (!isSaveProblem(status.kind)) {
      element.replaceChildren();
      return;
    }
    element.replaceChildren(
      renderSaveStatus({
        status,
        variant: "chip",
        onAction: async (action) => {
          if (!state.currentProjectId) return;
          const projectId = state.currentProjectId;
          const res = await handleSaveStatusAction(projectId, action, state.currentSvg || undefined);
          if (res.workingCopySaved && state.currentProjectId === projectId) useSaved(res);
          void refresh();
        },
      }),
    );
  };

  void import("@/lib/save").then(({ subscribeSaveState }) => {
    if (destroyed) return;
    unsubscribe = subscribeSaveState(() => void refresh());
    void refresh();
  });

  return {
    element,
    destroy: () => {
      destroyed = true;
      unsubscribe?.();
    },
  };
}
