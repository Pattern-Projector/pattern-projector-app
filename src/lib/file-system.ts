import { state } from "@/state";
import { saveFileToIDB } from "@/lib/storage";
import { showToast } from "@/lib/dom";

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== "undefined" && "showSaveFilePicker" in window;
}

export async function saveFileDirectly(
  content: string,
  suggestedName?: string
): Promise<boolean> {
  let handle = state.fileHandle;

  if (!handle) {
    if (!isFileSystemAccessSupported()) {
      return false;
    }
    try {
      const defaultName = suggestedName || state.currentFileName || "pattern.svg";
      handle = await (window as any).showSaveFilePicker({
        suggestedName: defaultName.endsWith(".svg") ? defaultName : `${defaultName}.svg`,
        types: [
          {
            description: "SVG Files",
            accept: { "image/svg+xml": [".svg"] },
          },
        ],
      });
      state.fileHandle = handle;
      if (handle?.name) {
        state.currentFileName = handle.name;
      }
    } catch (err: any) {
      if (err.name === "AbortError") return false;
      console.error("Save picker failed:", err);
      showToast("Could not open file picker");
      return false;
    }
  }

  if (!handle) return false;

  try {
    if ((handle as any).requestPermission) {
      const status = await (handle as any).requestPermission({ mode: "readwrite" });
      if (status !== "granted") {
        showToast("Permission denied to save file");
        return false;
      }
    }

    const writable = await (handle as any).createWritable();
    await writable.write(content);
    await writable.close();

    state.currentSvg = content;
    const fileName = state.currentFileName || handle.name || "pattern.svg";
    const file = new File([content], fileName, { type: "image/svg+xml" });
    state.fileData = file;
    await saveFileToIDB(file);

    showToast(`Saved to ${fileName}`);
    return true;
  } catch (err: any) {
    console.error("Failed to write to file:", err);
    showToast("Failed to save to file");
    return false;
  }
}
