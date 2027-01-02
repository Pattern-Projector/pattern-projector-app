import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashBytes } from "./hash";
import { keepHidden, takeNewestVersion } from "./newest-version";
import { isNativePlatform } from "./native-file-picker";
import { getRuntimeSaveState, savePattern } from "./save";
import { isProjectInFile } from "./save-status";
import { handleFileSelection } from "./file-utils";
import { readHiddenInSvgText, setHiddenInSvgText } from "./pattern-layers";
import { deleteAllData, getProject, getProjectWithContent, saveProject, type ProjectRecord } from "./storage";

/** The apps' file picker is a stand-in that can't be changed once made, so it's replaced whole. */
const picker = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("./native-file-picker", async (original) => ({
  ...(await original<typeof import("./native-file-picker")>()),
  isNativePlatform: vi.fn(() => true),
  NativeFilePicker: picker,
}));

const svg = (inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="1in" viewBox="0 0 96 96">${inside}</svg>`;
const OLD = svg('<path d="M0 0H10"/>');
const NEW = svg('<path d="M0 0H20"/>');
const bytes = (text: string) => new TextEncoder().encode(text);
const textOf = async (id: string) => new TextDecoder().decode((await getProjectWithContent(id))!.data);

/** What's in Drive, as the phone's file picker reads and writes it. */
let drive = OLD;

const store = async (patch: Partial<ProjectRecord> = {}, text = OLD) => {
  const record: ProjectRecord = {
    id: "p1", name: "bodice.svg", lastOpenedAt: 1, revision: 3, bytes: text.length, thumbnail: "", view: { panX: 12, panY: 7 },
    home: { fileName: "bodice.svg", savedRevision: 3, fileLastModified: 1, nativeRef: "content://drive/1", fileHash: await hashBytes(bytes(OLD)) },
    ...patch,
  };
  await saveProject(record, bytes(text).buffer);
  return record;
};
const click = (selector: string) =>
  vi.waitFor(() => {
    const button = document.querySelector<HTMLButtonElement>(selector);
    expect(button).not.toBeNull();
    button!.click();
  });

beforeEach(async () => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  await deleteAllData({ reload: false });
  drive = OLD;
  vi.mocked(isNativePlatform).mockReturnValue(true);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  picker.read = vi.fn(async () => ({ name: "bodice.svg", mimeType: "image/svg+xml", data: btoa(drive) }));
  picker.write = vi.fn(async ({ data }: { data: string }) => {
    drive = atob(data);
    return { lastModified: 5 };
  });
});

describe("takeNewestVersion", () => {
  it("takes a version saved on the computer, and keeps the pattern's place", async () => {
    await store();
    drive = NEW;
    expect(await takeNewestVersion("p1")).toBe("updated");
    expect(await textOf("p1")).toBe(NEW);
    const record = await getProject("p1");
    expect(record?.view).toEqual({ panX: 12, panY: 7 });
    expect(isProjectInFile(record)).toBe(true);
    expect(await takeNewestVersion("p1")).toBe("same");
  });

  it("leaves the version here alone when the file is as it was, even with changes here", async () => {
    await store({ revision: 4 }, NEW);
    expect(await takeNewestVersion("p1")).toBe("same");
    expect(await textOf("p1")).toBe(NEW);
    expect(isProjectInFile(await getProject("p1"))).toBe(false);
  });

  it("asks when both changed. Keeping mine isn't asked again until there's another version, or the person checks", async () => {
    const mine = svg('<path d="M0 0H99"/>');
    await store({ revision: 4 }, mine);
    drive = NEW;
    const first = takeNewestVersion("p1");
    await click(".btn-keep-mine");
    expect(await first).toBe("kept");
    expect(await textOf("p1")).toBe(mine);
    expect(await takeNewestVersion("p1")).toBe("kept");

    const again = takeNewestVersion("p1", { asked: true });
    await click(".btn-use-file");
    expect(await again).toBe("updated");
    expect(await textOf("p1")).toBe(NEW);
  });

  it("keeps the version here when the file can't be read, or isn't all there", async () => {
    await store();
    drive = NEW.slice(0, 80);
    expect(await takeNewestVersion("p1")).toBe("unreachable");
    drive = "";
    expect(await takeNewestVersion("p1")).toBe("unreachable");
    picker.read = vi.fn().mockRejectedValue(new Error("offline"));
    expect(await takeNewestVersion("p1")).toBe("unreachable");
    expect(await textOf("p1")).toBe(OLD);
  });

  it("stops waiting for a file that never comes", async () => {
    await store();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const read = vi.fn(() => new Promise<never>(() => {}));
      picker.read = read;
      const result = takeNewestVersion("p1");
      while (!read.mock.calls.length) await new Promise((r) => setImmediate(r));
      vi.advanceTimersByTime(8000);
      expect(await result).toBe("unreachable");
    } finally {
      vi.useRealTimers();
    }
  });

  it("knows a file it saved before it kept hashes", async () => {
    const home = { fileName: "bodice.svg", savedRevision: 3, fileLastModified: 1, nativeRef: "content://drive/1" };
    await store({ home });
    const saved = await savePattern({ projectId: "p1", svg: OLD, name: "bodice.svg", silent: true });
    await store({ home: { ...home, savedRevision: saved.record!.revision }, revision: saved.record!.revision + 1 }, NEW);
    expect(await takeNewestVersion("p1")).toBe("same");
  });

  it("reads a browser's file only when it's allowed, and asks only when the person checks", async () => {
    vi.mocked(isNativePlatform).mockReturnValue(false);
    const handle = {
      name: "bodice.svg",
      queryPermission: async () => "prompt",
      requestPermission: vi.fn(async () => "granted"),
      getFile: async () => new File([NEW], "bodice.svg", { lastModified: 9 }),
    };
    const record = await store();
    // The stand-in can't be stored, as a real handle can.
    const storage = await import("./storage");
    vi.spyOn(storage, "getProjectWithContent").mockResolvedValue({ record: { ...record, home: { ...record.home!, handle: handle as never } }, data: bytes(OLD).buffer });
    vi.spyOn(storage, "saveProject").mockImplementation(async (r) => r);
    expect(await takeNewestVersion("p1")).toBe("not-asked");
    expect(handle.requestPermission).not.toHaveBeenCalled();
    expect(await takeNewestVersion("p1", { asked: true })).toBe("updated");
    expect(handle.requestPermission).toHaveBeenCalled();
  });
});

describe("keepHidden", () => {
  const layered = (...ids: string[]) => svg(ids.map((id) => `<g data-layer="${id}"><path d="M0 0H1"/></g>`).join(""));
  const hiding = (text: string, ...ids: string[]) => setHiddenInSvgText(text, "layer", ids.map((id) => ({ id, name: id, visible: false })));

  it("keeps the sizes hidden for projecting hidden in the new version", () => {
    const older = hiding(layered("10", "12", "14"), "10", "14");
    expect(readHiddenInSvgText(keepHidden(layered("10", "12", "14", "16"), older)).layers).toEqual(["10", "14"]);
  });

  it("shows the file's own choice when nothing would be left showing", () => {
    const older = hiding(layered("10", "12"), "10");
    const newer = hiding(layered("10", "12"), "12");
    expect(readHiddenInSvgText(keepHidden(newer, older)).layers).toEqual(["12"]);
  });
});

describe("saving over a file changed on another device", () => {
  it("leaves the file alone on the quiet saves, and says it changed", async () => {
    await store();
    drive = NEW;
    const res = await savePattern({ projectId: "p1", svg: OLD, name: "bodice.svg", silent: true });
    expect(res.workingCopySaved).toBe(true);
    expect(res.fileSaved).toBe(false);
    expect(drive).toBe(NEW);
    expect(getRuntimeSaveState("p1")).toMatchObject({ fileChangedOutside: true, isSaving: false });
  });

  it("overwrites it when the person picks that", async () => {
    await store();
    drive = NEW;
    const res = await savePattern({ projectId: "p1", svg: OLD, name: "bodice.svg", silent: true, replaceChanged: true });
    expect(res.fileSaved).toBe(true);
    expect(drive).toContain("M0 0H10");
    expect(getRuntimeSaveState("p1").fileChangedOutside).toBe(false);
    // Its own save isn't a change from somewhere else.
    expect(await takeNewestVersion("p1")).toBe("same");
    expect((await savePattern({ projectId: "p1", svg: NEW, name: "bodice.svg", silent: true })).fileSaved).toBe(true);
  });
});

describe("saving while the file's still being written", () => {
  const LATER = svg('<path d="M0 0H30"/>');
  const save = (text: string, silent: boolean, workingCopyOnly = false) => savePattern({ projectId: "p1", svg: text, name: "bodice.svg", silent, workingCopyOnly });
  /** Drive has the new version before it says it's done, as when it's slow. Returns how to let it finish. */
  const slowDrive = () => {
    let finish = () => {};
    const done = new Promise<void>((resolve) => (finish = resolve));
    picker.write.mockImplementationOnce(async ({ data }: { data: string }) => {
      drive = atob(data);
      await done;
      return { lastModified: 5 };
    });
    return () => finish();
  };
  const asked = () => document.querySelector(".modal") !== null || getRuntimeSaveState("p1").fileChangedOutside;

  it("doesn't take the app's own quiet save for a change from somewhere else", async () => {
    await store();
    const finish = slowDrive();
    const quiet = save(NEW, true);
    await vi.waitFor(() => expect(drive).toContain("M0 0H20"));
    const pressed = save(LATER, false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(asked()).toBe(false);
    finish();
    expect([(await quiet).fileSaved, (await pressed).fileSaved]).toEqual([true, true]);
    expect(asked()).toBe(false);
    expect(drive).toContain("M0 0H30");
    expect(await takeNewestVersion("p1")).toBe("same");
  });

  it("keeps the app's own copy meanwhile, without waiting or forgetting what was written", async () => {
    await store();
    const finish = slowDrive();
    const quiet = save(NEW, true);
    await vi.waitFor(() => expect(drive).toContain("M0 0H20"));
    expect((await save(LATER, true, true)).workingCopySaved).toBe(true);
    expect(await textOf("p1")).toContain("M0 0H30");
    // Still writing: opening the pattern waits for it.
    expect(getRuntimeSaveState("p1").isSaving).toBe(true);
    const copies = [save(LATER, true, true), save(LATER, true, true)];
    finish();
    await Promise.all([quiet, ...copies]);
    expect((await save(LATER, true)).fileSaved).toBe(true);
    expect(asked()).toBe(false);
  });

  it("still asks when the file was changed somewhere else after the quiet save", async () => {
    await store();
    await save(NEW, true);
    drive = LATER;
    expect((await save(OLD, true)).fileSaved).toBe(false);
    expect(drive).toBe(LATER);
  });
});

describe("picking the file again", () => {
  it("asks before replacing changes that aren't in the file", async () => {
    const mine = svg('<path d="M0 0H99"/>');
    await store({ revision: 4 }, mine);
    const picked = handleFileSelection(new File([NEW], "bodice.svg", { type: "image/svg+xml" }), () => {}, false, { nativeRef: "content://drive/1" });
    await click(".btn-keep-mine");
    await picked;
    expect(await textOf("p1")).toBe(mine);
    expect(isProjectInFile(await getProject("p1"))).toBe(false);
  });
});
