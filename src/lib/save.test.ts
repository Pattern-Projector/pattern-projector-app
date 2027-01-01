import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { getProjectSaveStatus, isProjectInFile } from "./save-status";
import { savePattern, makeRoomForProject } from "./save";
import { createNativeFile, isNativePlatform } from "./native-file-picker";
import { deleteAllData, generateProjectId, getProject, listProjects, saveProject } from "./storage";

vi.mock("./native-file-picker", async (original) => ({
  ...(await original<typeof import("./native-file-picker")>()),
  isNativePlatform: vi.fn(() => false),
  createNativeFile: vi.fn(),
}));

describe("getProjectSaveStatus", () => {
  it("covers all 9 status cases", () => {
    expect(getProjectSaveStatus({ record: null, workingCopyFailed: true }).kind).toBe("not-saved");
    expect(getProjectSaveStatus({ record: null, isSaving: true }).kind).toBe("saving");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 2, home: { fileName: "a.svg", savedRevision: 1, fileLastModified: 100 } },
        permission: "granted",
        fileChangedOutside: true,
      }).kind,
    ).toBe("file-changed");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 2, home: { fileName: "a.svg", savedRevision: 1, fileLastModified: 100 } },
        permission: "prompt",
      }).kind,
    ).toBe("needs-permission");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 2, home: { fileName: "a.svg", savedRevision: 1, fileLastModified: 100 } },
        permission: "denied",
      }).kind,
    ).toBe("file-unavailable");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 2, home: { fileName: "a.svg", savedRevision: 1, fileLastModified: 100 } },
        homeWriteFailed: true,
      }).kind,
    ).toBe("file-unavailable");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 2, home: { fileName: "a.svg", savedRevision: 2, fileLastModified: 100 } },
        permission: "granted",
      }).kind,
    ).toBe("saved");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 1 },
      }).kind,
    ).toBe("not-in-file");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 2, exportedRevision: 2, exportedAt: 500 },
      }).kind,
    ).toBe("copy-downloaded");
    expect(
      getProjectSaveStatus({
        record: { name: "a.svg", revision: 3, exportedRevision: 2, exportedAt: 500 },
      }).kind,
    ).toBe("changes-since-download");
  });

  it("isProjectInFile is true only when savedRevision or exportedRevision equals revision", () => {
    expect(isProjectInFile({ revision: 2, home: { fileName: "a.svg", savedRevision: 2, fileLastModified: 1 } })).toBe(true);
    expect(isProjectInFile({ revision: 3, home: { fileName: "a.svg", savedRevision: 2, fileLastModified: 1 } })).toBe(false);
    expect(isProjectInFile({ revision: 2, exportedRevision: 2 })).toBe(true);
    expect(isProjectInFile({ revision: 3, exportedRevision: 2 })).toBe(false);
    expect(isProjectInFile({ revision: 1 })).toBe(false);
  });
});

