import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { isNativeApp } from "@/lib/dom";

export interface NativeFile {
  ref?: string;
  name: string;
  mimeType: string;
  data: string;
}

interface NativeFilePickerPlugin {
  open(): Promise<NativeFile>;
  create(options: { name: string; mimeType?: string; data?: string }): Promise<{ ref?: string; name: string }>;
  /** Android only: sends part of the file for the next create, as base64. */
  stage(options: { index: number; data: string }): Promise<void>;
  read(options: { ref: string }): Promise<NativeFile>;
  write(options: { ref: string; data: string }): Promise<{ lastModified?: number }>;
  release(options: { ref: string }): Promise<void>;
  /**
   * A pattern opened from outside the app: "Open in Pattern Projector" from Files or another app
   * (iOS), or "Open with" / "Share" (Android). Fires for files that launched the app, too.
   */
  addListener(eventName: "fileOpened", listener: (file: NativeFile) => void): Promise<PluginListenerHandle>;
}

export const NativeFilePicker = registerPlugin<NativeFilePickerPlugin>("NativeFilePicker");

export function isNativePlatform(): boolean {
  return isNativeApp();
}

export function base64ToFile(base64: string, fileName: string, mimeType: string): File {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new File([bytes], fileName, { type: mimeType || "application/octet-stream" });
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result as string;
      const commaIdx = res.indexOf(",");
      resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// A multiple of 4, so each piece is valid base64 on its own.
const STAGE_CHUNK_LENGTH = 1024 * 1024;

/**
 * Asks where to save a file, then saves it. On Android the data is sent in pieces first: Android
 * crashes the app if the call that opens the save screen is large.
 */
export async function createNativeFile(
  name: string,
  mimeType: string,
  base64: string,
): Promise<{ ref?: string; name: string }> {
  if (Capacitor.getPlatform() !== "android") {
    return NativeFilePicker.create({ name, mimeType, data: base64 });
  }
  for (let i = 0, index = 0; i < base64.length || index === 0; i += STAGE_CHUNK_LENGTH, index++) {
    await NativeFilePicker.stage({ index, data: base64.slice(i, i + STAGE_CHUNK_LENGTH) });
  }
  return NativeFilePicker.create({ name, mimeType });
}
