import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderImageImportView } from "./index";
import { state } from "@/state";
import * as Engine from "@/views/project/engine";
import { PhotoGL } from "@/lib/photo-gl";
import * as saveModule from "@/lib/save";

let createSpy: { mockRestore: () => void } | null = null;
let saveSpy: { mockRestore: () => void } | null = null;

/** Stands in for WebGL, which jsdom hasn't got. */
function fakeGl() {
  const gl = {
    canvas: document.createElement("canvas"),
    maxSide: 8192,
    photoSize: null as { width: number; height: number } | null,
    onReset: null,
    broken: false,
    setPhoto: vi.fn(() => {
      gl.photoSize = { width: 1200, height: 900 };
    }),
    straighten: vi.fn(),
    clean: vi.fn(),
    resize: vi.fn(),
    drawPhoto: vi.fn(),
    drawResult: vi.fn(),
    toDataUrl: vi.fn(() => "data:image/jpeg;base64,cleaned"),
    dispose: vi.fn(),
  };
  createSpy = vi.spyOn(PhotoGL, "create").mockReturnValue(gl as unknown as PhotoGL);
  return gl;
}

describe("Image Import View", () => {
  let view: { element: HTMLElement; destroy: () => void } | null = null;

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    state.currentFileName = `test-pattern-${Math.random()}.jpg`;
    state.fileData = new Blob(["fake-image-bytes"], { type: "image/jpeg" });
    Engine.settings.width = 36;
    Engine.settings.height = 24;
    Engine.settings.unit = "in";
  });

  afterEach(() => {
    view?.destroy();
    createSpy?.mockRestore();
    createSpy = null;
    saveSpy?.mockRestore();
    saveSpy = null;
    view = null;
    document.body.innerHTML = "";
    localStorage.clear();
  });

  it("renders rail without nudge tool button", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const railActions = state.headerToolbar?.querySelector(".import-rail-actions");
    expect(railActions).toBeTruthy();

    const nudgeBtn = railActions?.querySelector(".btn-nudge-tool");
    expect(nudgeBtn).toBeNull();
  });

  it("creates loupe container with magnifier and surrounding nudge buttons", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const loupeContainer = view.element.querySelector(".loupe-container") as HTMLElement;
    expect(loupeContainer).toBeTruthy();
    expect(loupeContainer.parentElement).toBe(view.element);

    const magnifier = loupeContainer.querySelector(".magnifier");
    expect(magnifier).toBeTruthy();

    const canvas = magnifier?.querySelector("canvas") as HTMLCanvasElement;
    expect(canvas).toBeTruthy();
    // Canvas fills magnifier sharing the same center
    expect(canvas.style.width).toBe("100%");
    expect(canvas.style.height).toBe("100%");

    const upBtn = loupeContainer.querySelector(".loupe-nudge-up") as HTMLButtonElement;
    const rightBtn = loupeContainer.querySelector(".loupe-nudge-right") as HTMLButtonElement;
    const downBtn = loupeContainer.querySelector(".loupe-nudge-down") as HTMLButtonElement;
    const leftBtn = loupeContainer.querySelector(".loupe-nudge-left") as HTMLButtonElement;

    expect(upBtn).toBeTruthy();
    expect(rightBtn).toBeTruthy();
    expect(downBtn).toBeTruthy();
    expect(leftBtn).toBeTruthy();

    // Styled as regular icon buttons
    expect(upBtn.classList.contains("btn-ghost")).toBe(true);
    expect(upBtn.classList.contains("icon-only")).toBe(true);
    expect(upBtn.classList.contains("loupe-nudge-btn")).toBe(true);

    const callout = view.element.querySelector(".magnifier-callout") as SVGElement;
    expect(callout).toBeTruthy();
    expect(callout.parentElement).toBe(view.element);

    view.destroy();
    view = null;
    expect(document.querySelector(".loupe-container")).toBeNull();
    expect(document.querySelector(".magnifier-callout")).toBeNull();
  });

  it("uses line thickness icon in stepper without label above in enhance step", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Switch to enhance step
    const enhanceTab = state.headerToolbar?.querySelector('.import-rail-tab[aria-label="Enhance"]') as HTMLButtonElement;
    expect(enhanceTab).toBeTruthy();
    enhanceTab.click();
    view.destroy();

    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Labels for smoothing and contrast are removed, and no label above thicken stepper
    const labels = Array.from(view.element.querySelectorAll(".control-group label")).map((l) => l.textContent);
    expect(labels).not.toContain("Smoothing");
    expect(labels).not.toContain("Contrast");
    expect(labels).not.toContain("Thicken lines");

    // Stepper has line_weight icon prefix
    const stepper = view.element.querySelector(".stepper");
    expect(stepper).toBeTruthy();
    const prefixIcon = stepper?.querySelector(".stepper-prefix .icon");
    expect(prefixIcon?.getAttribute("data-icon")).toBe("line_weight");
  });

  it("supports zooming the pattern via zoom wrapper and gestures, without zoom in/out toolbar buttons", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Switch to enhance
    const enhanceTab = state.headerToolbar?.querySelector('.import-rail-tab[aria-label="Enhance"]') as HTMLButtonElement;
    enhanceTab.click();
    view.destroy();

    view = renderImageImportView();
    document.body.appendChild(view.element);

    const zoomWrapper = view.element.querySelector(".image-import-zoom-wrapper") as HTMLElement;
    expect(zoomWrapper).toBeTruthy();

    // Zoom buttons should NOT exist in toolbar
    const zoomInBtn = view.element.querySelector('button[data-label="Zoom in"]');
    const zoomOutBtn = view.element.querySelector('button[data-label="Zoom out"]');
    expect(zoomInBtn).toBeNull();
    expect(zoomOutBtn).toBeNull();

    // Rotate button exists in enhance toolbar
    const rotateBtn = view.element.querySelector('button[data-label="Rotate"]') as HTMLButtonElement;
    expect(rotateBtn).toBeTruthy();

    // Keyboard shortcut for zoom in works
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "+" }));
    expect(zoomWrapper.style.transform).toContain("scale(");
  });

  it("persists rotation across steps", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Rotate button in calibrate toolbar
    const rotateBtn = view.element.querySelector('button[data-label="Rotate"]') as HTMLButtonElement;
    expect(rotateBtn).toBeTruthy();

    // Trigger rotate
    rotateBtn.click();

    // Switch to enhance step
    const enhanceTab = state.headerToolbar?.querySelector('.import-rail-tab[aria-label="Enhance"]') as HTMLButtonElement;
    enhanceTab.click();
    view.destroy();

    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Rotate button still available in enhance
    const enhanceRotateBtn = view.element.querySelector('button[data-label="Rotate"]') as HTMLButtonElement;
    expect(enhanceRotateBtn).toBeTruthy();

    // Switch back to calibrate step
    const calibrateTab = state.headerToolbar?.querySelector('.import-rail-tab[aria-label="Calibrate"]') as HTMLButtonElement;
    calibrateTab.click();
    view.destroy();

    view = renderImageImportView();
    document.body.appendChild(view.element);
    expect(view.element.querySelector(".image-import-photo")).toBeTruthy();
  });

  it("turns the photo on screen without making a turned copy", () => {
    const original = state.fileData;
    view = renderImageImportView();
    document.body.appendChild(view.element);
    const photo = view.element.querySelector(".image-import-photo") as HTMLImageElement;
    Object.defineProperty(photo, "naturalWidth", { value: 1200, configurable: true });
    Object.defineProperty(photo, "naturalHeight", { value: 900, configurable: true });
    photo.dispatchEvent(new Event("load"));

    (view.element.querySelector('button[data-label="Rotate"]') as HTMLButtonElement).click();
    expect(state.fileData).toBe(original);
    view.destroy();

    view = renderImageImportView();
    document.body.appendChild(view.element);
    const turned = view.element.querySelector(".image-import-photo") as HTMLImageElement;
    Object.defineProperty(turned, "naturalWidth", { value: 1200, configurable: true });
    Object.defineProperty(turned, "naturalHeight", { value: 900, configurable: true });
    turned.dispatchEvent(new Event("load"));
    // The rectangle's width and height swap with the photo.
    const inputs = Array.from(view.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["9.375", "12.5"]);
  });

  it("nudges the corner using buttons around the loupe", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const grid = view.element.querySelector(".image-import-grid") as any;
    expect(grid).toBeTruthy();

    const photo = view.element.querySelector(".image-import-photo") as HTMLImageElement;
    Object.defineProperty(photo, "naturalWidth", { value: 1200, configurable: true });
    Object.defineProperty(photo, "naturalHeight", { value: 900, configurable: true });
    photo.dispatchEvent(new Event("load"));

    const loupeContainer = document.querySelector(".loupe-container") as HTMLElement;
    const callout = document.querySelector(".magnifier-callout") as SVGElement;

    // Focus corner 0
    grid.setFocusIndices([0]);
    expect(loupeContainer.style.display).toBe("block");
    expect(callout.style.display).toBe("block");

    const pointsBefore = [...grid.getFocusIndices()];
    expect(pointsBefore).toEqual([0]);

    // Click right nudge button on loupe
    const rightBtn = loupeContainer.querySelector(".loupe-nudge-right") as HTMLButtonElement;
    expect(rightBtn).toBeTruthy();
    rightBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    rightBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));

    // Loupe is still visible after nudging
    expect(loupeContainer.style.display).toBe("block");

    // Click down nudge button on loupe
    const downBtn = loupeContainer.querySelector(".loupe-nudge-down") as HTMLButtonElement;
    expect(downBtn).toBeTruthy();
    downBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    downBtn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));

    expect(loupeContainer.style.display).toBe("block");

    // Clicking elsewhere (outside) deselects and hides loupe
    document.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(grid.getFocusIndices()).toEqual([]);
    expect(loupeContainer.style.display).toBe("none");
  });

  it("does not display ghost loupe when screen coordinates are invalid or layout has not run", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const loupeContainer = document.querySelector(".loupe-container") as HTMLElement;
    // Initial display should be hidden
    expect(loupeContainer.style.display).toBe("none");

    const grid = view.element.querySelector(".image-import-grid") as any;
    // Passing non-finite or non-positive coordinates hides or keeps hidden
    grid?.setFocusIndices([]);
    expect(loupeContainer.style.display).toBe("none");
  });

  it("cleans up stray loupe and callout elements so they never leak into other views", () => {
    // Simulate stray elements created by a previous session
    const strayLoupe = document.createElement("div");
    strayLoupe.className = "loupe-container";
    document.body.appendChild(strayLoupe);

    const strayCallout = document.createElement("div");
    strayCallout.className = "magnifier-callout";
    document.body.appendChild(strayCallout);

    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Stray elements in body should have been purged on render
    expect(document.body.contains(strayLoupe)).toBe(false);
    expect(document.body.contains(strayCallout)).toBe(false);

    // New loupe and callout are exclusively inside view.element
    expect(view.element.contains(view.element.querySelector(".loupe-container"))).toBe(true);
    expect(view.element.contains(view.element.querySelector(".magnifier-callout"))).toBe(true);

    // When view is unmounted/destroyed, no loupe or callout remains in document
    view.element.remove();
    view.destroy();
    view = null;

    expect(document.querySelector(".loupe-container")).toBeNull();
    expect(document.querySelector(".magnifier-callout")).toBeNull();
  });

  it("prompts Save this pattern? when leaving before finishing import", async () => {
    state.view = "import";
    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Attempt to navigate back to Patterns
    state.view = "load";

    // Modal is opened
    await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
    const modal = document.querySelector(".modal-overlay");
    expect(modal?.textContent).toContain("Save this pattern?");
    expect(modal?.textContent).toContain("Exit without saving");

    // Clicking cancel keeps the user on the import view
    const cancelBtn = modal?.querySelector(".btn-ghost:not(.modal-discard-btn)") as HTMLButtonElement;
    cancelBtn.click();
    expect(document.querySelector(".modal-overlay")).toBeNull();
    expect(state.view).toBe("import");

    // Attempt again and choose Discard (Exit without saving)
    state.view = "load";
    await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
    const modal2 = document.querySelector(".modal-overlay");
    const discardBtn = modal2?.querySelector(".modal-discard-btn") as HTMLButtonElement;
    expect(discardBtn).toBeTruthy();
    discardBtn.click();

    await vi.waitFor(() => expect(state.view).toBe("load"));
  });

  it("prompts save modal and allows saving SVG on exit", async () => {
    const gl = fakeGl();

    state.view = "import";
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const photo = view.element.querySelector(".image-import-photo") as HTMLImageElement;
    Object.defineProperty(photo, "naturalWidth", { value: 1200, configurable: true });
    Object.defineProperty(photo, "naturalHeight", { value: 900, configurable: true });
    photo.dispatchEvent(new Event("load"));

    // Attempt to navigate to load (like clicking Patterns in sidebar)
    state.view = "load";

    await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
    const modal = document.querySelector(".modal-overlay");
    const saveModalBtn = modal?.querySelector(".modal-save-btn") as HTMLButtonElement;
    expect(saveModalBtn).toBeTruthy();

    saveModalBtn.click();
    await vi.waitFor(() => expect(state.view).toBe("load"));

    // After saving, view proceeds to load and file is an SVG
    expect(state.currentFileName.endsWith(".svg")).toBe(true);
    // The cleaned pixels themselves, not an SVG filter.
    expect(state.currentSvg).toContain("data:image/jpeg;base64,cleaned");
    expect(state.currentSvg).not.toContain("filter");
    // Leaving the import lets go of the GPU.
    view.destroy();
    view = null;
    expect(gl.dispose).toHaveBeenCalled();
  });

  it("draws the photo and the grid's lines in the canvas, with the corners in the SVG", () => {
    const gl = fakeGl();
    view = renderImageImportView();
    document.body.appendChild(view.element);
    expect(view.element.querySelector(".image-import-grid canvas")).toBe(gl.canvas);
    loadPhoto(view.element, 1200, 900);

    expect(gl.setPhoto).toHaveBeenCalledWith(view.element.querySelector(".image-import-photo"));
    const [, turns, lines] = gl.drawPhoto.mock.calls.at(-1)!;
    expect(turns).toBe(0);
    expect(lines.length).toBeGreaterThan(0);
    expect(view.element.querySelectorAll(".calibrate-grid-svg circle")).toHaveLength(4);
  });

  it("zooms the photo and its corners together in Calibrate, and remembers it", () => {
    const gl = fakeGl();
    view = renderImageImportView();
    document.body.appendChild(view.element);
    const body = view.element.querySelector(".image-import-body") as HTMLElement;
    body.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => {} });
    loadPhoto(view.element, 1200, 900);
    const corners = () => Array.from(view!.element.querySelectorAll(".calibrate-grid-svg circle")).map((c) => Number(c.getAttribute("cx")));
    const [photoBefore] = gl.drawPhoto.mock.calls.at(-1)!;
    const before = corners();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "=" }));

    const [photoAfter] = gl.drawPhoto.mock.calls.at(-1)!;
    expect(photoAfter.w).toBeCloseTo(photoBefore.w * 1.25);
    const after = corners();
    expect(after[1] - after[0]).toBeCloseTo((before[1] - before[0]) * 1.25);

    // Drawn again (another change): still zoomed.
    view.destroy();
    view = renderImageImportView();
    document.body.appendChild(view.element);
    (view.element.querySelector(".image-import-body") as HTMLElement).getBoundingClientRect = body.getBoundingClientRect;
    loadPhoto(view.element, 1200, 900);
    expect(gl.drawPhoto.mock.calls.at(-1)![0].w).toBeCloseTo(photoAfter.w);
  });

  it("makes the canvas again when the GPU stopped drawing it", () => {
    state.silentSetView("import");
    const first = fakeGl();
    view = renderImageImportView();
    document.body.appendChild(view.element);
    first.broken = true;
    createSpy?.mockRestore();
    const second = fakeGl();
    view.destroy();
    view = renderImageImportView();
    document.body.appendChild(view.element);

    expect(first.dispose).toHaveBeenCalled();
    expect(view.element.querySelector(".image-import-grid canvas")).toBe(second.canvas);
    expect(view.element.querySelector(".image-import-error")).toBeNull();
  });

  it("says the photo can't be drawn, not a blank page, when WebGL doesn't work", () => {
    createSpy = vi.spyOn(PhotoGL, "create").mockReturnValue(null);
    view = renderImageImportView();
    document.body.appendChild(view.element);

    expect(view.element.querySelector(".image-import-error")?.textContent).toBe(
      "This device stopped drawing the photo. Reload the page and try again."
    );
  });

  it("shows the result in the canvas once it's straightened and cleaned", async () => {
    const gl = fakeGl();
    state.view = "import";
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);

    (state.headerToolbar?.querySelector('.import-rail-tab[aria-label="Enhance"]') as HTMLButtonElement).click();
    view.destroy();
    view = renderImageImportView();
    document.body.appendChild(view.element);

    await vi.waitFor(() => expect(gl.clean).toHaveBeenCalled());
    expect(gl.straighten).toHaveBeenCalled();
    // The GPU's copy of the photo is kept between the steps.
    expect(gl.setPhoto).toHaveBeenCalledTimes(1);
    expect(view.element.querySelector(".image-import-body > canvas")).toBe(gl.canvas);
    // The grid's size is set in Calibrate; Enhance doesn't repeat it.
    expect(view.element.textContent).not.toContain("12.5");
  });

  const loadPhoto = (element: HTMLElement, width: number, height: number) => {
    const photo = element.querySelector(".image-import-photo") as HTMLImageElement;
    Object.defineProperty(photo, "naturalWidth", { value: width, configurable: true });
    Object.defineProperty(photo, "naturalHeight", { value: height, configurable: true });
    photo.dispatchEvent(new Event("load"));
  };

  it("starts with the grid on the photo's edges at the photo's own size", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);

    // 96 pixels to the inch: 1200 × 900 is 12.5 × 9.375 in.
    const inputs = Array.from(view.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["12.5", "9.375"]);
    // Nothing to skip: saving straight away keeps the photo as it is.
    expect(view.element.querySelector(".image-import-skip")).toBeNull();
    expect(view.element.textContent).not.toContain("Use without a size");
  });

  it("keeps the photo's own size in centimetres when that's the unit", () => {
    Engine.settings.unit = "cm";
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 960, 480);

    const inputs = Array.from(view.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["25.4", "12.7"]);
  });

  it("keeps the corners a photo had last time", async () => {
    const { computeSourceFingerprint, saveImportSettings } = await import("@/lib/storage");
    const sourceFile = state.fileData instanceof File
      ? state.fileData
      : new File([state.fileData!], state.currentFileName, { type: state.fileData!.type });
    const fp = await computeSourceFingerprint(sourceFile);
    await saveImportSettings(fp, {
      calibration: { points: [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }], width: 24, height: 18, unit: "in" },
      enhance: { cropToGrid: true },
    });
    const unsub = state.onViewChange(() => {
      view?.destroy();
      view = renderImageImportView();
      document.body.replaceChildren(view.element);
    });
    view = renderImageImportView();
    document.body.appendChild(view.element);
    await new Promise((r) => setTimeout(r, 50));
    unsub();
    loadPhoto(view.element, 1200, 900);

    const inputs = Array.from(view.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["24", "18"]);
  });

  it("leaves the loupe where it is while its arrows are clicked, and gives them no tooltips", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);
    const grid = view.element.querySelector(".image-import-grid") as any;
    grid.setFocusIndices([0]);

    const loupe = view.element.querySelector(".loupe-container") as HTMLElement;
    const before = { left: loupe.style.left, top: loupe.style.top };
    const right = loupe.querySelector(".loupe-nudge-right") as HTMLButtonElement;
    expect(right.hasAttribute("title")).toBe(false);
    expect(right.getAttribute("aria-label")).toBe("Right");

    // The mouse is over the arrow when it's clicked: the loupe mustn't move away from it.
    const r = right.getBoundingClientRect();
    view.element.dispatchEvent(new PointerEvent("pointermove", { clientX: r.left, clientY: r.top, pointerType: "mouse" }));
    right.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    right.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse" }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(loupe.style.display).toBe("block");
    expect({ left: loupe.style.left, top: loupe.style.top }).toEqual(before);
  });

  it("does not add pattern to library when save picker is cancelled, and finishes to Project or Trace pieces", async () => {
    fakeGl();
    const storageModule = await import("@/lib/storage");
    const navModule = await import("@/lib/navigation");
    const delSpy = vi.spyOn(storageModule, "deleteProject").mockResolvedValue(undefined);
    localStorage.setItem("extend-prompt-off", "true");
    state.view = "import";
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);

    const localSaveSpy = vi.spyOn(saveModule, "savePattern").mockResolvedValueOnce({
      projectId: "img-proj-1",
      workingCopySaved: true,
      fileSaved: false,
    });
    saveSpy = localSaveSpy;

    const projectBtn = state.headerToolbar?.querySelector(".import-rail-project") as HTMLButtonElement;
    const traceBtn = state.headerToolbar?.querySelector(".import-rail-edit") as HTMLButtonElement;
    expect(projectBtn).toBeTruthy();
    expect(projectBtn.classList.contains("is-primary")).toBe(true);
    expect(traceBtn).toBeTruthy();
    expect(traceBtn.textContent).toContain("Trace pieces");

    // Picker cancelled: workingCopySaved is true, fileSaved is false -> deletes temporary working copy, stays unsaved.
    projectBtn.click();
    await vi.waitFor(() => expect(localSaveSpy).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(delSpy).toHaveBeenCalledWith("img-proj-1"));
    await new Promise((r) => setTimeout(r, 20));
    expect(state.view).toBe("import");
    expect(state.currentFileName.endsWith(".jpg")).toBe(true);

    // Leaving to load still opens "Save this pattern?" because the picker was cancelled.
    state.view = "load";
    await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
    const modal = document.querySelector(".modal-overlay");
    expect(modal?.textContent).toContain("Save this pattern?");

    localSaveSpy.mockResolvedValueOnce({
      projectId: "img-proj-1",
      record: {
        id: "img-proj-1",
        name: state.currentFileName.replace(/\.[^/.]+$/, "") + ".svg",
        lastOpenedAt: Date.now(),
        revision: 1,
        bytes: 100,
        thumbnail: "",
        home: { fileName: "pattern.svg", savedRevision: 1, fileLastModified: 1 },
      },
      workingCopySaved: true,
      fileSaved: true,
    });
    (modal?.querySelector(".modal-save-btn") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(state.view).toBe("load"));
    expect(state.currentFileName.endsWith(".svg")).toBe(true);

    // Trace pieces saves and opens Edit in trace mode.
    state.view = "import";
    state.currentFileName = `saved-photo-${Math.random()}.jpg`;
    state.fileData = new Blob(["fake-image-bytes"], { type: "image/jpeg" });
    view.destroy();
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);

    localSaveSpy.mockResolvedValueOnce({
      projectId: "img-proj-2",
      record: {
        id: "img-proj-2",
        name: state.currentFileName.replace(/\.[^/.]+$/, "") + ".svg",
        lastOpenedAt: Date.now(),
        revision: 1,
        bytes: 100,
        thumbnail: "",
        home: { fileName: "saved-photo.svg", savedRevision: 1, fileLastModified: 1 },
      },
      workingCopySaved: true,
      fileSaved: true,
    });
    (state.headerToolbar?.querySelector(".import-rail-edit") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(state.view).toBe("edit"));
    expect(state.currentFileName.endsWith(".svg")).toBe(true);
    expect(navModule.consumePendingEditTool()).toBe("trace");

    delSpy.mockRestore();
    localStorage.removeItem("extend-prompt-off");
  });
});
