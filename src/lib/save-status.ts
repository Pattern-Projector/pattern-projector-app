import type { ProjectRecord } from "@/lib/storage";

export type SaveStatusKind =
  | "not-saved"
  | "saving"
  | "file-changed"
  | "needs-permission"
  | "file-unavailable"
  | "saved"
  | "not-in-file"
  | "copy-downloaded"
  | "changes-since-download";

interface SaveStatusInput {
  record: Pick<ProjectRecord, "name" | "revision" | "home" | "exportedRevision" | "exportedAt"> | null | undefined;
  permission?: "granted" | "prompt" | "denied" | "unknown";
  isSaving?: boolean;
  workingCopyFailed?: boolean;
  homeWriteFailed?: boolean;
  fileChangedOutside?: boolean;
  supportsFilePicker?: boolean;
}

export interface SaveStatusResult {
  kind: SaveStatusKind;
  fileName: string;
  exportedAt?: number;
  supportsFilePicker: boolean;
}

/**
 * True when the pattern's current working-copy revision has been written to a real file
 * (either its home file or a downloaded copy).
 */
export function isProjectInFile(
  record: Pick<ProjectRecord, "revision" | "home" | "exportedRevision"> | null | undefined,
): boolean {
  if (!record) return false;
  if (record.home && record.home.savedRevision === record.revision) return true;
  if (record.exportedRevision !== undefined && record.exportedRevision === record.revision) return true;
  return false;
}

/** The states worth interrupting for: something went wrong and Save alone may not fix it. */
export function isSaveProblem(kind: SaveStatusKind): boolean {
  return kind === "not-saved" || kind === "file-unavailable" || kind === "file-changed";
}

/**
 * Pure function mapping a project's record, permission state, and last error to its save status.
 */
export function getProjectSaveStatus(input: SaveStatusInput): SaveStatusResult {
  const {
    record,
    permission = "unknown",
    isSaving = false,
    workingCopyFailed = false,
    homeWriteFailed = false,
    fileChangedOutside = false,
    supportsFilePicker = false,
  } = input;

  const fileName = record?.home?.fileName || record?.name || "";

  if (workingCopyFailed) {
    return { kind: "not-saved", fileName, supportsFilePicker };
  }
  if (isSaving) {
    return { kind: "saving", fileName, supportsFilePicker };
  }

  if (record?.home) {
    if (fileChangedOutside) {
      return { kind: "file-changed", fileName, supportsFilePicker };
    }
    if (permission === "prompt") {
      return { kind: "needs-permission", fileName, supportsFilePicker };
    }
    if (permission === "denied" || homeWriteFailed) {
      return { kind: "file-unavailable", fileName, supportsFilePicker };
    }
    if (record.home.savedRevision === record.revision) {
      return { kind: "saved", fileName, supportsFilePicker };
    }
    return { kind: "needs-permission", fileName, supportsFilePicker };
  }

  if (record?.exportedRevision === undefined) {
    return { kind: "not-in-file", fileName, supportsFilePicker };
  }
  if (record.exportedRevision === record.revision) {
    return {
      kind: "copy-downloaded",
      fileName,
      exportedAt: record.exportedAt,
      supportsFilePicker,
    };
  }
  return {
    kind: "changes-since-download",
    fileName,
    exportedAt: record.exportedAt,
    supportsFilePicker,
  };
}
