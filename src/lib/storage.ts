import { STORAGE_KEYS } from "@/lib/storage-keys";

export const DB_NAME = "pattern-projector";
export const DB_VERSION = 3;
export const MAX_RECENT_FILES = 11;
const MAX_IMPORT_SETTINGS = 100;

export const STORE_PROJECTS = "projects";
export const STORE_CONTENT = "content";
export const STORE_IMPORT_SETTINGS = "importSettings";
export const STORE_CONFIG = "config";
export const STORE_INBOX = "inbox";

const LEGACY_DB_FILES = "PatternProjectorDB";
const LEGACY_DB_IMPORTS = "PatternProjectorImports";
const INBOX_CACHE_NAME = "pattern-projector-inbox";

export interface ProjectHome {
  fileName: string;
  savedRevision: number;
  fileLastModified: number;
  handle?: FileSystemFileHandle;
  nativeRef?: string;
  /** The file as the app last read or wrote it, to tell when it's changed somewhere else (newest-version.ts). */
  fileHash?: string;
  /** A version of the file the person passed over to keep theirs, so they aren't asked about it each time. */
  passedOverHash?: string;
}

export interface ProjectViewState {
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
  zoom?: number;
  panX?: number;
  panY?: number;
  /** The page shown in Project: the pattern, or a fabric laid out beside it (see svg-pages.ts). */
  page?: string;
  editZoom?: number;
  editPanX?: number;
  editPanY?: number;
  drawerOpen?: boolean;
  drawerTab?: "pieces" | "fabrics" | "layers";
  collapsed?: string[];
  dismissed?: string[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  lastOpenedAt: number;
  revision: number;
  bytes: number;
  /** The card's preview, a small picture (see lib/thumbnail.ts). Drawn when the cards are shown. */
  thumbnail: string;
  /** The revision the preview was drawn from: behind `revision`, it's drawn again. */
  thumbnailRevision?: number;
  home?: ProjectHome;
  exportedRevision?: number;
  exportedAt?: number;
  view?: ProjectViewState;
  /** Units per inch the person picked for an SVG that doesn't say how big it is (lib/svg-scale.ts). */
  svgPerInch?: number;
}

interface ProjectWithContent {
  record: ProjectRecord;
  data: ArrayBuffer;
}

interface InboxItem {
  key: IDBValidKey;
  name: string;
  type: string;
  data: ArrayBuffer;
  receivedAt: number;
}

let activeDB: IDBDatabase | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;
let idbDisabledCache: boolean | null = null;
let oneOffCleaned = false;
let lastImportSavedAt = 0;

export function generateProjectId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

/**
 * Computes a source fingerprint for PDFs and photos: name, size, and SHA-256 of the first 64 KB.
 * Falls back to name and size when `crypto.subtle` is unavailable.
 */
export async function computeSourceFingerprint(
  file: Pick<File, "name" | "size" | "slice">,
): Promise<string> {
  const base = `${file.name}:${file.size}`;
  if (typeof crypto === "undefined" || !crypto.subtle) return base;
  try {
    const head = await file.slice(0, 64 * 1024).arrayBuffer();
    const digest = await crypto.subtle.digest("SHA-256", head);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return `${base}:${hex}`;
  } catch {
    return base;
  }
}

export async function isIndexedDBDisabled(): Promise<boolean> {
  if (idbDisabledCache !== null) return idbDisabledCache;
  if (typeof indexedDB === "undefined") {
    idbDisabledCache = true;
    return true;
  }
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
    } catch {
      idbDisabledCache = true;
      resolve(true);
    }
  });
}

export function closeDB(): void {
  if (activeDB) {
    try {
      activeDB.close();
    } catch {
      // Ignore close errors
    }
    activeDB = null;
  }
  dbPromise = null;
}

export async function getDB(): Promise<IDBDatabase> {
  if (activeDB) return activeDB;
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      Array.from(db.objectStoreNames).forEach((name) => {
        db.deleteObjectStore(name);
      });
      const projects = db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
      projects.createIndex("lastOpenedAt", "lastOpenedAt", { unique: false });
      db.createObjectStore(STORE_CONTENT);
      const imports = db.createObjectStore(STORE_IMPORT_SETTINGS, { keyPath: "fingerprint" });
      imports.createIndex("savedAt", "savedAt", { unique: false });
      db.createObjectStore(STORE_CONFIG);
      db.createObjectStore(STORE_INBOX, { autoIncrement: true });
    };
    request.onblocked = () => {
      dbPromise = null;
      reject(new Error("IndexedDB blocked"));
    };
    request.onsuccess = () => {
      const db = request.result;
      activeDB = db;
      db.onversionchange = () => {
        db.close();
        if (activeDB === db) activeDB = null;
        dbPromise = null;
      };
      db.onclose = () => {
        if (activeDB === db) activeDB = null;
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

function deleteDatabaseAsync(name: string): Promise<void> {
  if (typeof indexedDB === "undefined") return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name);
      const timer = typeof setTimeout !== "undefined" ? setTimeout(resolve, 1000) : null;
      const done = () => {
        if (timer !== null) clearTimeout(timer);
        resolve();
      };
      req.onsuccess = done;
      req.onerror = done;
      req.onblocked = done;
    } catch {
      resolve();
    }
  });
}

