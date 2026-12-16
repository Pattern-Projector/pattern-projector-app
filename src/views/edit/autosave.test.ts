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
    Engine.pushHistory("Add shape");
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
    Engine.pushHistory("Add shape");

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
    Engine.pushHistory("Add shape");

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
    Engine.pushHistory("Add shape");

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
    Engine.pushHistory("Add shape");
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
    Engine.pushHistory("Add shape");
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
    Engine.pushHistory("Add shape");

    // Navigate away and destroy the view
    state.view = "project";
    editView.destroy();

    await vi.waitFor(() => expect(mockHandle.createWritable).toHaveBeenCalled());
    expect(showToast).not.toHaveBeenCalled();
  });
});
