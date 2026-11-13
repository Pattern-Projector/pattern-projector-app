import { state } from "@/state";

export interface RecentFile {
  id: string;
  name: string;
  mimeType: string;
  lastOpened: number;
  data: Blob;
  thumbnail?: string;
  handle?: FileSystemFileHandle;
  metadata?: {
    settings?: unknown;
    layers?: unknown[];
    lineStyles?: unknown[];
    pageSizes?: { width: number; height: number }[];
    projectSettings?: unknown;
    traceSettings?: unknown;
    editSettings?: unknown;
    importSettings?: unknown;
  };
}

const DB_NAME = "PatternProjectorDB";
const STORE_NAME = "files";
export const MAX_RECENT_FILES = 11;

let idbDisabledCache: boolean | null = null;

export async function isIndexedDBDisabled(): Promise<boolean> {
  if (idbDisabledCache !== null) return idbDisabledCache;
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open("test-idb-disabled");
      request.onsuccess = () => {
        idbDisabledCache = false;
        request.result.close();
        indexedDB.deleteDatabase("test-idb-disabled");
        resolve(false);
      };
      request.onerror = (e) => {
        e.preventDefault();
        idbDisabledCache = true;
        resolve(true);
      };
    } catch (e) {
      idbDisabledCache = true;
      resolve(true);
    }
  });
}


async function getDB() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAllRecordsSummary(db: IDBDatabase): Promise<Array<Omit<RecentFile, "data"> & { evicted?: boolean }>> {
  return new Promise((resolve) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const results: Array<Omit<RecentFile, "data"> & { evicted?: boolean }> = [];

    store.openCursor().onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result;
      if (cursor) {
        const { data, ...rest } = cursor.value;
        results.push({ ...rest, evicted: Boolean(cursor.value.evicted || data == null) });
        cursor.continue();
      } else {
        resolve(results.sort((a, b) => b.lastOpened - a.lastOpened));
      }
    };
  });
}

function evictRecordInStore(store: IDBObjectStore, record: Omit<RecentFile, "data">) {
  if (record.metadata && Object.keys(record.metadata).length > 0) {
    store.put({
      id: record.id,
      name: record.name,
      mimeType: record.mimeType,
      lastOpened: record.lastOpened,
      data: null,
      thumbnail: undefined,
      evicted: true,
      metadata: record.metadata,
      handle: (record as any).handle,
    });
  } else {
    store.delete(record.id);
  }
}

