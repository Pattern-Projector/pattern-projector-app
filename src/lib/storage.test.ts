import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import {
  saveFileToIDB,
  getAllRecentFiles,
  removeFileFromIDB,
  clearAllRecentFiles,
  getFileById,
  getFileMetadata,
  updateFileMetadata,
  saveImportSettings,
  loadImportSettings,
  MAX_RECENT_FILES,
} from "@/lib/storage";

describe("Storage Logic", () => {
  let currentTime = 10000;

  beforeEach(async () => {
    // Clear the database before each test
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("PatternProjectorDB", 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore("files", { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("files", "readwrite");
      const store = tx.objectStore("files");
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    vi.spyOn(Date, "now").mockImplementation(() => currentTime);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should save a file and retrieve it from the recent list", async () => {
    const mockFile = new File(["dummy content"], "test-pattern.pdf", {
      type: "application/pdf",
    });

    const saved = await saveFileToIDB(mockFile);
    expect(saved.id).toBeDefined();
    expect(saved.name).toBe("test-pattern.pdf");
    expect(saved.data).toBe(mockFile);

    const recents = await getAllRecentFiles();
    expect(recents.length).toBe(1);
    expect(recents[0].name).toBe("test-pattern.pdf");
    expect(recents[0].id).toBe(saved.id);
  });

  it("should save and retrieve file handle when provided", async () => {
    const mockFile = new File(["<svg></svg>"], "pattern.svg", {
      type: "image/svg+xml",
    });
    const mockHandle = { name: "pattern.svg", kind: "file" } as any;

    const saved = await saveFileToIDB(mockFile, "<svg></svg>", mockHandle);
    expect(saved.handle).toBe(mockHandle);

    const retrieved = await getFileById(saved.id);
    expect(retrieved).toBeDefined();
    expect(retrieved?.handle).toEqual(mockHandle);
  });

  it("should prevent duplicate files in the list by updating existing entries", async () => {
    const fileName = "unique-pattern.pdf";
    const file1 = new File(["content 1"], fileName, {
      type: "application/pdf",
    });
    const file2 = new File(["content 2"], fileName, {
      type: "application/pdf",
    });

    const saved1 = await saveFileToIDB(file1);

    const saved2 = await saveFileToIDB(file2);
    const updatedList = await getAllRecentFiles();

    expect(updatedList.length).toBe(1);
    expect(updatedList[0].name).toBe(fileName);
    expect(updatedList[0].id).toBe(saved1.id);
    expect(saved2.id).toBe(saved1.id);
  });

  it("should enforce MAX_RECENT_FILES limit by evicting oldest file data while preserving its metadata", async () => {
    for (let i = 0; i < MAX_RECENT_FILES + 2; i++) {
      currentTime += 100;
      const file = new File([`content ${i}`], `file-${i}.pdf`, { type: "application/pdf" });
      await saveFileToIDB(file);
      if (i === 0) {
        await updateFileMetadata("file-0.pdf", { projectSettings: { zoom: 1.75 } });
      }
    }

    const recents = await getAllRecentFiles();
    expect(recents.length).toBe(MAX_RECENT_FILES);
    // The oldest files (file-0.pdf, file-1.pdf) should have been evicted from the recent list.
    const fileNames = recents.map((r) => r.name);
    expect(fileNames).not.toContain("file-0.pdf");
    expect(fileNames).not.toContain("file-1.pdf");
    expect(fileNames).toContain(`file-${MAX_RECENT_FILES + 1}.pdf`);

    // Metadata for evicted file-0.pdf should still be preserved!
    const preservedMeta = await getFileMetadata("file-0.pdf");
    expect(preservedMeta).toEqual({ projectSettings: { zoom: 1.75 } });

    // Re-importing file-0.pdf should restore its preserved metadata automatically
    currentTime += 100;
    const reimported = await saveFileToIDB(
      new File(["new content 0"], "file-0.pdf", { type: "application/pdf" }),
    );
    expect(reimported.metadata).toEqual({ projectSettings: { zoom: 1.75 } });
  });

  it("should handle QuotaExceededError by deleting oldest and retrying", async () => {
    // Add two files
    currentTime += 100;
    const file1 = new File(["content 1"], "file-old.pdf", { type: "application/pdf" });
    await saveFileToIDB(file1);

    currentTime += 100;
    const file2 = new File(["content 2"], "file-mid.pdf", { type: "application/pdf" });
    await saveFileToIDB(file2);

    currentTime += 100;

    // Mock indexeddb put request to throw QuotaExceededError on the first call, then succeed
    const originalPut = IDBObjectStore.prototype.put;
    let putCallCount = 0;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value: any, key?: IDBValidKey) {
      if (value && value.name === "file-new.pdf") {
        putCallCount++;
        if (putCallCount === 1) {
          const error = new Error("QuotaExceededError");
          error.name = "QuotaExceededError";
          if (this.transaction) {
            Object.defineProperty(this.transaction, 'error', { value: error, configurable: true });
            // Simulate the error event being dispatched on the transaction
            setTimeout(() => {
              if (this.transaction && this.transaction.onerror) {
                 this.transaction.onerror(new Event("error") as any);
              }
            }, 0);
          }
          return { readyState: "done" } as IDBRequest;
        }
      }
      return originalPut.call(this, value, key);
    });

    const file3 = new File(["content 3"], "file-new.pdf", { type: "application/pdf" });
    const saved = await saveFileToIDB(file3);

    expect(saved.name).toBe("file-new.pdf");
    
    // file-old.pdf should be deleted
    const recents = await getAllRecentFiles();
    expect(recents.length).toBe(2);
    const fileNames = recents.map((r) => r.name);
    expect(fileNames).not.toContain("file-old.pdf");
    expect(fileNames).toContain("file-mid.pdf");
    expect(fileNames).toContain("file-new.pdf");
  });

  it("takes a file off the recents with removeFileFromIDB", async () => {
    const file = new File(["content"], "test.pdf", { type: "application/pdf" });
    const saved = await saveFileToIDB(file);
    
    let recents = await getAllRecentFiles();
    expect(recents.length).toBe(1);

    await removeFileFromIDB(saved.id);

    recents = await getAllRecentFiles();
    expect(recents.length).toBe(0);
  });

  it("keeps a removed file's metadata", async () => {
    const file = new File(["content"], "kept.svg", { type: "image/svg+xml" });
    const saved = await saveFileToIDB(file);
    await updateFileMetadata("kept.svg", { projectSettings: { zoom: 2 } });

    await removeFileFromIDB(saved.id);

    expect(await getAllRecentFiles()).toHaveLength(0);
    expect(await getFileMetadata("kept.svg")).toEqual({ projectSettings: { zoom: 2 } });
  });

  it("should return files sorted by lastOpened descending from getAllRecentFiles", async () => {
    currentTime += 100;
    const file1 = new File(["1"], "1.pdf", { type: "application/pdf" });
    await saveFileToIDB(file1);
    
    currentTime += 100;
    const file2 = new File(["2"], "2.pdf", { type: "application/pdf" });
    await saveFileToIDB(file2);

    currentTime += 100;
    const file3 = new File(["3"], "3.pdf", { type: "application/pdf" });
    await saveFileToIDB(file3);

    const recents = await getAllRecentFiles();
    expect(recents.length).toBe(3);
    expect(recents[0].name).toBe("3.pdf");
    expect(recents[1].name).toBe("2.pdf");
    expect(recents[2].name).toBe("1.pdf");
  });

  it("should exclude the heavy data blob from getAllRecentFiles", async () => {
    const file = new File(["dummy content"], "test.pdf", { type: "application/pdf" });
    await saveFileToIDB(file);

    const recents = await getAllRecentFiles();
    expect(recents.length).toBe(1);
    expect((recents[0] as any).data).toBeUndefined();
  });

  it("should return correct file from getFileById", async () => {
    const file = new File(["dummy content"], "test.pdf", { type: "application/pdf" });
    const saved = await saveFileToIDB(file);

    const fetched = await getFileById(saved.id);
    expect(fetched).toBeDefined();
    expect(fetched?.id).toBe(saved.id);
    expect(fetched?.name).toBe("test.pdf");
    expect(fetched?.data).toBeDefined();
  });

  it("should return undefined for non-existent ID from getFileById", async () => {
    const fetched = await getFileById("non-existent-id");
    expect(fetched).toBeUndefined();
  });

  it("should update metadata for matching file name using updateFileMetadata", async () => {
    const file = new File(["dummy content"], "test.pdf", { type: "application/pdf" });
    const saved = await saveFileToIDB(file);

    const newMetadata = { settings: { zoom: 2 } };
    await updateFileMetadata("test.pdf", newMetadata);

    const fetched = await getFileById(saved.id);
    expect(fetched?.metadata).toEqual(newMetadata);
  });

  it("should do nothing for non-existent file name in updateFileMetadata", async () => {
    const file = new File(["dummy content"], "test.pdf", { type: "application/pdf" });
    const saved = await saveFileToIDB(file);

    await updateFileMetadata("wrong-name.pdf", { settings: { zoom: 2 } });

    const fetched = await getFileById(saved.id);
    expect(fetched?.metadata).toBeUndefined();
  });

  it("should clear all files when clearAllRecentFiles is called", async () => {
    const file1 = new File(["dummy 1"], "pattern1.svg", { type: "image/svg+xml" });
    const file2 = new File(["dummy 2"], "pattern2.svg", { type: "image/svg+xml" });
    await saveFileToIDB(file1);
    await saveFileToIDB(file2);

    expect((await getAllRecentFiles()).length).toBe(2);

    await clearAllRecentFiles();

    expect((await getAllRecentFiles()).length).toBe(0);
  });

  it("keeps a file's import settings without it being in the library", async () => {
    // A PDF being imported isn't saved to the library, but its stitching is kept for next time.
    await saveImportSettings("pattern.pdf", { importSettings: { currentLineCount: 3 } });
    expect(await getAllRecentFiles()).toHaveLength(0);
    expect(await loadImportSettings("pattern.pdf")).toEqual({ importSettings: { currentLineCount: 3 } });
    expect(await loadImportSettings("other.pdf")).toBeUndefined();

    await saveImportSettings("pattern.pdf", { importSettings: { currentLineCount: 4 } });
    expect(await loadImportSettings("pattern.pdf")).toEqual({ importSettings: { currentLineCount: 4 } });
  });
});
