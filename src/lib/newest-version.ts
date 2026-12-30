/**
 * A pattern's file may be changed somewhere else, like on a computer that shares its Google Drive.
 * The app opens its own copy of a pattern, so before it does, this reads the file again and takes
 * the version in it. If the pattern was changed here too, the person picks which to have.
 */
import { renderButton } from "@/components/button";
import { createModal } from "@/components/modal";
import { sizeSvg } from "@/lib/file-utils";
import { hashBytes } from "@/lib/hash";
import { t } from "@/lib/i18n";
import { base64ToFile, isNativePlatform, NativeFilePicker } from "@/lib/native-file-picker";
import { readPatternBlock } from "@/lib/pattern-block";
import { readHiddenInSvgText, setHiddenInSvgText, isSetAsideLayer } from "@/lib/pattern-layers";
import { getRuntimeSaveState, noteFileRead, subscribeSaveState } from "@/lib/save";
import { isProjectInFile } from "@/lib/save-status";
import { getProjectWithContent, saveProject, updateProject, type ProjectHome, type ProjectRecord } from "@/lib/storage";

/** How long to wait for the file: offline, Drive may take a while to say it can't be read. */
const READ_LIMIT_MS = 8000;
/** The longest to wait for a save that's still going. */
const SAVE_LIMIT_MS = 5000;

export type NewestVersion =
  /** The pattern isn't in a file that can be read again. */
  | "no-file"
  /** The file is as it was. */
  | "same"
  /** The app's copy is now the file's version. */
  | "updated"
  /** The file changed, but the person kept the version here. */
  | "kept"
  /** The file couldn't be read (offline, moved, or not allowed). */
  | "unreachable"
  /** The browser would have to ask to read the file, and this isn't the time. */
  | "not-asked";

type ReadHandle = FileSystemFileHandle & {
  queryPermission?: (descriptor: { mode: "read" }) => Promise<string>;
  requestPermission?: (descriptor: { mode: "read" }) => Promise<string>;
};

/** Asks which version to have, when there are changes here that the file doesn't have. */
export function askWhichVersion(name: string): Promise<"mine" | "file"> {
  return new Promise((resolve) => {
    let choice: "mine" | "file" = "mine";
    const pick = (c: "mine" | "file") => () => {
      choice = c;
      modal.close();
    };
    const modal = createModal({
      title: t("Files.whichVersionTitle"),
      body: t("Files.whichVersionBody").replace("{name}", name),
      onClose: () => resolve(choice),
      actions: [
        renderButton({ variant: "ghost", className: "btn-use-file", text: t("Files.useFileVersion"), onclick: pick("file") }),
        renderButton({ variant: "primary", className: "btn-keep-mine", text: t("Files.keepMyVersion"), onclick: pick("mine") }),
      ],
    });
  });
}

/** The pattern's file as it is now, or why it can't be had. */
async function readHome(home: ProjectHome, asked: boolean): Promise<File | "no-file" | "same" | "not-asked"> {
  if (isNativePlatform()) {
    if (!home.nativeRef) return "no-file";
    const file = await NativeFilePicker.read({ ref: home.nativeRef });
    return base64ToFile(file.data, file.name, file.mimeType);
  }
  const handle = home.handle as ReadHandle | undefined;
  if (typeof handle?.getFile !== "function") return "no-file";
  if (handle.queryPermission && (await handle.queryPermission({ mode: "read" })) !== "granted") {
    if (!asked) return "not-asked";
    if ((await handle.requestPermission?.({ mode: "read" })) !== "granted") throw new Error("Not allowed to read the file");
  }
  const file = await handle.getFile();
  return !asked && file.lastModified === home.fileLastModified ? "same" : file;
}

function withLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Took too long")), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** Waits for a save that's still going, so its changes aren't missed. False if it takes too long. */
function saveFinished(id: string): Promise<boolean> {
  if (!getRuntimeSaveState(id).isSaving) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (done: boolean) => {
      clearTimeout(timer);
      stop();
      resolve(done);
    };
    const timer = setTimeout(() => finish(false), SAVE_LIMIT_MS);
    const stop = subscribeSaveState(() => {
      if (!getRuntimeSaveState(id).isSaving) finish(true);
    });
  });
}

/** Whether the file is as this app last read or wrote it. */
function isKnownFile(record: ProjectRecord, hash: string, text: string, stored: string): boolean {
  if (record.home?.fileHash) return record.home.fileHash === hash;
  // Opened before the app kept the file's hash: the same text, or the version it last saved there.
  if (text === stored) return true;
  const block = readPatternBlock(text);
  return block?.id === record.id && block.revision === record.home?.savedRevision;
}

