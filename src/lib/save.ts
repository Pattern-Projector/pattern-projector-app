import { state } from "@/state";
import { renderButton } from "@/components/button";
import {
  MAX_RECENT_FILES,
  deleteProject,
  generateProjectId,
  getProject,
  getProjectWithContent,
  listProjects,
  saveProject,
  updateProject,
  type ProjectRecord,
} from "@/lib/storage";
import { isProjectInFile } from "@/lib/save-status";
import { hashBytes } from "@/lib/hash";
import { writePatternBlock } from "@/lib/pattern-block";
import { showToast } from "@/lib/dom";
import { createModal } from "@/components/modal";
import { isNativePlatform, NativeFilePicker, base64ToFile, blobToBase64, createNativeFile } from "@/lib/native-file-picker";
import { t } from "@/lib/i18n";

interface RuntimeSaveState {
  isSaving: boolean;
  workingCopyFailed: boolean;
  homeWriteFailed: boolean;
  fileChangedOutside: boolean;
  permission: "granted" | "prompt" | "denied" | "unknown";
}

interface SavePatternOptions {
  projectId?: string | null;
  svg: string;
  name: string;
  silent?: boolean;
  forceSaveAs?: boolean;
  replaceChanged?: boolean;
  /** When true, skips prompting/writing a home file or downloading (only writes working copy). */
  workingCopyOnly?: boolean;
  /**
   * Only the pattern's settings changed (its line weight, the block that names it), not what's
   * drawn. A pattern that was in its file stays counted as in it, so closing it doesn't ask.
   */
  settingsOnly?: boolean;
}

export interface SavePatternResult {
  projectId: string;
  record?: ProjectRecord;
  workingCopySaved: boolean;
  fileSaved: boolean;
}

const runtimeStates = new Map<string, RuntimeSaveState>();
const listeners = new Set<() => void>();
let persistRequested = false;

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function getRuntimeSaveState(projectId: string | null | undefined): RuntimeSaveState {
  if (!projectId) {
    return {
      isSaving: false,
      workingCopyFailed: false,
      homeWriteFailed: false,
      fileChangedOutside: false,
      permission: "unknown",
    };
  }
  return (
    runtimeStates.get(projectId) || {
      isSaving: false,
      workingCopyFailed: false,
      homeWriteFailed: false,
      fileChangedOutside: false,
      permission: "unknown",
    }
  );
}

function setRuntimeSaveState(projectId: string, patch: Partial<RuntimeSaveState>) {
  const current = getRuntimeSaveState(projectId);
  runtimeStates.set(projectId, { ...current, ...patch });
  notifyListeners();
}

/** The app's copy and the pattern's file have been compared again: any earlier trouble with it is over. */
export function noteFileRead(projectId: string) {
  setRuntimeSaveState(projectId, { fileChangedOutside: false, homeWriteFailed: false });
}

export function subscribeSaveState(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isFileSystemAccessSupported(): boolean {
  if (isNativePlatform()) return true;
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

/** Requests durable storage once per session from a user action. */
function requestPersistentStorage(): void {
  if (persistRequested) return;
  persistRequested = true;
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      void navigator.storage.persist();
    }
  } catch {
    // Ignore
  }
}

type PermissionAnswer = "granted" | "prompt" | "denied";

/**
 * A file handle as browsers give it: some have no permission calls, and the tests' stand-ins
 * lack getFile, so those are checked before they're used.
 */
type SaveHandle = FileSystemFileHandle & {
  queryPermission?: (descriptor: { mode: "readwrite" }) => Promise<PermissionAnswer>;
  requestPermission?: (descriptor: { mode: "readwrite" }) => Promise<PermissionAnswer>;
};

/** Whether an error is the one called `name` (a cancelled picker is an AbortError). */
const isErrorNamed = (err: unknown, name: string) => (err as { name?: string } | null)?.name === name;

const isSvgName = (name: string) => /\.svg$/i.test(name);

/**
 * Whether a pattern can be saved over the file it was opened from: an SVG, or a file whose name lost
 * its extension. Never another kind of file, like the PDF a pattern came from. The end of a name
 * like "Skirt v1.2" isn't an extension.
 */
const canSaveOver = (name: string | undefined) => !!name && (isSvgName(name) || !/\.[a-z][a-z0-9]*$/i.test(name));

