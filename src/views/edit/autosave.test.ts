import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderEditView } from "./index";
import * as Engine from "./engine";
import { state } from "@/state";
import { showToast } from "@/lib/dom";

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

  beforeEach(() => {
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
    state.view = "edit";
    state.currentFileName = mockHandle.name;
    state.currentSvg = "<svg width='100' height='100'><path d='M0 0 L10 10' stroke='black'/></svg>";
    state.fileHandle = mockHandle;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const getSaveBtn = (root: ParentNode) => root.querySelector(".btn-edit-save") as HTMLButtonElement;

  it("initializes without the dirty indicator on the save button", async () => {
    const editView = await renderEditView();
    const saveBtn = getSaveBtn(editView.element);
    expect(saveBtn).not.toBeNull();
    expect(saveBtn.classList.contains("is-dirty")).toBe(false);
    editView.destroy();
  });

  it("marks save button as dirty when a change is made", async () => {
    const editView = await renderEditView();
    const saveBtn = getSaveBtn(editView.element);

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory("Add shape");

    expect(saveBtn.classList.contains("is-dirty")).toBe(true);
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
    const saveBtn = getSaveBtn(editView.element);

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory("Add shape");
    expect(saveBtn.classList.contains("is-dirty")).toBe(true);

    getSaveBtn(editView.element).click();
    await vi.waitFor(() => expect(mockHandle.createWritable).toHaveBeenCalled());
    await vi.waitFor(() => expect(getSaveBtn(editView.element).classList.contains("is-dirty")).toBe(false));
    expect(showToast).toHaveBeenCalled();

    editView.destroy();
  });

  it("silently autosaves after debounced delay without showing toast and clears dirty state", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());
    const saveBtn = getSaveBtn(editView.element);

    vi.useFakeTimers();

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory("Add shape");
    expect(saveBtn.classList.contains("is-dirty")).toBe(true);

    // Advance timers to trigger debounced autosave (2000ms)
    await vi.advanceTimersByTimeAsync(2100);

    expect(mockHandle.createWritable).toHaveBeenCalled();
    await vi.waitFor(() => expect(getSaveBtn(editView.element).classList.contains("is-dirty")).toBe(false));
    expect(showToast).not.toHaveBeenCalled();

    vi.useRealTimers();
    editView.destroy();
  });

  it("flushes save when view changes away from edit", async () => {
    const editView = await renderEditView();
    await vi.waitFor(() => expect(Engine.exportSVG()).toBeTruthy());
    const saveBtn = getSaveBtn(editView.element);

    new Engine.paperScope!.Path.Rectangle(new Engine.paperScope!.Rectangle(10, 10, 50, 50));
    Engine.pushHistory("Add shape");
    expect(saveBtn.classList.contains("is-dirty")).toBe(true);

    // Navigate away and destroy the view
    state.view = "project";
    editView.destroy();

    await vi.waitFor(() => expect(mockHandle.createWritable).toHaveBeenCalled());
    expect(showToast).not.toHaveBeenCalled();
  });
});
