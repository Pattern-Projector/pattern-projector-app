import { NativeFilePicker, base64ToFile, type NativeFile } from "@/lib/native-file-picker";
import { handleFileSelection } from "@/lib/file-utils";
import { addInboxItem, drainInbox } from "@/lib/storage";
import { invalidateLoadViewCache } from "@/views/load";
import { state } from "@/state";

/** Loads a pattern handed to the app from Files, "Open with" or the share sheet. */
export async function openNativeFile(file: NativeFile) {
  if (!file?.data) return;
  const pattern = base64ToFile(file.data, file.name, file.mimeType);
  const data = await pattern.arrayBuffer();
  await addInboxItem({
    name: pattern.name,
    type: pattern.type,
    data,
    receivedAt: Date.now(),
  });
  const items = await drainInbox();
  for (const item of items) {
    const f = new File([item.data], item.name, { type: item.type, lastModified: item.receivedAt });
    await handleFileSelection(f, () => {
      invalidateLoadViewCache();
      state.triggerNotify();
    });
  }
}

/** Native apps only: listen for patterns opened from outside the app. */
export function initOpenedFiles() {
  NativeFilePicker.addListener("fileOpened", (file) => {
    openNativeFile(file).catch((err) => console.error("Could not open the shared pattern:", err));
  }).catch((err) => console.warn("Opening files from other apps is unavailable:", err));
}
