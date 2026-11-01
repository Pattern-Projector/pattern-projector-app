import { registerPlugin, Capacitor } from "@capacitor/core";

export interface NativeFilePickerPlugin {
  pickFile(): Promise<{ name: string; mimeType: string; data: string }>;
  saveFile(options: { name: string; mimeType?: string; data: string }): Promise<{ success: boolean; uri?: string; url?: string }>;
}

export const NativeFilePicker = registerPlugin<NativeFilePickerPlugin>("NativeFilePicker");

export function isNativePlatform(): boolean {
  return typeof Capacitor !== "undefined" && typeof Capacitor.isNativePlatform === "function" && Capacitor.isNativePlatform();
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