export async function saveFileToIDB(
  file: File,
  thumbnail?: string,
  handle?: FileSystemFileHandle,
): Promise<RecentFile> {
  const db = await getDB();
  const allRecords = await getAllRecordsSummary(db);
  const existing = allRecords.find((f) => f.name === file.name);

  // crypto.randomUUID requires a secure context (HTTPS or localhost).
  // We provide a fallback for debugging over local IP addresses.
  const id = existing
    ? existing.id
    : typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : Date.now().toString(36) + Math.random().toString(36).substring(2);

  // Convert to ArrayBuffer for reliable storage in iOS Safari / WebKit IDB
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (err) {
    buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    }).catch(() => new ArrayBuffer(0));
  }

  const fileHandle = handle || (state.fileHandle && state.fileHandle.name === file.name ? state.fileHandle : (existing as any)?.handle);

  const recordToStore: any = {
    id,
    name: file.name,
    mimeType: file.type,
    lastOpened: Date.now(),
    data: buffer,
    evicted: false,
    thumbnail: thumbnail || existing?.thumbnail,
    metadata: existing?.metadata,
  };
  if (fileHandle) {
    recordToStore.handle = fileHandle;
  }

  const returnedFile: RecentFile = {
    ...recordToStore,
    data: file,
  };

  const putRecord = async (record: any): Promise<void> => {
    return new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => {
        if (transaction.error?.name === "QuotaExceededError") {
          reject(new Error("QuotaExceededError"));
        } else {
          reject(transaction.error);
        }
      };
    });
  };

  const safePutRecord = async (record: any): Promise<void> => {
    try {
      await putRecord(record);
    } catch (err: any) {
      if (record.handle && (err?.name === "DataCloneError" || err?.message?.includes("DataCloneError"))) {
        delete record.handle;
        await putRecord(record);
      } else {
        throw err;
      }
    }
  };

  let saved: RecentFile;
  try {
    await safePutRecord(recordToStore);
    saved = returnedFile;
  } catch (error: any) {
    if (error instanceof Error && (error.message === "QuotaExceededError" || error.name === "QuotaExceededError")) {
      // If we hit quota, evict the oldest file's heavy data (preserving its metadata) and retry once
      const allFiles = await getAllRecentFiles();
      if (allFiles.length > 0) {
        // Sort ascending by lastOpened to get the oldest
        const sorted = [...allFiles].sort((a, b) => a.lastOpened - b.lastOpened);
        await new Promise<void>((resolve, reject) => {
          const evictTx = db.transaction(STORE_NAME, "readwrite");
          evictRecordInStore(evictTx.objectStore(STORE_NAME), sorted[0]);
          evictTx.oncomplete = () => resolve();
          evictTx.onerror = () => reject(evictTx.error);
        });
        
        await safePutRecord(recordToStore);
        saved = returnedFile;
      } else {
        throw new Error("Cannot save file: Insufficient storage quota.");
      }
    } else {
      throw error;
    }
  }

  // Enforce limit: evict heavy file data for oldest files beyond MAX_RECENT_FILES while keeping their metadata
  const allFiles = await getAllRecentFiles();
  if (allFiles.length > MAX_RECENT_FILES) {
    const toEvict = allFiles.slice(MAX_RECENT_FILES);
    await new Promise<void>((resolve) => {
      const evictTransaction = db.transaction(STORE_NAME, "readwrite");
      const store = evictTransaction.objectStore(STORE_NAME);
      toEvict.forEach((f) => evictRecordInStore(store, f));
      evictTransaction.oncomplete = () => resolve();
      evictTransaction.onerror = () => resolve();
    });
  }

  return saved;
}

export async function updateFileMetadata(fileName: string, metadata: RecentFile["metadata"]): Promise<void> {
  const db = await getDB();
  const transaction = db.transaction(STORE_NAME, "readwrite");
  const store = transaction.objectStore(STORE_NAME);
  
  return new Promise((resolve) => {
    const request = store.openCursor();
    request.onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result;
      if (cursor) {
        if (cursor.value.name.trim() === fileName.trim() || cursor.value.id === fileName.trim()) {
          const updated = { ...cursor.value, metadata: { ...cursor.value.metadata, ...metadata } };
          const updateReq = cursor.update(updated);
          updateReq.onsuccess = () => resolve();
          updateReq.onerror = () => { console.error("[Storage] Update failed", updateReq.error); resolve(); };
        } else {
          cursor.continue();
        }
      } else {
        resolve();
      }
    };
  });
}

/**
 * Takes a pattern off the active projects. Its saved settings stay, so they come back if it's
 * opened again. The file on disk isn't touched.
 */
export async function removeFileFromIDB(id: string): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(id);
    request.onsuccess = () => {
      if (request.result) evictRecordInStore(store, request.result);
    };
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function clearAllRecentFiles(): Promise<void> {
  let db: IDBDatabase;
  try {
    db = await getDB();
  } catch (e) {
    return;
  }
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.clear();
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

/**
 * Returns all recent files excluding the heavy 'data' Blob for performance.
 */
export async function getAllRecentFiles(): Promise<Omit<RecentFile, "data">[]> {
  let db: IDBDatabase;
  try {
    db = await getDB();
  } catch (e) {
    return [];
  }
  return new Promise((resolve) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const results: Omit<RecentFile, "data">[] = [];

    store.openCursor().onsuccess = (event) => {
      const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result;
      if (cursor) {
        if (!cursor.value.evicted && cursor.value.data != null) {
          const { data, evicted, ...metadata } = cursor.value;
          results.push(metadata);
        }
        cursor.continue();
      } else {
        resolve(results.sort((a, b) => b.lastOpened - a.lastOpened));
      }
    };
  });
}