describe("savePattern and makeRoomForProject", () => {
  beforeEach(async () => {
    document.body.innerHTML = "";
    await deleteAllData({ reload: false });
  });

  it("never reports fileSaved when silent autosave falls back to working copy only", async () => {
    const res = await savePattern({
      svg: "<svg><rect/></svg>",
      name: "bodice.svg",
      silent: true,
    });
    expect(res.workingCopySaved).toBe(true);
    expect(res.fileSaved).toBe(false);

    const saved = await getProject(res.projectId);
    expect(saved?.revision).toBe(1);
    expect(saved?.home).toBeUndefined();
    expect(saved?.exportedRevision).toBeUndefined();
  });

  it("keeps a pattern that was in its file counted as in it when only its settings change", async () => {
    const id = generateProjectId();
    await saveProject(
      { id, name: "skirt.svg", lastOpenedAt: 1, revision: 1, bytes: 10, thumbnail: "", exportedRevision: 1 },
      new TextEncoder().encode("<svg/>").buffer,
    );
    await savePattern({ projectId: id, svg: "<svg/>", name: "skirt.svg", silent: true, workingCopyOnly: true, settingsOnly: true });
    let saved = await getProject(id);
    expect(saved?.revision).toBe(2);
    expect(isProjectInFile(saved)).toBe(true);

    // A drawing is a change: now it isn't.
    await savePattern({ projectId: id, svg: "<svg><rect/></svg>", name: "skirt.svg", silent: true, workingCopyOnly: true });
    saved = await getProject(id);
    expect(isProjectInFile(saved)).toBe(false);

    // And settings alone don't put it back.
    await savePattern({ projectId: id, svg: "<svg><rect/></svg>", name: "skirt.svg", silent: true, workingCopyOnly: true, settingsOnly: true });
    expect(isProjectInFile(await getProject(id))).toBe(false);
  });

  it("never reports fileSaved when home handle has prompt permission during silent save", async () => {
    const id = generateProjectId();
    const mockHandle = {
      name: "bodice.svg",
      queryPermission: vi.fn().mockResolvedValue("prompt"),
      requestPermission: vi.fn(),
      createWritable: vi.fn(),
    } as any;

    const svg = "<svg/>";
    const buf = new TextEncoder().encode(svg).buffer;
    const rec = {
      id,
      name: "bodice.svg",
      lastOpenedAt: 1000,
      revision: 1,
      bytes: buf.byteLength,
      thumbnail: "",
      home: { fileName: "bodice.svg", savedRevision: 1, fileLastModified: 1000, handle: mockHandle },
    };
    await saveProject(rec, buf);
    const storage = await import("./storage");
    const spy = vi.spyOn(storage, "getProject").mockResolvedValue(rec);

    const res = await savePattern({
      projectId: id,
      svg: "<svg><circle/></svg>",
      name: "bodice.svg",
      silent: true,
    });
    expect(res.workingCopySaved).toBe(true);
    expect(res.fileSaved).toBe(false);
    expect(mockHandle.requestPermission).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  /** Saves a pattern whose file has this name, and gives back what was written to it. */
  async function saveOver(name: string, silent: boolean) {
    const write = vi.fn();
    const handle = { name, createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn() }) } as any;
    const id = generateProjectId();
    const rec = {
      id, name, lastOpenedAt: 1, revision: 1, bytes: 6, thumbnail: "",
      home: { fileName: name, savedRevision: 1, fileLastModified: 1, handle },
    };
    // The stand-in's functions can't be kept in the database, so it's handed over directly.
    const storage = await import("./storage");
    const get = vi.spyOn(storage, "getProject").mockResolvedValue(rec);
    const save = vi.spyOn(storage, "saveProject").mockResolvedValue(rec);
    const update = vi.spyOn(storage, "updateProject").mockResolvedValue(rec);
    try {
      const res = await savePattern({ projectId: id, svg: "<svg><rect/></svg>", name, silent });
      return { res, write };
    } finally {
      [get, save, update].forEach((spy) => spy.mockRestore());
    }
  }

  it.each(["bodice", "Skirt v1.2", "bodice.SVG"])("saves back to a file called %s", async (name) => {
    for (const silent of [true, false]) {
      const { res, write } = await saveOver(name, silent);
      expect(res.fileSaved).toBe(true);
      expect(write).toHaveBeenCalledOnce();
    }
  });

  it("never saves over a PDF", async () => {
    const { res, write } = await saveOver("bodice.pdf", true);
    expect(res.fileSaved).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it.each([
    ["bodice.svg", false],
    ["bodice", true],
  ])("on a phone, a file saved as %s asks to be renamed: %s", async (name, asks) => {
    vi.mocked(isNativePlatform).mockReturnValue(true);
    vi.mocked(createNativeFile).mockResolvedValue({ ref: "content://drive/1", name });
    try {
      const res = await savePattern({ svg: "<svg/>", name: "bodice" });
      expect(createNativeFile).toHaveBeenLastCalledWith("bodice.svg", "image/svg+xml", expect.any(String));
      expect(res.fileSaved).toBe(true);
      expect((await getProject(res.projectId))?.home?.fileName).toBe(name);
      expect(document.body.textContent?.includes("Rename the file")).toBe(asks);
    } finally {
      vi.mocked(isNativePlatform).mockReturnValue(false);
    }
  });

  it("prompts when making room for a 12th project and the oldest has unsaved changes", async () => {
    const buf = new TextEncoder().encode("<svg/>").buffer;
    for (let i = 0; i < 11; i++) {
      await saveProject(
        {
          id: `proj-${i}`,
          name: `pattern-${i}.svg`,
          lastOpenedAt: 1000 + i,
          revision: 2,
          bytes: buf.byteLength,
          thumbnail: "",
          // First one is NOT in a file; others are.
          exportedRevision: i === 0 ? undefined : 2,
        },
        buf,
      );
    }

    const roomPromise = makeRoomForProject("proj-new");
    await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).not.toBeNull());
    const modal = document.querySelector(".modal-overlay")!;
    expect(modal.textContent).toContain("pattern-0.svg");

    // Click Cancel
    const cancelBtn = Array.from(modal.querySelectorAll("button")).find((b) => b.textContent === "Cancel")!;
    cancelBtn.click();
    expect(await roomPromise).toBe(false);
    expect(await listProjects()).toHaveLength(11);

    // Try again and click Don't save
    const roomPromise2 = makeRoomForProject("proj-new");
    await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).not.toBeNull());
    const removeBtn = Array.from(document.querySelectorAll<HTMLButtonElement>(".modal-overlay button")).find(
      (b) => b.textContent === "Don't save",
    )!;
    removeBtn.click();
    expect(await roomPromise2).toBe(true);
    expect(await listProjects()).toHaveLength(10);
    expect(await getProject("proj-0")).toBeUndefined();
  });
});
