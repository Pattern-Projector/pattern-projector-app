import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderEditView } from "./index";
import * as Engine from "./engine";
import { state } from "@/state";
import { showToast } from "@/lib/dom";
import { saveProject, generateProjectId } from "@/lib/storage";
import * as storage from "@/lib/storage";
import "@/views/load";
import "@/views/import/engine";

vi.mock("@/lib/dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/dom")>();
  return {
    ...actual,
    showToast: vi.fn(),
  };
});

describe("Edit View Autosave and Dirty State", () => {
  let mockWritable: { write: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> };
  let mockHandle: any;
  let fileIndex = 0;

  beforeEach(async () => {
    vi.clearAllMocks();
    Object.assign(Engine.settings, JSON.parse(JSON.stringify(Engine.defaultSettings)));

    mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
    };
    mockHandle = {
      name: `test-pattern-${fileIndex++}.svg`,
      queryPermission: vi.fn().mockResolvedValue("granted"),
      requestPermission: vi.fn().mockResolvedValue("granted"),
      createWritable: vi.fn().mockResolvedValue(mockWritable),
    };

    (window as any).showSaveFilePicker = vi.fn();
    const id = generateProjectId();
    const svg = "<svg width='100' height='100'><path d='M0 0 L10 10' stroke='black'/></svg>";
    const buf = new TextEncoder().encode(svg).buffer;
    const record = {
      id,
      name: mockHandle.name,
      lastOpenedAt: Date.now(),
      revision: 1,
      bytes: buf.byteLength,
      thumbnail: "",
      home: { fileName: mockHandle.name, savedRevision: 1, fileLastModified: 0, handle: mockHandle },
    };
    await saveProject(record, buf);
    vi.spyOn(storage, "getProject").mockResolvedValue(record);
    state.view = "edit";
    state.currentProjectId = id;
    state.currentFileName = mockHandle.name;
    state.currentSvg = svg;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const getSaveBtn = (root: ParentNode) => root.querySelector(".btn-edit-save") as HTMLButtonElement;
  const getStatusChip = (root: ParentNode) => root.querySelector(".save-status") as HTMLElement | null;
  const hasSaveDot = (root: ParentNode) => getSaveBtn(root).classList.contains("is-dirty");

  it("starts with no dot on Save and no status chip", async () => {
    const editView = await renderEditView();
    const saveBtn = getSaveBtn(editView.element);
    expect(saveBtn).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(hasSaveDot(editView.element)).toBe(false);
    expect(getStatusChip(editView.element)).toBeNull();
    editView.destroy();
  });

  it("shows the dot on Save when a change is made", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(getSaveBtn(editView.element)).not.toBeNull());

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory();
    expect(hasSaveDot(editView.element)).toBe(true);
    expect(getStatusChip(editView.element)).toBeNull();

    const dirtyEvent = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
    editView.destroy();
  });

  it("prevents beforeunload when dirty and allows when clean", async () => {
    const editView = await renderEditView();

    // Clean initially: beforeunload should not be prevented
    const cleanEvent = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(cleanEvent);
    expect(cleanEvent.defaultPrevented).toBe(false);

    // Make a change
    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory();

    // Dirty: beforeunload should be prevented
    const dirtyEvent = new Event("beforeunload", { cancelable: true }) as BeforeUnloadEvent;
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);

    editView.destroy();
  });

  it("triggers manual save when save button is clicked, showing toast and clearing dirty state", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory();

    getSaveBtn(editView.element).click();
    // Saving draws the pattern out first, which takes over a second on a busy CI machine.
    await vi.waitFor(() => expect(mockHandle.createWritable).toHaveBeenCalled(), { timeout: 5000 });
    await vi.waitFor(() => expect(hasSaveDot(editView.element)).toBe(false), { timeout: 5000 });
    expect(getStatusChip(editView.element)).toBeNull();
    expect(showToast).toHaveBeenCalled();

    editView.destroy();
  });

  it("silently autosaves after debounced delay without showing toast and clears dirty state", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());

    vi.useFakeTimers();

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory();

    // Advance timers to trigger debounced autosave (2000ms)
    await vi.advanceTimersByTimeAsync(2100);

    expect(mockHandle.createWritable).toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();

    vi.useRealTimers();
    editView.destroy();
  });

  it("waits for a pause in the pointer before saving", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());
    vi.useFakeTimers();
    const canvasArea = editView.element.querySelector("canvas")!;
    const move = () => canvasArea.dispatchEvent(new Event("pointermove", { bubbles: true }));

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory();
    // Busy on the pattern: not saved yet.
    for (let t = 0; t < 4000; t += 500) {
      move();
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(mockHandle.createWritable).not.toHaveBeenCalled();
    // A pause: saved.
    await vi.advanceTimersByTimeAsync(2600);
    expect(mockHandle.createWritable).toHaveBeenCalled();

    vi.useRealTimers();
    editView.destroy();
  });

  it("saves while the pointer's busy all the same, in the end", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());
    vi.useFakeTimers();
    const canvasArea = editView.element.querySelector("canvas")!;
    const move = () => canvasArea.dispatchEvent(new Event("pointermove", { bubbles: true }));

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(70, 10, 20, 20));
    Engine.pushHistory();
    await vi.advanceTimersByTimeAsync(500);
    move();
    await vi.advanceTimersByTimeAsync(2000);
    expect(mockHandle.createWritable).not.toHaveBeenCalled();
    for (let t = 0; t < 23_000 && !mockHandle.createWritable.mock.calls.length; t += 500) {
      move();
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(mockHandle.createWritable).toHaveBeenCalled();

    vi.useRealTimers();
    editView.destroy();
  });

  it("flushes save when view changes away from edit", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory();

    // Navigate away and destroy the view
    state.view = "project";
    editView.destroy();

    await vi.waitFor(() => expect(mockHandle.createWritable).toHaveBeenCalled());
    expect(showToast).not.toHaveBeenCalled();
  });

  describe("when the file was changed elsewhere", () => {
    const button = (root: ParentNode, text: string) =>
      vi.waitFor(() => {
        const found = [...root.querySelectorAll("button")].find((b) => b.textContent === text);
        expect(found).toBeTruthy();
        return found!;
      }, { timeout: 5000 });

    /** Opens Edit on a pattern whose file has changed since, and makes a change. */
    const openChanged = async () => {
      document.body.innerHTML = "";
      mockHandle.getFile = vi.fn().mockResolvedValue({ lastModified: 2000 });
      const id = state.currentProjectId!;
      const original = (await storage.getProject(id))!;
      const changed = { ...original, home: { ...original.home!, fileLastModified: 1000, handle: mockHandle } };
      vi.mocked(storage.getProject).mockImplementation(async (asked) =>
        asked === id ? changed : (await storage.listProjects()).find((p) => p.id === asked),
      );
      const write = vi.fn().mockResolvedValue(undefined);
      const copyHandle = { name: `copy-of-${mockHandle.name}`, createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn() }) };
      const editView = await renderEditView();
      await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());
      new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
      Engine.pushHistory();
      return { id, editView, copyHandle, write };
    };
    const picker = () => vi.mocked((window as any).showSaveFilePicker);

    const expectOnCopy = async (id: string, root: ParentNode, name: string) => {
      await vi.waitFor(() => expect(state.currentProjectId).not.toBe(id), { timeout: 5000 });
      await vi.waitFor(() => expect(hasSaveDot(root)).toBe(false), { timeout: 5000 });
      expect(state.currentFileName).toBe(name);
      expect(getStatusChip(root)).toBeNull();
      expect(mockHandle.createWritable).not.toHaveBeenCalled();
    };

    it("goes on with the copy, without the warning, after Save a copy on the warning", async () => {
      const { id, editView, copyHandle, write } = await openChanged();
      picker().mockResolvedValue(copyHandle);
      (await button(editView.element, "Save a copy")).click();
      await expectOnCopy(id, editView.element, copyHandle.name);
      expect(write).toHaveBeenCalledOnce();
      editView.destroy();
    });

    it("goes on with the copy after Save, even if it was saved quietly while picking where", async () => {
      const { id, editView, copyHandle } = await openChanged();
      const before = state.fileData;
      picker().mockImplementation(async () => {
        // The picker takes the app to the background.
        window.dispatchEvent(new Event("pagehide"));
        await vi.waitFor(() => expect(state.fileData).not.toBe(before), { timeout: 5000 });
        return copyHandle;
      });
      getSaveBtn(editView.element).click();
      (await button(document.body, "Save a copy")).click();
      await expectOnCopy(id, editView.element, copyHandle.name);
      editView.destroy();
    });

    it("stays on the pattern, with no copy left behind, when picking where is cancelled", async () => {
      const { id, editView } = await openChanged();
      const ids = async () => (await storage.listProjects()).map((p) => p.id);
      const before = await ids();
      picker().mockRejectedValue(Object.assign(new Error("cancelled"), { name: "AbortError" }));
      (await button(editView.element, "Save a copy")).click();
      await vi.waitFor(() => expect(picker()).toHaveBeenCalled(), { timeout: 5000 });
      await vi.waitFor(async () => expect((await ids()).filter((p) => !before.includes(p))).toEqual([]));
      expect(state.currentProjectId).toBe(id);
      expect(getStatusChip(editView.element)).not.toBeNull();
      editView.destroy();
    });
  });
});
