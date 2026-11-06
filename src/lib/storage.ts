export interface RecentFile {
  id: string;
  name: string;
  mimeType: string;
  lastOpened: number;
  data: Blob;
  thumbnail?: string;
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
const MAX_RECENT_FILES = 12;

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

export async function saveFileToIDB(
  file: File,
  thumbnail?: string,
): Promise<RecentFile> {
  const db = await getDB();
  const existingFiles = await getAllRecentFiles();
  const existing = existingFiles.find((f) => f.name === file.name);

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

  const recordToStore = {
    id,
    name: file.name,
    mimeType: file.type,
    lastOpened: Date.now(),
    data: buffer,
    thumbnail: thumbnail || existing?.thumbnail,
    metadata: existing?.metadata,
  };

  const returnedFile: RecentFile = {
    ...recordToStore,
    data: file,
  };

  let saved: RecentFile;
  try {
    saved = await new Promise<RecentFile>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(recordToStore);
      transaction.oncomplete = () => resolve(returnedFile);
      transaction.onerror = () => {
        if (transaction.error?.name === "QuotaExceededError") {
          reject(new Error("QuotaExceededError"));
        } else {
          reject(transaction.error);
        }
      };
    });
  } catch (error: any) {
    if (error instanceof Error && (error.message === "QuotaExceededError" || error.name === "QuotaExceededError")) {
      // If we hit quota, try to delete the oldest file and retry once
      const allFiles = await getAllRecentFiles();
      if (allFiles.length > 0) {
        // Sort ascending by lastOpened to get the oldest
        const sorted = [...allFiles].sort((a, b) => a.lastOpened - b.lastOpened);
        await deleteFileFromIDB(sorted[0].id);
        
        saved = await new Promise<RecentFile>((resolve, reject) => {
          const transaction = db.transaction(STORE_NAME, "readwrite");
          transaction.objectStore(STORE_NAME).put(recordToStore);
          transaction.oncomplete = () => resolve(returnedFile);
          transaction.onerror = () => reject(transaction.error);
        });
      } else {
        throw new Error("Cannot save file: Insufficient storage quota.");
      }
    } else {
      throw error;
    }
  }

  // Enforce limit: remove oldest files if we exceed MAX_RECENT_FILES
  const allFiles = await getAllRecentFiles();
  if (allFiles.length > MAX_RECENT_FILES) {
    const toDelete = allFiles.slice(MAX_RECENT_FILES);
    const deleteTransaction = db.transaction(STORE_NAME, "readwrite");
    const store = deleteTransaction.objectStore(STORE_NAME);
    toDelete.forEach((f) => store.delete(f.id));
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

export async function deleteFileFromIDB(id: string): Promise<void> {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(id);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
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
        const { data, ...metadata } = cursor.value;
        results.push(metadata);
        cursor.continue();
      } else {
        resolve(results.sort((a, b) => b.lastOpened - a.lastOpened));
      }
    };
  });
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
