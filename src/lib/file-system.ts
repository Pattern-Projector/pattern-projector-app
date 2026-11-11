import { state } from "@/state";
import { saveFileToIDB } from "@/lib/storage";
import { showToast } from "@/lib/dom";
import { isNativePlatform, NativeFilePicker, blobToBase64 } from "@/lib/native-file-picker";
import { t } from "@/lib/i18n";

export function isFileSystemAccessSupported(): boolean {
  if (isNativePlatform()) return true;
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

export function isDesktopWithFileSystemAccess(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  const isMobile =
    /iPad|iPhone|iPod|Android/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return !isMobile && isFileSystemAccessSupported();
}

export async function promptForSaveHandle(
  suggestedName?: string
): Promise<FileSystemFileHandle | null> {
  if (isNativePlatform()) return null;
  if (!isFileSystemAccessSupported()) return null;
  try {
    const baseName = (suggestedName || state.currentFileName || "pattern").replace(/\.[^/.]+$/, "");
    const handle = await (window as any).showSaveFilePicker({
      suggestedName: `${baseName}.svg`,
      types: [
        {
          description: t("Files.svgFiles"),
          accept: { "image/svg+xml": [".svg"] },
        },
      ],
    });
    state.fileHandle = handle;
    return handle;
  } catch (err: any) {
    if (err.name === "AbortError") throw err;
    console.error("Save picker failed:", err);
    return null;
  }
}

export async function saveFileDirectly(
  content: string,
  suggestedName?: string,
  options?: { silent?: boolean }
): Promise<boolean> {
  const silent = Boolean(options?.silent);

  if (isNativePlatform()) {
    if (silent) return false;
    try {
      const baseName = (suggestedName || state.currentFileName || "pattern").replace(/\.[^/.]+$/, "");
      const fileName = `${baseName}.svg`;
      const blob = new Blob([content], { type: "image/svg+xml" });
      const base64 = await blobToBase64(blob);
      await NativeFilePicker.saveFile({
        name: fileName,
        mimeType: "image/svg+xml",
        data: base64,
      });

      state.currentSvg = content;
      state.currentFileName = fileName;
      const file = new File([content], fileName, { type: "image/svg+xml" });
      state.fileData = file;
      state.thumbnail = content;
      await saveFileToIDB(file, content);
      const { invalidateLoadViewCache } = await import("@/views/load");
      invalidateLoadViewCache();

      showToast(t("Files.savedTo").replace("{name}", fileName));
      return true;
    } catch (err: any) {
      if (err?.message?.includes("cancel") || err === "User cancelled file save") {
        return false;
      }
      console.error("Native save failed:", err);
      showToast(t("Files.saveFailed"));
      return false;
    }
  }

  let handle = state.fileHandle;
  if (handle && !(handle as any).name?.toLowerCase().endsWith(".svg")) {
    handle = null;
    state.fileHandle = null;
  }

  if (!handle) {
    if (silent || !isFileSystemAccessSupported() || (typeof navigator !== "undefined" && navigator.webdriver)) {
      return false;
    }
    try {
      handle = await promptForSaveHandle(suggestedName);
      if (handle?.name) {
        state.currentFileName = handle.name;
      }
    } catch (err: any) {
      if (err.name === "AbortError") return false;
      showToast(t("Files.pickerFailed"));
      return false;
    }
  }

  if (!handle) return false;

  try {
    if ((handle as any).queryPermission) {
      let status = await (handle as any).queryPermission({ mode: "readwrite" });
      if (status !== "granted") {
        if (silent) return false;
        if ((handle as any).requestPermission) {
          status = await (handle as any).requestPermission({ mode: "readwrite" });
        }
      }
      if (status !== "granted") {
        if (!silent) showToast(t("Files.permissionDenied"));
        return false;
      }
    } else if ((handle as any).requestPermission) {
      if (silent) return false;
      const status = await (handle as any).requestPermission({ mode: "readwrite" });
      if (status !== "granted") {
        showToast(t("Files.permissionDenied"));
        return false;
      }
    }

    const writable = await (handle as any).createWritable();
    await writable.write(content);
    await writable.close();

    state.fileHandle = handle;
    state.currentSvg = content;
    const fileName = handle.name || state.currentFileName || suggestedName || "pattern.svg";
    state.currentFileName = fileName;
    const file = new File([content], fileName, { type: "image/svg+xml", lastModified: Date.now() });
    state.fileData = file;
    state.thumbnail = content;
    await saveFileToIDB(file, content, handle);
    const { invalidateLoadViewCache } = await import("@/views/load");
    invalidateLoadViewCache();

    if (!silent) {
      showToast(t("Files.savedTo").replace("{name}", fileName));
    }
    return true;
  } catch (err: any) {
    console.error("Failed to write to file:", err);
    if (!silent) {
      showToast(t("Files.saveFailed"));
    }
    return false;
  }
}
