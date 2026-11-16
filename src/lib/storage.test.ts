import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  DB_NAME,
  DB_VERSION,
  STORE_PROJECTS,
  STORE_CONTENT,
  STORE_IMPORT_SETTINGS,
  STORE_CONFIG,
  STORE_INBOX,
  getDB,
  closeDB,
  saveProject,
  listProjects,
  getProject,
  getProjectWithContent,
  updateProject,
  updateProjectView,
  deleteProject,
  saveImportSettings,
  loadImportSettings,
  getConfig,
  setConfig,
  addInboxItem,
  drainInbox,
  deleteAllData,
  runOneOffCleanStart,
  computeSourceFingerprint,
  generateProjectId,
  type ProjectRecord,
} from "./storage";
import { STORAGE_KEYS } from "./storage-keys";

function bufFromString(s: string): ArrayBuffer {
  const u8 = new TextEncoder().encode(s);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}

describe("storage core", () => {
  beforeEach(async () => {
    await deleteAllData({ reload: false });
  });

  afterEach(() => {
    closeDB();
  });

  it("creates the five stores at version 3 and drops any legacy stores on upgrade", async () => {
    // Seed a version 1 DB with an unrelated store
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("legacy_store");
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
      req.onerror = () => reject(req.error);
    });

    const db = await getDB();
    expect(db.version).toBe(DB_VERSION);
    const names = Array.from(db.objectStoreNames);
    expect(names).toContain(STORE_PROJECTS);
    expect(names).toContain(STORE_CONTENT);
    expect(names).toContain(STORE_IMPORT_SETTINGS);
    expect(names).toContain(STORE_CONFIG);
    expect(names).toContain(STORE_INBOX);
    expect(names).not.toContain("legacy_store");
  });

  it("keeps two files with the same name as separate projects", async () => {
    const id1 = generateProjectId();
    const id2 = generateProjectId();
    const data1 = bufFromString("<svg><rect id='a'/></svg>");
    const data2 = bufFromString("<svg><rect id='b'/></svg>");

    await saveProject(
      { id: id1, name: "bodice.svg", lastOpenedAt: 1000, revision: 1, bytes: data1.byteLength, thumbnail: "" },
      data1,
    );
    await saveProject(
      { id: id2, name: "bodice.svg", lastOpenedAt: 2000, revision: 1, bytes: data2.byteLength, thumbnail: "" },
      data2,
    );

    const list = await listProjects();
    expect(list).toHaveLength(2);
    expect(list.map((p) => p.id)).toEqual([id2, id1]);

    const loaded1 = await getProjectWithContent(id1);
    const loaded2 = await getProjectWithContent(id2);
    expect(new TextDecoder().decode(loaded1!.data)).toContain("id='a'");
    expect(new TextDecoder().decode(loaded2!.data)).toContain("id='b'");
  });

  it("updates project metadata and view state without touching content", async () => {
    const id = generateProjectId();
    const data = bufFromString("<svg/>");
    const rec: ProjectRecord = {
      id,
      name: "skirt.svg",
      lastOpenedAt: 1000,
      revision: 1,
      bytes: data.byteLength,
      thumbnail: "",
    };
    await saveProject(rec, data);

    await updateProject(id, { revision: 2 });
    await updateProjectView(id, { zoom: 1.5, drawerOpen: false, dismissed: ["raster-hint"] });

    const updated = await getProject(id);
    expect(updated?.revision).toBe(2);
    expect(updated?.view).toEqual({ zoom: 1.5, drawerOpen: false, dismissed: ["raster-hint"] });
  });

  it("deletes both project record and content", async () => {
    const id = generateProjectId();
    await saveProject(
      { id, name: "sleeve.svg", lastOpenedAt: 1000, revision: 1, bytes: 6, thumbnail: "" },
      bufFromString("<svg/>"),
    );

    await deleteProject(id);
    expect(await getProject(id)).toBeUndefined();
    expect(await getProjectWithContent(id)).toBeUndefined();
    expect(await listProjects()).toHaveLength(0);
  });

  it("evicts least recently used importSettings beyond 100", async () => {
    for (let i = 0; i < 105; i++) {
      await saveImportSettings(`fp-${i}`, { i });
    }
    expect(await loadImportSettings("fp-0")).toBeUndefined();
    expect(await loadImportSettings("fp-104")).toEqual({ i: 104 });
  });

  it("drains inbox items and clears them", async () => {
    await addInboxItem({ name: "shared.svg", type: "image/svg+xml", data: bufFromString("<svg/>"), receivedAt: 1234 });
    const first = await drainInbox();
    expect(first).toHaveLength(1);
    expect(first[0].name).toBe("shared.svg");
    expect(new TextDecoder().decode(first[0].data)).toBe("<svg/>");

    const second = await drainInbox();
    expect(second).toHaveLength(0);
  });

  it("computes source fingerprints", async () => {
    const f1 = new File(["hello"], "pattern.pdf", { type: "application/pdf" });
    const f2 = new File(["world"], "pattern.pdf", { type: "application/pdf" });
    const fp1 = await computeSourceFingerprint(f1);
    const fp2 = await computeSourceFingerprint(f2);
    expect(fp1).not.toBe(fp2);
  });

  it("deleteAllData removes every store, database, localStorage and sessionStorage key", async () => {
    const id = generateProjectId();
    await saveProject(
      { id, name: "dress.svg", lastOpenedAt: 1000, revision: 1, bytes: 6, thumbnail: "" },
      bufFromString("<svg/>"),
    );
    await saveImportSettings("fp-dress", { overlap: 10 });
    await setConfig("projector-settings", { calibrated: true });
    await setConfig("extended-calibration", { points: [] });
    await addInboxItem({ name: "in.svg", type: "image/svg+xml", data: bufFromString("<svg/>") });
    localStorage.setItem(STORAGE_KEYS.THEME, "dark");
    sessionStorage.setItem(STORAGE_KEYS.EXTEND_SESSION, "sess-1");

    await deleteAllData({ reload: false });

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(await listProjects()).toEqual([]);
    expect(await getProjectWithContent(id)).toBeUndefined();
    expect(await loadImportSettings("fp-dress")).toBeUndefined();
    expect(await getConfig("projector-settings")).toBeUndefined();
    expect(await getConfig("extended-calibration")).toBeUndefined();
    expect(await drainInbox()).toEqual([]);
  });

  it("runOneOffCleanStart drops stray localStorage keys and keeps STORAGE_KEYS", async () => {
    localStorage.setItem("image-import:old.jpg", "{}");
    localStorage.setItem("edit-drawer-open:old.svg", "true");
    localStorage.setItem(STORAGE_KEYS.UNIT, "cm");

    await runOneOffCleanStart();

    expect(localStorage.getItem("image-import:old.jpg")).toBeNull();
    expect(localStorage.getItem("edit-drawer-open:old.svg")).toBeNull();
    expect(localStorage.getItem(STORAGE_KEYS.UNIT)).toBe("cm");
  });

  it("never calls localStorage.setItem with a key built from a variable", () => {
    const srcDir = path.resolve(process.cwd(), "src");
    const violations: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && !entry.name.endsWith(".spec.ts")) {
          const content = fs.readFileSync(full, "utf8");
          const regex = /localStorage\.setItem\(\s*([^,)]+)/g;
          let m: RegExpExecArray | null;
          while ((m = regex.exec(content)) !== null) {
            const arg = m[1].trim();
            if (!arg.startsWith("STORAGE_KEYS.")) {
              violations.push(`${path.relative(process.cwd(), full)}: ${arg}`);
            }
          }
        }
      }
    };
    walk(srcDir);
    expect(violations).toEqual([]);
  });
});