async function promptForSaveHandle(suggestedName?: string): Promise<SaveHandle | null> {
  if (isNativePlatform() || !isFileSystemAccessSupported()) return null;
  try {
    const baseName = (suggestedName || state.currentFileName || "pattern").replace(/\.[^/.]+$/, "");
    return await (window as unknown as { showSaveFilePicker: (options: unknown) => Promise<SaveHandle> }).showSaveFilePicker({
      suggestedName: `${baseName}.svg`,
      types: [
        {
          description: t("Files.svgFiles"),
          accept: { "image/svg+xml": [".svg"] },
        },
      ],
    });
  } catch (err) {
    if (isErrorNamed(err, "AbortError")) throw err;
    console.error("Save picker failed:", err);
    return null;
  }
}

async function askFileChangedAction(fileName: string): Promise<"replace" | "copy" | "cancel"> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (choice: "replace" | "copy" | "cancel") => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(choice);
    };
    const cancel = renderButton({ variant: "ghost", text: t("Common.cancel"), onclick: () => finish("cancel") });
    const modal = createModal({
      title: t("Files.fileChangedTitle"),
      // Enter doesn't replace the file by itself.
      focus: cancel,
      body: t("Files.fileChangedBody").replace("{name}", fileName),
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve("cancel");
        }
      },
      actions: [
        cancel,
        renderButton({ variant: "ghost", text: t("Files.saveAsCopy"), onclick: () => finish("copy") }),
        renderButton({ variant: "primary", text: t("Files.replaceIt"), onclick: () => finish("replace") }),
      ],
    });
  });
}

/**
 * The file was changed somewhere else since the app last read or wrote it. The quiet saves leave it
 * alone (the chip says so); Save asks whether to overwrite it.
 */
async function whenFileChanged(id: string, fileName: string, silent: boolean): Promise<"overwrite" | "copy" | "stop"> {
  setRuntimeSaveState(id, { fileChangedOutside: true });
  const choice = silent ? "cancel" : await askFileChangedAction(fileName);
  if (choice === "replace") return "overwrite";
  setRuntimeSaveState(id, { isSaving: false });
  return choice === "copy" ? "copy" : "stop";
}

/** In the iOS and Android apps: whether a file isn't as the app last had it. One that can't be read counts as the same. */
async function nativeFileChanged(ref: string, knownHash: string): Promise<boolean> {
  try {
    const file = await NativeFilePicker.read({ ref });
    const bytes = await base64ToFile(file.data, file.name, file.mimeType).arrayBuffer();
    return (await hashBytes(new Uint8Array(bytes))) !== knownHash;
  } catch {
    return false;
  }
}

type SaveOrDiscard = "save" | "discard" | "cancel";

/** Asks whether to save a pattern that isn't in a file (or download it, where there's no picker). */
function askSaveOrDiscard(text: { title: string; body: string; discardLabel: string }): Promise<SaveOrDiscard> {
  const saveLabel = isFileSystemAccessSupported() ? t("Common.save") : t("Files.downloadCopy");
  return new Promise((resolve) => {
    let settled = false;
    const finish = (choice: SaveOrDiscard) => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(choice);
    };
    const modal = createModal({
      title: text.title,
      body: text.body,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve("cancel");
        }
      },
      actions: [
        renderButton({ variant: "ghost", text: t("Common.cancel"), onclick: () => finish("cancel") }),
        renderButton({ variant: "danger", className: "modal-discard-btn", text: text.discardLabel, onclick: () => finish("discard") }),
        renderButton({ variant: "primary", className: "modal-save-btn", text: saveLabel, onclick: () => finish("save") }),
      ],
    });
  });
}

function askUnsavedLeaveAction(project: ProjectRecord): Promise<SaveOrDiscard> {
  return askSaveOrDiscard({
    title: t("Files.unsavedLeaveTitle"),
    body: t("Files.unsavedLeaveBody").replace("{name}", project.name),
    discardLabel: t("Files.removeAnyway"),
  });
}

/** Leaving a pattern that isn't in a file: save it, leave without saving, or stay. */
export function askSaveBeforeExit(): Promise<SaveOrDiscard> {
  return askSaveOrDiscard({
    title: t("Files.exitUnsavedTitle"),
    body: t("Files.exitUnsavedBody"),
    discardLabel: t("Files.exitWithoutSaving"),
  });
}