/**
 * One-off clean start for the v3 storage rebuild: drops legacy databases and removes stray
 * `localStorage` keys not listed in `STORAGE_KEYS`.
 * TODO: Remove in the next release after v3 storage migration.
 */
export async function runOneOffCleanStart(): Promise<void> {
  if (oneOffCleaned) return;
  oneOffCleaned = true;

  if (typeof localStorage !== "undefined") {
    try {
      const allowed = new Set<string>(Object.values(STORAGE_KEYS));
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && !allowed.has(k)) {
          toRemove.push(k);
        }
      }
      toRemove.forEach((k) => localStorage.removeItem(k));
    } catch {
      // Ignore storage errors
    }
  }

  await Promise.all([
    deleteDatabaseAsync(LEGACY_DB_FILES),
    deleteDatabaseAsync(LEGACY_DB_IMPORTS),
  ]);
}

export async function listProjects(): Promise<ProjectRecord[]> {
  try {
    const db = await getDB();
    return await new Promise<ProjectRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, "readonly");
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => {
        const list = (req.result as ProjectRecord[]) || [];
        list.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function getProject(id: string): Promise<ProjectRecord | undefined> {
  if (!id) return undefined;
  try {
    const db = await getDB();
    return await new Promise<ProjectRecord | undefined>((resolve, reject) => {
      const req = db.transaction(STORE_PROJECTS, "readonly").objectStore(STORE_PROJECTS).get(id);
      req.onsuccess = () => resolve(req.result as ProjectRecord | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

export async function getProjectWithContent(id: string): Promise<ProjectWithContent | undefined> {
  if (!id) return undefined;
  const db = await getDB();
  return new Promise<ProjectWithContent | undefined>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_CONTENT], "readonly");
    const recReq = tx.objectStore(STORE_PROJECTS).get(id);
    const dataReq = tx.objectStore(STORE_CONTENT).get(id);
    let record: ProjectRecord | undefined;
    let data: ArrayBuffer | undefined;

    recReq.onsuccess = () => {
      record = recReq.result as ProjectRecord | undefined;
    };
    dataReq.onsuccess = () => {
      data = dataReq.result as ArrayBuffer | undefined;
    };
    tx.oncomplete = () => {
      if (!record || data == null) {
        resolve(undefined);
        return;
      }
      if (data instanceof ArrayBuffer) {
        resolve({ record, data });
      } else if (ArrayBuffer.isView(data)) {
        const view = data as ArrayBufferView;
        resolve({ record, data: view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer });
      } else if (typeof data === "object" && "byteLength" in (data as any)) {
        // Cross-realm ArrayBuffer (e.g. fake-indexeddb in jsdom)
        const u8 = new Uint8Array(data as ArrayBuffer);
        resolve({ record, data: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) });
      } else {
        resolve(undefined);
      }
    };
    tx.onerror = () => reject(tx.error);
  });
}

function putProjectAndContent(
  db: IDBDatabase,
  record: ProjectRecord,
  data: ArrayBuffer,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_CONTENT], "readwrite");
    tx.objectStore(STORE_PROJECTS).put(record);
    tx.objectStore(STORE_CONTENT).put(data, record.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => {
      if (tx.error?.name === "QuotaExceededError") {
        const err = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        reject(err);
      } else {
        reject(tx.error);
      }
    };
  });
}

/**
 * Writes `projects` and `content` in a single transaction.
 */
export async function saveProject(
  record: ProjectRecord,
  data: ArrayBuffer,
): Promise<ProjectRecord> {
  const db = await getDB();
  try {
    await putProjectAndContent(db, record, data);
    return record;
  } catch (err: any) {
    if (record.home?.handle && (err?.name === "DataCloneError" || err?.message?.includes("DataCloneError"))) {
      const withoutHandle: ProjectRecord = {
        ...record,
        home: { ...record.home, handle: undefined },
      };
      await putProjectAndContent(db, withoutHandle, data);
      return withoutHandle;
    }
    throw err;
  }
}