/**
 * Returns preserved metadata for a file by name or id, even if its heavy file data was evicted from recents.
 */
export async function getFileMetadata(fileNameOrId: string): Promise<RecentFile["metadata"] | undefined> {
  let db: IDBDatabase;
  try {
    db = await getDB();
  } catch (e) {
    return undefined;
  }
  const all = await getAllRecordsSummary(db);
  const match = all.find((f) => f.name.trim() === fileNameOrId.trim() || f.id === fileNameOrId.trim());
  return match?.metadata;
}

export async function getFileById(id: string): Promise<RecentFile | undefined> {
  const db = await getDB();
  const transaction = db.transaction(STORE_NAME, "readonly");
  return new Promise((resolve) => {
    const request = transaction.objectStore(STORE_NAME).get(id);
    request.onsuccess = async () => {
      const result = request.result;
      if (!result) {
        resolve(undefined);
        return;
      }
      if (result.data instanceof ArrayBuffer) {
        result.data = new File([result.data], result.name, {
          type: result.mimeType,
          lastModified: result.lastOpened,
        });
      } else if (result.data instanceof Blob) {
        try {
          const buf = await result.data.arrayBuffer();
          result.data = new File([buf], result.name, {
            type: result.mimeType,
            lastModified: result.lastOpened,
          });
        } catch (e) {
          console.warn("[Storage] Failed to read Blob from IDB, using thumbnail fallback:", e);
          if (result.thumbnail && (result.name.endsWith(".svg") || result.mimeType.includes("svg"))) {
            result.data = new File([result.thumbnail], result.name, {
              type: "image/svg+xml",
              lastModified: result.lastOpened,
            });
          }
        }
      }
      resolve(result);
    };
  });
}

/*
 * Import settings (stitching, layers, line styles) for each file by name. Kept apart from the
 * library: a PDF being imported isn't in the library, and its settings should outlive it, so the
 * next import of the same file starts where the last one left off.
 */
const IMPORTS_DB_NAME = "PatternProjectorImports";
const IMPORTS_STORE_NAME = "settings";
// The most files whose settings are kept; the longest unused go first.
const MAX_IMPORT_SETTINGS = 100;

type ImportSettings = NonNullable<RecentFile["metadata"]>;

function getImportsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IMPORTS_DB_NAME, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(IMPORTS_STORE_NAME, { keyPath: "name" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveImportSettings(fileName: string, settings: ImportSettings): Promise<void> {
  if (!fileName) return;
  try {
    const db = await getImportsDB();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(IMPORTS_STORE_NAME, "readwrite");
      const store = transaction.objectStore(IMPORTS_STORE_NAME);
      store.put({ name: fileName.trim(), savedAt: Date.now(), settings });
      const all = store.getAll();
      all.onsuccess = () => {
        const records = all.result as { name: string; savedAt: number }[];
        if (records.length <= MAX_IMPORT_SETTINGS) return;
        records
          .sort((a, b) => b.savedAt - a.savedAt)
          .slice(MAX_IMPORT_SETTINGS)
          .forEach((r) => store.delete(r.name));
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  } catch (err) {
    console.warn("[Storage] Couldn't save import settings", err);
  }
}

export async function loadImportSettings(fileName: string): Promise<ImportSettings | undefined> {
  if (!fileName) return undefined;
  try {
    const db = await getImportsDB();
    const record = await new Promise<{ settings?: ImportSettings } | undefined>((resolve, reject) => {
      const request = db.transaction(IMPORTS_STORE_NAME, "readonly").objectStore(IMPORTS_STORE_NAME).get(fileName.trim());
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return record?.settings;
  } catch (err) {
    console.warn("[Storage] Couldn't read import settings", err);
    return undefined;
  }
}