async function saveOrDownloadExistingProject(project: ProjectRecord): Promise<boolean> {
  const loaded = await getProjectWithContent(project.id);
  if (!loaded) return false;
  const svg = new TextDecoder().decode(loaded.data);
  const res = await savePattern({
    projectId: project.id,
    svg,
    name: project.name,
    silent: false,
  });
  return res.fileSaved;
}

/**
 * Ensures there is room for a new project (up to `MAX_RECENT_FILES`), removing the oldest
 * projects quietly when they are already in a file or prompting when they have unsaved changes.
 */
export async function makeRoomForProject(excludeId?: string): Promise<boolean> {
  const projects = await listProjects();
  const candidates = projects
    .filter((p) => p.id !== excludeId)
    .sort((a, b) => a.lastOpenedAt - b.lastOpenedAt);

  let remaining = projects.length;
  for (const oldest of candidates) {
    if (remaining < MAX_RECENT_FILES) break;
    if (isProjectInFile(oldest)) {
      await deleteProject(oldest.id);
      remaining--;
      continue;
    }
    const choice = await askUnsavedLeaveAction(oldest);
    if (choice === "cancel") return false;
    if (choice === "save") {
      const saved = await saveOrDownloadExistingProject(oldest);
      if (!saved) return false;
    }
    await deleteProject(oldest.id);
    remaining--;
  }
  return true;
}

/**
 * Removes a project card by hand, prompting first if it has changes that aren't in a file.
 */
export async function confirmRemoveProject(listed: ProjectRecord): Promise<boolean> {
  // The card may have been drawn before the pattern's last change was saved: ask about it as it is now.
  const project = (await getProject(listed.id)) ?? listed;
  if (!isProjectInFile(project)) {
    const choice = await askUnsavedLeaveAction(project);
    if (choice === "cancel") return false;
    if (choice === "save") {
      const saved = await saveOrDownloadExistingProject(project);
      if (!saved) return false;
    }
  }
  await deleteProject(project.id);
  return true;
}

async function triggerDownload(svg: string, fileName: string): Promise<void> {
  const blob = new Blob([svg], { type: "image/svg+xml" });
  const { downloadBlob } = await import("@/lib/pdf-export");
  await downloadBlob(blob, fileName);
}

/**
 * Saves a pattern to a new file, as a pattern of its own. The one it was made from is left as it
 * was, so whoever has it open goes on with the copy (`projectId` in the result). When no file is
 * made, such as when the picker's cancelled, the copy is thrown away and `otherwise` is the result.
 */
async function saveCopy(options: SavePatternOptions, otherwise: SavePatternResult): Promise<SavePatternResult> {
  const copy = await savePattern({ ...options, forceSaveAs: true, replaceChanged: true });
  if (copy.fileSaved) return copy;
  await deleteProject(copy.projectId);
  return otherwise;
}

/** The last save in line for each pattern. */
type Line = Map<string, Promise<unknown>>;
/** Changes to what the app has of a pattern: quick, so nothing waits long. */
const keeping: Line = new Map();
/** Writing to a pattern's file, which can take a while in Google Drive. */
const writing: Line = new Map();

/** Does `work` once what's already in line for the pattern is done. */
function inLine<T>(line: Line, id: string, work: () => Promise<T>): Promise<T> {
  const before = line.get(id);
  const mine = before ? before.then(work, work) : work();
  line.set(id, mine);
  const leave = () => {
    if (line.get(id) === mine) line.delete(id);
  };
  void mine.then(leave, leave);
  return mine;
}

/** A pattern as the app's own copy of it was just saved, and what's to go in its file. */
interface KeptCopy {
  result: SavePatternResult;
  svgName: string;
  svgWithBlock: string;
  hashing: Promise<string>;
}

/**
 * Unified save pipeline:
 * 1. Writes the working copy (`projects` + `content`) first, bumping `revision`.
 * 2. Writes the home file (or prompts/downloads on manual save), updating `savedRevision` or
 *    `exportedRevision` only when the file was genuinely written.
 *
 * A file is written by one save at a time. Otherwise Save, pressed while a quiet save is still
 * writing, would find the app's own new version there and take it for a change from somewhere else.
 */
export async function savePattern(options: SavePatternOptions): Promise<SavePatternResult> {
  const id = (!options.forceSaveAs && options.projectId) || generateProjectId();
  const kept = await inLine(keeping, id, () => keepCopy(id, options));
  if (!kept.result.workingCopySaved || options.workingCopyOnly) return kept.result;
  const written = await inLine(writing, id, () => writeFile(id, options, kept));
  // Out of the line by now: saves of this pattern don't wait while the person picks where the copy goes.
  return written === "copy" ? saveCopy(options, kept.result) : written;
}