export async function updateProject(
  id: string,
  updater: Partial<Omit<ProjectRecord, "id">> | ((current: ProjectRecord) => ProjectRecord),
): Promise<ProjectRecord | undefined> {
  if (!id) return undefined;
  const db = await getDB();
  const runUpdate = (stripHandle: boolean) =>
    new Promise<ProjectRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, "readwrite");
      const store = tx.objectStore(STORE_PROJECTS);
      const getReq = store.get(id);
      let updated: ProjectRecord | undefined;
      getReq.onsuccess = () => {
        const current = getReq.result as ProjectRecord | undefined;
        if (!current) return;
        updated = typeof updater === "function" ? updater(current) : { ...current, ...updater };
        if (stripHandle && updated.home?.handle) {
          updated = { ...updated, home: { ...updated.home, handle: undefined } };
        }
        try {
          store.put(updated);
        } catch (err) {
          reject(err);
        }
      };
      tx.oncomplete = () => resolve(updated);
      tx.onerror = () => reject(tx.error);
    });

  try {
    return await runUpdate(false);
  } catch (err: any) {
    if (err?.name === "DataCloneError" || err?.message?.includes("DataCloneError")) {
      return await runUpdate(true);
    }
    throw err;
  }
}

export async function updateProjectView(
  id: string,
  viewPatch: Partial<ProjectViewState>,
): Promise<void> {
  await updateProject(id, (current) => ({
    ...current,
    view: { ...current.view, ...viewPatch },
  }));
}

async function releaseNativeRefIfNeeded(nativeRef?: string): Promise<void> {
  if (!nativeRef) return;
  try {
    const { isNativePlatform, NativeFilePicker } = await import("@/lib/native-file-picker");
    if (isNativePlatform() && typeof (NativeFilePicker as any).release === "function") {
      await (NativeFilePicker as any).release({ ref: nativeRef });
    }
  } catch {
    // Best-effort release
  }
}

/** Where the edit view keeps a pattern as it was just opened, to open it again quickly (open-cache.ts). */
export const openedPatternConfigKey = (id: string) => `editOpened:${id}`;

export async function deleteProject(id: string): Promise<void> {
  if (!id) return;
  const db = await getDB();
  let nativeRef: string | undefined;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_CONTENT, STORE_CONFIG], "readwrite");
    const projects = tx.objectStore(STORE_PROJECTS);
    const getReq = projects.get(id);
    getReq.onsuccess = () => {
      nativeRef = (getReq.result as ProjectRecord | undefined)?.home?.nativeRef;
      projects.delete(id);
      tx.objectStore(STORE_CONTENT).delete(id);
      tx.objectStore(STORE_CONFIG).delete(openedPatternConfigKey(id));
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  await releaseNativeRefIfNeeded(nativeRef);
}

export async function findProjectByHandle(
  handle: FileSystemFileHandle,
): Promise<ProjectRecord | undefined> {
  const projects = await listProjects();
  for (const project of projects) {
    const candidate = project.home?.handle;
    if (!candidate) continue;
    try {
      if (typeof (candidate as any).isSameEntry === "function") {
        if (await (candidate as any).isSameEntry(handle)) return project;
      } else if (candidate === handle) {
        return project;
      }
    } catch {
      // Ignore permission/handle comparison errors
    }
  }
  return undefined;
}

export async function findProjectByNativeRef(
  nativeRef: string,
): Promise<ProjectRecord | undefined> {
  if (!nativeRef) return undefined;
  const projects = await listProjects();
  return projects.find((p) => p.home?.nativeRef === nativeRef);
}

export async function saveImportSettings(
  fingerprint: string,
  settings: Record<string, unknown>,
): Promise<void> {
  if (!fingerprint) return;
  try {
    const db = await getDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_IMPORT_SETTINGS, "readwrite");
      const store = tx.objectStore(STORE_IMPORT_SETTINGS);
      lastImportSavedAt = Math.max(Date.now(), lastImportSavedAt + 1);
      store.put({ fingerprint, savedAt: lastImportSavedAt, settings });
      const allReq = store.getAll();
      allReq.onsuccess = () => {
        const records = (allReq.result as { fingerprint: string; savedAt: number }[]) || [];
        if (records.length <= MAX_IMPORT_SETTINGS) return;
        records
          .sort((a, b) => b.savedAt - a.savedAt)
          .slice(MAX_IMPORT_SETTINGS)
          .forEach((r) => store.delete(r.fingerprint));
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("[Storage] Couldn't save import settings", err);
  }
}