/**
 * The new version, with what was hidden to project it (the other sizes, say) still hidden. If that
 * would leave no layers at all, it's shown as the file has it.
 */
export function keepHidden(newer: string, older: string): string {
  const was = readHiddenInSvgText(older);
  const now = readHiddenInSvgText(newer);
  const namesOf = (attribute: string) =>
    new Set(Array.from(newer.matchAll(new RegExp(`\\b${attribute}="([^"]*)"`, "g")), (m) =>
      m[1].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")));
  const items = (hidden: Iterable<string>) => Array.from(hidden, (id) => ({ id, name: id, visible: false }));

  let text = newer;
  const layers = namesOf("data-layer");
  const hiddenLayers = new Set([...now.layers, ...was.layers.filter((id) => layers.has(id))]);
  const someShown = [...layers].some((id) => !isSetAsideLayer(id) && !hiddenLayers.has(id));
  const ownLayers = Object.keys(was.pieceLayers).length > 0;
  if (someShown && (hiddenLayers.size > now.layers.length || ownLayers)) {
    text = setHiddenInSvgText(text, "layer", items(hiddenLayers), { ...now.pieceLayers, ...was.pieceLayers });
  }
  const pieces = namesOf("data-piece");
  const hiddenPieces = new Set([...now.pieces, ...was.pieces.filter((name) => pieces.has(name))]);
  if (hiddenPieces.size > now.pieces.length && hiddenPieces.size < pieces.size) {
    text = setHiddenInSvgText(text, "piece", items(hiddenPieces));
  }
  return text;
}

/**
 * Makes the app's copy of a pattern the newest version from its file. `asked`: the person asked for
 * it, so the browser may ask to read the file, and a version they passed over is offered again.
 * `shown`: the pattern as it's on screen, when it's open.
 */
export async function takeNewestVersion(id: string, { asked = false, shown }: { asked?: boolean; shown?: string } = {}): Promise<NewestVersion> {
  if (!(await saveFinished(id))) return "unreachable";
  const loaded = await getProjectWithContent(id);
  const home = loaded?.record.home;
  if (!loaded || !home) return "no-file";
  const { record } = loaded;

  let bytes: Uint8Array<ArrayBuffer>;
  let lastModified: number;
  let text: string;
  try {
    // The browser's question can stay up as long as it likes; only opening on its own has a limit.
    const reading = readHome(home, asked);
    const file = await (asked && !isNativePlatform() ? reading : withLimit(reading, READ_LIMIT_MS));
    if (typeof file === "string") return file;
    bytes = new Uint8Array(await file.arrayBuffer());
    lastModified = file.lastModified;
    text = new TextDecoder().decode(bytes);
    // Half copied, or something else entirely.
    if (!/<svg[\s>]/i.test(text) || !/<\/svg\s*>/i.test(text)) throw new Error("Not a whole SVG");
  } catch (err) {
    console.warn("Couldn't read the pattern's file again", err);
    return "unreachable";
  }

  const hash = await hashBytes(bytes);
  const stored = new TextDecoder().decode(loaded.data);
  if (isKnownFile(record, hash, text, stored)) {
    noteFileRead(id);
    await updateProject(id, (cur) => (cur.home ? { ...cur, home: { ...cur.home, fileHash: hash, fileLastModified: lastModified } } : cur));
    return "same";
  }
  if (!isProjectInFile(record)) {
    if (!asked && home.passedOverHash === hash) return "kept";
    if ((await askWhichVersion(home.fileName || record.name)) === "mine") {
      await updateProject(id, (cur) => (cur.home ? { ...cur, home: { ...cur.home, passedOverHash: hash } } : cur));
      return "kept";
    }
  }

  const sized = await sizeSvg(text, record.svgPerInch);
  const data = new TextEncoder().encode(keepHidden(sized.text, shown || stored));
  // Read again: its place on the mat may have been saved meanwhile.
  const current = (await getProjectWithContent(id))?.record ?? record;
  const revision = current.revision + 1;
  await saveProject(
    {
      ...current,
      revision,
      bytes: data.byteLength,
      thumbnailRevision: undefined,
      svgPerInch: sized.svgPerInch,
      exportedRevision: undefined,
      home: { ...home, savedRevision: revision, fileLastModified: lastModified, fileHash: hash, passedOverHash: undefined },
    },
    data.buffer,
  );
  noteFileRead(id);
  return "updated";
}