/** Step 1 of a save: the app's own copy. */
async function keepCopy(id: string, options: SavePatternOptions): Promise<KeptCopy> {
  const silent = Boolean(options.silent);
  /** What a copy is made from: it's shown the same way. */
  const source = options.projectId ? await getProject(options.projectId) : undefined;
  const existing = options.forceSaveAs ? undefined : source;
  const svgName = isSvgName(options.name)
    ? options.name
    : `${options.name.replace(/\.[^/.]+$/, "") || "pattern"}.svg`;

  const now = Date.now();
  const nextRevision = (existing?.revision ?? 0) + 1;
  const svgWithBlock = writePatternBlock(options.svg, { id, revision: nextRevision });
  const encoded = new TextEncoder().encode(svgWithBlock);
  // Worked out while the rest is saved, and waited for once the file is written.
  const hashing = hashBytes(encoded);
  const kept = (result: Omit<SavePatternResult, "projectId">): KeptCopy => ({ result: { projectId: id, ...result }, svgName, svgWithBlock, hashing });
  const buffer = encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);

  if (!silent) {
    requestPersistentStorage();
  }

  setRuntimeSaveState(id, { isSaving: true });

  // Step 1: Working copy first.
  let record: ProjectRecord = {
    ...existing,
    id,
    name: svgName,
    lastOpenedAt: now,
    revision: nextRevision,
    bytes: buffer.byteLength,
    thumbnail: source?.thumbnail ?? "",
    view: source?.view,
    svgPerInch: source?.svgPerInch,
  };
  if (options.settingsOnly && existing) {
    if (existing.home && existing.home.savedRevision === existing.revision) {
      record.home = { ...existing.home, savedRevision: nextRevision };
    }
    if (existing.exportedRevision === existing.revision) {
      record.exportedRevision = nextRevision;
    }
  }

  try {
    if (!existing) {
      const hasRoom = await makeRoomForProject(id);
      if (!hasRoom) {
        setRuntimeSaveState(id, { isSaving: writing.has(id) });
        return kept({ workingCopySaved: false, fileSaved: false });
      }
    }
    try {
      record = await saveProject(record, buffer);
    } catch (err) {
      if (isErrorNamed(err, "QuotaExceededError") || (err as Error | null)?.message === "QuotaExceededError") {
        const freed = await makeRoomForProject(id);
        if (freed) {
          record = await saveProject(record, buffer);
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }
    setRuntimeSaveState(id, { workingCopyFailed: false });
  } catch (err) {
    console.error("Working copy save failed:", err);
    setRuntimeSaveState(id, { isSaving: writing.has(id), workingCopyFailed: true });
    if (!silent) {
      showToast(t("Files.saveFailed"));
    }
    return kept({ workingCopySaved: false, fileSaved: false });
  }

  // Its file may still be being written by an earlier save.
  if (options.workingCopyOnly) setRuntimeSaveState(id, { isSaving: writing.has(id) });
  return kept({ record, workingCopySaved: true, fileSaved: false });
}

/** Step 2 of a save: the pattern's file, or the picker or a download when the person pressed Save. "copy" when they chose to save a copy instead. */
async function writeFile(id: string, options: SavePatternOptions, { result, svgName, svgWithBlock, hashing }: KeptCopy): Promise<SavePatternResult | "copy"> {
  const silent = Boolean(options.silent);
  const record = result.record!;
  // The file as it is now: a save before this one may have just written it.
  const home = (options.forceSaveAs ? undefined : await getProject(id))?.home ?? record.home;
  const updateHome = (update: (cur: ProjectRecord) => ProjectRecord) => inLine(keeping, id, () => updateProject(id, update));
  setRuntimeSaveState(id, { isSaving: true });

  try {
    if (isNativePlatform()) {
      const existingRef = home?.nativeRef;
      const base64 = await blobToBase64(new Blob([svgWithBlock], { type: "image/svg+xml" }));

      if (existingRef) {
        const knownHash = home?.fileHash;
        if (knownHash && !options.replaceChanged && (await nativeFileChanged(existingRef, knownHash))) {
          const next = await whenFileChanged(id, home?.fileName || svgName, silent);
          if (next === "copy") return "copy";
          if (next === "stop") return result;
        }
        const res = await NativeFilePicker.write({ ref: existingRef, data: base64 });
        const fileHash = await hashing;
        const updated = await updateHome((cur) => ({
          ...cur,
          home: {
            fileName: cur.home?.fileName || svgName,
            savedRevision: cur.revision,
            fileLastModified: res?.lastModified ?? Date.now(),
            nativeRef: existingRef,
            fileHash,
          },
        }));
        setRuntimeSaveState(id, { isSaving: false, homeWriteFailed: false, fileChangedOutside: false, permission: "granted" });
        if (!silent) {
          showToast(t("Files.savedTo").replace("{name}", updated?.home?.fileName || svgName));
        }
        return { projectId: id, record: updated || record, workingCopySaved: true, fileSaved: true };
      }

      if (!silent || options.forceSaveAs) {
        const created = await createNativeFile(svgName, "image/svg+xml", base64);
        const finalName = created?.name || svgName;
        const fileHash = await hashing;
        const updated = await updateHome((cur) => ({
          ...cur,
          name: finalName,
          home: {
            fileName: finalName,
            savedRevision: cur.revision,
            fileLastModified: Date.now(),
            nativeRef: created?.ref,
            fileHash,
          },
        }));
        setRuntimeSaveState(id, { isSaving: false, homeWriteFailed: false, permission: "granted" });
        // The phone adds .svg back if it was taken off the name, but not everywhere lets it.
        if (isSvgName(finalName)) showToast(t("Files.savedTo").replace("{name}", finalName));
        else showToast(t("Files.savedWithoutSvg").replace("{name}", finalName), 8000);
        return { projectId: id, record: updated || record, workingCopySaved: true, fileSaved: true };
      }
      setRuntimeSaveState(id, { isSaving: false });
      return { projectId: id, record, workingCopySaved: true, fileSaved: false };
    }

    let handle: SaveHandle | null = home?.handle ?? null;
    if (handle && !canSaveOver(handle.name)) {
      handle = null;
    }

    if (!handle) {
      if (silent) {
        setRuntimeSaveState(id, { isSaving: false });
        return { projectId: id, record, workingCopySaved: true, fileSaved: false };
      }
      if (isFileSystemAccessSupported() && (typeof navigator === "undefined" || !navigator.webdriver)) {
        try {
          handle = await promptForSaveHandle(svgName);
        } catch (err) {
          if (isErrorNamed(err, "AbortError")) {
            setRuntimeSaveState(id, { isSaving: false });
            return { projectId: id, record, workingCopySaved: true, fileSaved: false };
          }
          showToast(t("Files.pickerFailed"));
          setRuntimeSaveState(id, { isSaving: false, homeWriteFailed: true });
          return { projectId: id, record, workingCopySaved: true, fileSaved: false };
        }
      } else {
        // Safari, Firefox, or webdriver fallback: download a copy and mark exportedRevision.
        await triggerDownload(svgWithBlock, svgName);
        const exportedAt = Date.now();
        const updated = await updateProject(id, {
          exportedRevision: record.revision,
          exportedAt,
        });
        setRuntimeSaveState(id, { isSaving: false, homeWriteFailed: false });
        showToast(t("Files.downloaded").replace("{name}", svgName));
        return { projectId: id, record: updated || record, workingCopySaved: true, fileSaved: true };
      }
    }

    if (!handle) {
      setRuntimeSaveState(id, { isSaving: false });
      return { projectId: id, record, workingCopySaved: true, fileSaved: false };
    }

    // Permission check
    if (handle.queryPermission) {
      let perm = await handle.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        if (silent) {
          setRuntimeSaveState(id, { isSaving: false, permission: perm });
          return { projectId: id, record, workingCopySaved: true, fileSaved: false };
        }
        if (handle.requestPermission) {
          perm = await handle.requestPermission({ mode: "readwrite" });
        }
      }
      if (perm !== "granted") {
        setRuntimeSaveState(id, { isSaving: false, permission: perm });
        if (!silent) showToast(t("Files.permissionDenied"));
        return { projectId: id, record, workingCopySaved: true, fileSaved: false };
      }
      setRuntimeSaveState(id, { permission: "granted" });
    } else if (handle.requestPermission) {
      if (silent) {
        setRuntimeSaveState(id, { isSaving: false, permission: "prompt" });
        return { projectId: id, record, workingCopySaved: true, fileSaved: false };
      }
      const perm = await handle.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        setRuntimeSaveState(id, { isSaving: false, permission: perm });
        showToast(t("Files.permissionDenied"));
        return { projectId: id, record, workingCopySaved: true, fileSaved: false };
      }
      setRuntimeSaveState(id, { permission: "granted" });
    }

    // Check if the file on disk changed outside the app since we last read/wrote it.
    if (
      !options.forceSaveAs &&
      !options.replaceChanged &&
      home?.fileLastModified &&
      typeof handle.getFile === "function"
    ) {
      try {
        const diskFile = await handle.getFile();
        if (diskFile.lastModified && diskFile.lastModified !== home.fileLastModified) {
          const next = await whenFileChanged(id, handle.name || svgName, silent);
          if (next === "copy") return "copy";
          if (next === "stop") return result;
        }
      } catch {
        // Proceed if getFile() is unavailable on a mock handle
      }
    }

    const writable = await handle.createWritable();
    await writable.write(svgWithBlock);
    await writable.close();

    const finalName = handle.name || svgName;
    let fileLastModified = Date.now();
    if (typeof handle.getFile === "function") {
      try {
        const written = await handle.getFile();
        if (written.lastModified) fileLastModified = written.lastModified;
      } catch {
        // Ignore
      }
    }

    const fileHash = await hashing;
    const updated = await updateHome((cur) => ({
      ...cur,
      name: finalName,
      home: {
        fileName: finalName,
        savedRevision: cur.revision,
        fileLastModified,
        handle,
        fileHash,
      },
    }));

    setRuntimeSaveState(id, {
      isSaving: false,
      homeWriteFailed: false,
      fileChangedOutside: false,
      permission: "granted",
    });

    if (!silent) {
      showToast(t("Files.savedTo").replace("{name}", finalName));
    }
    return {
      projectId: id,
      record: updated || record,
      workingCopySaved: true,
      fileSaved: true,
    };
  } catch (err) {
    if (isErrorNamed(err, "AbortError")) {
      setRuntimeSaveState(id, { isSaving: false });
      return { projectId: id, record, workingCopySaved: true, fileSaved: false };
    }
    console.error("Failed to write home file:", err);
    setRuntimeSaveState(id, { isSaving: false, homeWriteFailed: true });
    if (!silent) {
      showToast(t("Files.saveFailed"));
    }
    return { projectId: id, record, workingCopySaved: true, fileSaved: false };
  }
}