export async function loadImportSettings(
  fingerprint: string,
): Promise<Record<string, unknown> | undefined> {
  if (!fingerprint) return undefined;
  try {
    const db = await getDB();
    return await new Promise<Record<string, unknown> | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_IMPORT_SETTINGS, "readwrite");
      const store = tx.objectStore(STORE_IMPORT_SETTINGS);
      const req = store.get(fingerprint);
      let result: Record<string, unknown> | undefined;
      req.onsuccess = () => {
        const rec = req.result as { fingerprint: string; savedAt: number; settings?: Record<string, unknown> } | undefined;
        if (rec) {
          result = rec.settings;
          lastImportSavedAt = Math.max(Date.now(), lastImportSavedAt + 1);
          store.put({ ...rec, savedAt: lastImportSavedAt });
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("[Storage] Couldn't read import settings", err);
    return undefined;
  }
}

export async function getConfig<T = unknown>(key: string): Promise<T | undefined> {
  try {
    const db = await getDB();
    return await new Promise<T | undefined>((resolve, reject) => {
      const req = db.transaction(STORE_CONFIG, "readonly").objectStore(STORE_CONFIG).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

export async function setConfig(key: string, value: unknown): Promise<void> {
  try {
    const db = await getDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CONFIG, "readwrite");
      tx.objectStore(STORE_CONFIG).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn("[Storage] Couldn't save config", err);
  }
}

export async function addInboxItem(item: {
  name: string;
  type: string;
  data: ArrayBuffer;
  receivedAt?: number;
}): Promise<IDBValidKey> {
  const db = await getDB();
  return new Promise<IDBValidKey>((resolve, reject) => {
    const tx = db.transaction(STORE_INBOX, "readwrite");
    const req = tx.objectStore(STORE_INBOX).add({
      name: item.name,
      type: item.type,
      data: item.data,
      receivedAt: item.receivedAt ?? Date.now(),
    });
    let key: IDBValidKey;
    req.onsuccess = () => {
      key = req.result;
    };
    tx.oncomplete = () => resolve(key);
    tx.onerror = () => reject(tx.error);
  });
}

export async function drainInbox(): Promise<InboxItem[]> {
  const items: InboxItem[] = [];
  try {
    const db = await getDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_INBOX, "readwrite");
      const store = tx.objectStore(STORE_INBOX);
      store.openCursor().onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          const val = cursor.value as Omit<InboxItem, "key">;
          items.push({ key: cursor.key, ...val });
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB errors
  }

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(INBOX_CACHE_NAME);
      const requests = await cache.keys();
      for (const req of requests) {
        const res = await cache.match(req);
        if (res) {
          const data = await res.arrayBuffer();
          const encodedName = res.headers.get("X-File-Name") || "pattern.svg";
          const name = decodeURIComponent(encodedName);
          const type = res.headers.get("Content-Type") || "application/octet-stream";
          items.push({
            key: req.url,
            name,
            type,
            data,
            receivedAt: Date.now(),
          });
        }
        await cache.delete(req);
      }
      await caches.delete(INBOX_CACHE_NAME);
    } catch {
      // Ignore cache errors
    }
  }

  return items;
}

export async function deleteAllData(options?: { reload?: boolean }): Promise<void> {
  // Release any native file refs before wiping the database.
  try {
    const projects = await listProjects();
    await Promise.all(projects.map((p) => releaseNativeRefIfNeeded(p.home?.nativeRef)));
  } catch {
    // Ignore
  }

  closeDB();

  const dbNames = new Set<string>([DB_NAME, LEGACY_DB_FILES, LEGACY_DB_IMPORTS]);
  if (typeof indexedDB !== "undefined" && typeof indexedDB.databases === "function") {
    try {
      const dbs = await indexedDB.databases();
      dbs.forEach((d) => {
        if (d.name) dbNames.add(d.name);
      });
    } catch {
      // Ignore
    }
  }
  await Promise.all(Array.from(dbNames).map(deleteDatabaseAsync));

  if (typeof caches !== "undefined") {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      // Ignore
    }
  }

  if (typeof localStorage !== "undefined") {
    try {
      localStorage.clear();
    } catch {
      // Ignore
    }
  }
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.clear();
    } catch {
      // Ignore
    }
  }

  if (options?.reload !== false && typeof location !== "undefined" && typeof location.reload === "function") {
    location.reload();
  }
}
