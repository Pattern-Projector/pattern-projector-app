import { describe, test, expect, vi, beforeEach } from "vitest";
import { isFileSystemAccessSupported, saveFileDirectly } from "./file-system";
import { state } from "@/state";

vi.mock("@/lib/storage", () => ({
  saveFileToIDB: vi.fn().mockResolvedValue({ id: "mock-id", name: "test.svg" }),
}));

vi.mock("@/lib/dom", () => ({
  showToast: vi.fn(),
}));

describe("file-system", () => {
  beforeEach(() => {
    state.fileHandle = null;
    state.currentFileName = "test.svg";
    state.currentSvg = null;
    vi.clearAllMocks();
  });

  test("isFileSystemAccessSupported returns boolean based on window support", () => {
    (window as any).showSaveFilePicker = vi.fn();
    expect(isFileSystemAccessSupported()).toBe(true);

    delete (window as any).showSaveFilePicker;
    expect(isFileSystemAccessSupported()).toBe(false);
  });

  test("saveFileDirectly writes to existing fileHandle without prompting picker", async () => {
    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const mockHandle = {
      name: "existing.svg",
      requestPermission: vi.fn().mockResolvedValue("granted"),
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };

    state.fileHandle = mockHandle as any;
    const pickerSpy = vi.fn();
    (window as any).showSaveFilePicker = pickerSpy;

    const result = await saveFileDirectly("<svg>test</svg>");

    expect(result).toBe(true);
    expect(pickerSpy).not.toHaveBeenCalled();
    expect(mockHandle.createWritable).toHaveBeenCalled();
    expect(mockWritable.write).toHaveBeenCalledWith("<svg>test</svg>");
    expect(mockWritable.close).toHaveBeenCalled();
    expect(state.currentSvg).toBe("<svg>test</svg>");
  });

  test("saveFileDirectly prompts showSaveFilePicker when no fileHandle exists", async () => {
    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const mockHandle = {
      name: "new.svg",
      requestPermission: vi.fn().mockResolvedValue("granted"),
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };

    (window as any).showSaveFilePicker = vi.fn().mockResolvedValue(mockHandle);

    const result = await saveFileDirectly("<svg>new</svg>", "new.svg");

    expect(result).toBe(true);
    expect((window as any).showSaveFilePicker).toHaveBeenCalled();
    expect(state.fileHandle).toBe(mockHandle);
    expect(state.currentFileName).toBe("new.svg");
    expect(mockWritable.write).toHaveBeenCalledWith("<svg>new</svg>");
  });

  test("saveFileDirectly returns false if user aborts file picker", async () => {
    const abortErr = new Error("User canceled");
    abortErr.name = "AbortError";
    (window as any).showSaveFilePicker = vi.fn().mockRejectedValue(abortErr);

    const result = await saveFileDirectly("<svg>canceled</svg>");

    expect(result).toBe(false);
    expect(state.fileHandle).toBeNull();
  });

  test("saveFileDirectly checks queryPermission before requestPermission", async () => {
    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };

    const mockHandle = {
      name: "granted.svg",
      queryPermission: vi.fn().mockResolvedValue("granted"),
      requestPermission: vi.fn(),
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };

    state.fileHandle = mockHandle as any;
    const result = await saveFileDirectly("<svg>granted</svg>");

    expect(result).toBe(true);
    expect(mockHandle.queryPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(mockHandle.requestPermission).not.toHaveBeenCalled();
    expect(mockWritable.write).toHaveBeenCalledWith("<svg>granted</svg>");
  });

  test("saveFileDirectly returns false if permission is denied", async () => {
    const mockHandle = {
      name: "denied.svg",
      queryPermission: vi.fn().mockResolvedValue("prompt"),
      requestPermission: vi.fn().mockResolvedValue("denied"),
      createWritable: vi.fn(),
    };

    state.fileHandle = mockHandle as any;
    const result = await saveFileDirectly("<svg>denied</svg>");

    expect(result).toBe(false);
    expect(mockHandle.createWritable).not.toHaveBeenCalled();
  });

  test("saveFileDirectly discards non-svg handle and prompts picker for svg", async () => {
    const mockPdfHandle = {
      name: "pattern.pdf",
    };
    state.fileHandle = mockPdfHandle as any;

    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };
    const mockSvgHandle = {
      name: "pattern.svg",
      requestPermission: vi.fn().mockResolvedValue("granted"),
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };
    (window as any).showSaveFilePicker = vi.fn().mockResolvedValue(mockSvgHandle);

    const result = await saveFileDirectly("<svg>content</svg>", "pattern.svg");
    expect(result).toBe(true);
    expect((window as any).showSaveFilePicker).toHaveBeenCalled();
    expect(state.fileHandle).toBe(mockSvgHandle);
  });
});