/** Does what was pressed on the save chip. After Save a copy, the result's `projectId` is the copy's. */
export async function handleSaveStatusAction(
  projectId: string,
  action: "allow" | "save-as" | "replace" | "save-copy" | "save" | "download",
  svgOverride?: string,
): Promise<SavePatternResult> {
  const notSaved = { projectId, workingCopySaved: false, fileSaved: false };
  const loaded = await getProjectWithContent(projectId);
  const svg = svgOverride || (loaded ? new TextDecoder().decode(loaded.data) : "");
  const name = loaded?.record.name || state.currentFileName || "pattern.svg";
  if (!svg) return notSaved;

  if (action === "download") {
    await triggerDownload(svg, name);
    const rev = loaded?.record.revision ?? 1;
    const record = await updateProject(projectId, { exportedRevision: rev, exportedAt: Date.now() });
    setRuntimeSaveState(projectId, { workingCopyFailed: false });
    showToast(t("Files.downloaded").replace("{name}", name));
    return { projectId, record, workingCopySaved: false, fileSaved: true };
  }

  const options = { projectId, svg, name, silent: false };
  if (action === "save-as" || action === "save-copy") return saveCopy(options, notSaved);
  return savePattern({ ...options, replaceChanged: action === "replace" });
}

/**
 * Acquires a Web Lock for the project while it is open in Edit, preventing two tabs from
 * editing the same project at once. Returns a release function.
 */
export function acquireProjectLock(projectId: string | null | undefined): () => void {
  if (!projectId || typeof navigator === "undefined" || !navigator.locks?.request) {
    return () => {};
  }
  let releaseFn: (() => void) | null = null;
  let releasedBeforeAcquire = false;
  void navigator.locks
    .request(`pattern-projector-edit-${projectId}`, { ifAvailable: true }, (lock) => {
      if (!lock || releasedBeforeAcquire) return Promise.resolve();
      return new Promise<void>((resolve) => {
        releaseFn = resolve;
      });
    })
    .catch(() => {});

  return () => {
    releasedBeforeAcquire = true;
    releaseFn?.();
    releaseFn = null;
  };
}
