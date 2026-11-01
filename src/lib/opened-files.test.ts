import { describe, it, expect, vi, beforeEach } from "vitest";

const listeners: Record<string, (file: any) => void> = {};
vi.mock("@/lib/native-file-picker", async (orig) => ({
  ...(await orig<typeof import("@/lib/native-file-picker")>()),
  NativeFilePicker: {
    addListener: vi.fn(async (event: string, fn: (file: any) => void) => {
      listeners[event] = fn;
      return { remove: vi.fn() };
    }),
  },
}));
const handleFileSelection = vi.fn(async () => {});
vi.mock("@/lib/file-utils", () => ({ handleFileSelection }));
vi.mock("@/views/load", () => ({ invalidateLoadViewCache: vi.fn() }));

describe("patterns opened from other apps", () => {
  beforeEach(() => handleFileSelection.mockClear());

  it("loads a file handed over by Files, Open with or Share like a picked file", async () => {
    const { initOpenedFiles } = await import("./opened-files");
    initOpenedFiles();
    await Promise.resolve();
    expect(listeners.fileOpened).toBeTypeOf("function");

    listeners.fileOpened({ name: "skirt.pdf", mimeType: "application/pdf", data: btoa("%PDF-1.4") });
    await vi.waitFor(() => expect(handleFileSelection).toHaveBeenCalledTimes(1));
    const file = (handleFileSelection.mock.calls[0] as any[])[0] as File;
    expect(file.name).toBe("skirt.pdf");
    expect(file.type).toBe("application/pdf");
  });

  it("ignores an empty file", async () => {
    const { openNativeFile } = await import("./opened-files");
    await openNativeFile({ name: "x.pdf", mimeType: "application/pdf", data: "" });
    expect(handleFileSelection).not.toHaveBeenCalled();
  });
});
