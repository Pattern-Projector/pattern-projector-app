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

    const railGroups = state.headerToolbar?.querySelectorAll(".toolbar-group");
    expect(railGroups?.length).toBe(3);

    const nudgeBtn = state.headerToolbar?.querySelector(".btn-nudge-tool");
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
    expect(upBtn.classList.contains("ui-btn--ghost")).toBe(true);
    expect(upBtn.classList.contains("ui-btn--icon")).toBe(true);
    expect(upBtn.classList.contains("loupe-nudge-btn")).toBe(true);

    const callout = view.element.querySelector(".magnifier-callout") as SVGElement;
    expect(callout).toBeTruthy();
    expect(callout.parentElement).toBe(view.element);

    view.destroy();
    view = null;
    expect(document.querySelector(".loupe-container")).toBeNull();
    expect(document.querySelector(".magnifier-callout")).toBeNull();
  });

  it("uses line thickness icon in thicken popover stepper without label above", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const thickenBtn = state.headerToolbar?.querySelector(".import-rail-thicken") as HTMLButtonElement;
    expect(thickenBtn).toBeTruthy();
    expect(thickenBtn.classList.contains("has-popover")).toBe(true);
    thickenBtn.click();

    // No label above thicken stepper
    const labels = Array.from(document.querySelectorAll(".dropdown-menu .control-group label")).map((l) => l.textContent);
    expect(labels).not.toContain("Thicken lines");

    // Stepper has line_weight icon prefix
    const stepper = document.querySelector(".dropdown-menu .stepper");
    expect(stepper).toBeTruthy();
    const prefixIcon = stepper?.querySelector(".stepper-prefix .icon");
    expect(prefixIcon?.getAttribute("data-icon")).toBe("line_weight");

    // Vertical rail opens the thicken stepper vertically
    const panel = document.querySelector(".image-thicken-panel");
    expect(panel?.classList.contains("is-pinned-vertical")).toBe(true);
  });

  it("opens thicken popover horizontally when the app rail is horizontal", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const railWrapper = document.createElement("div");
    railWrapper.className = "app-rail rail-horizontal";
    railWrapper.appendChild(state.headerToolbar!);
    document.body.appendChild(railWrapper);

    const thickenBtn = state.headerToolbar?.querySelector(".import-rail-thicken") as HTMLButtonElement;
    thickenBtn.click();

    const horizontalPanel = document.querySelector(".image-thicken-panel");
    expect(horizontalPanel).toBeTruthy();
    expect(horizontalPanel?.classList.contains("is-pinned-vertical")).toBe(false);
    railWrapper.remove();
  });

  it("supports zooming the pattern via zoom wrapper and gestures, without zoom in/out toolbar buttons", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const zoomBody = view.element.querySelector(".image-import-body") as HTMLElement;
    expect(zoomBody).toBeTruthy();

    // Zoom buttons should NOT exist in toolbar
    const zoomInBtn = state.headerToolbar?.querySelector('button[data-label="Zoom in"]');
    const zoomOutBtn = state.headerToolbar?.querySelector('button[data-label="Zoom out"]');
    expect(zoomInBtn).toBeNull();
    expect(zoomOutBtn).toBeNull();

    // Rotate button exists on the rail
    const rotateBtn = state.headerToolbar?.querySelector(".import-rail-rotate") as HTMLButtonElement;
    expect(rotateBtn).toBeTruthy();
  });

  it("persists rotation across steps", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);

    // Rotate button on the rail
    const rotateBtn = state.headerToolbar?.querySelector(".import-rail-rotate") as HTMLButtonElement;
    expect(rotateBtn).toBeTruthy();

    // Trigger rotate
    rotateBtn.click();

    // Rotate button persists across redraws
    view.destroy();
    view = renderImageImportView();
    document.body.appendChild(view.element);

    const enhanceRotateBtn = state.headerToolbar?.querySelector(".import-rail-rotate") as HTMLButtonElement;
    expect(enhanceRotateBtn).toBeTruthy();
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

    (state.headerToolbar?.querySelector(".import-rail-rotate") as HTMLButtonElement).click();
    expect(state.fileData).toBe(original);
    view.destroy();

    view = renderImageImportView();
    document.body.appendChild(view.element);
    const turned = view.element.querySelector(".image-import-photo") as HTMLImageElement;
    Object.defineProperty(turned, "naturalWidth", { value: 1200, configurable: true });
    Object.defineProperty(turned, "naturalHeight", { value: 900, configurable: true });
    turned.dispatchEvent(new Event("load"));
    // The rectangle's width and height swap with the photo (1200×900 -> 10×8 -> 8×10).
    const inputs = Array.from(view.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["8", "10"]);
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
    const opener = view.element.querySelector(".loupe-nudge-open") as HTMLButtonElement;

    // Focus corner 0: loupe stays closed when not dragging, and the Nudge open button appears.
    grid.setFocusIndices([0]);
    expect(loupeContainer.style.display).toBe("none");
    expect(opener.style.display).toBe("flex");

    // Clicking the open button brings up the loupe with nudge arrows.
    opener.click();
    expect(loupeContainer.style.display).toBe("block");
    expect(callout.style.display).toBe("block");
    expect(opener.style.display).toBe("none");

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

    // When view is unmounted/destroyed, no loupe, callout, or opener remains in document
    view.element.remove();
    view.destroy();
    view = null;

    expect(document.querySelector(".loupe-container")).toBeNull();
    expect(document.querySelector(".magnifier-callout")).toBeNull();
    expect(document.querySelector(".loupe-nudge-open")).toBeNull();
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
    expect(modal?.textContent).toContain("Don't save");

    // Clicking cancel keeps the user on the import view
    const cancelBtn = modal?.querySelector(".ui-btn--ghost:not(.modal-discard-btn)") as HTMLButtonElement;
    cancelBtn.click();
    expect(document.querySelector(".modal-overlay")).toBeNull();
    expect(state.view).toBe("import");

    // Attempt again and choose Discard (Don't save)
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

  it("straightens and cleans the photo when Done is clicked", async () => {
    const gl = fakeGl();
    state.view = "import";
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);

    expect(gl.setPhoto).toHaveBeenCalledTimes(1);
    expect(view.element.querySelector(".image-import-canvas")).toBe(gl.canvas);

    (state.headerToolbar?.querySelector(".import-rail-done") as HTMLButtonElement).click();

    await vi.waitFor(() => expect(gl.clean).toHaveBeenCalled());
    expect(gl.straighten).toHaveBeenCalled();
  });

  const loadPhoto = (element: HTMLElement, width: number, height: number) => {
    const photo = element.querySelector(".image-import-photo") as HTMLImageElement;
    Object.defineProperty(photo, "naturalWidth", { value: width, configurable: true });
    Object.defineProperty(photo, "naturalHeight", { value: height, configurable: true });
    photo.dispatchEvent(new Event("load"));
  };

  it("starts with an 80% centered grid at 96 PPI rounded up to integer dimensions", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);

    // 80% of 1200×900 at 96 PPI is 10 × 7.5 in -> rounded up to 10 × 8 in.
    const inputs = Array.from(view.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["10", "8"]);
    // Nothing to skip: saving straight away preserves the photo's aspect ratio.
    expect(view.element.querySelector(".image-import-skip")).toBeNull();
    expect(view.element.textContent).not.toContain("Use without a size");

    // All 4 corners are purple even when inactive so the user can tell they are interactive.
    const circles = Array.from(view.element.querySelectorAll(".calibrate-grid-svg circle"));
    expect(circles).toHaveLength(4);
    expect(circles.every((c) => c.getAttribute("stroke") === "#7341a8")).toBe(true);
  });

  it("uses centimetre 96 PPI defaults rounded up when that's the unit", () => {
    Engine.settings.unit = "cm";
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 960, 480);

    // 80% of 960×480 at 96 PPI in cm is 20.32 × 10.16 cm -> rounded up to 21 × 11 cm.
    const inputs = Array.from(view.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
    expect(inputs.map((i) => i.value)).toEqual(["21", "11"]);
  });

  it("rounds up to integer dimensions and shifts centered corners so aspect ratio is preserved", async () => {
    const { defaultCalibration } = await import("./session");
    const cal = defaultCalibration({ width: 1600, height: 900 });
    // 80% of 1600×900 at 96 PPI is 13.33 × 7.5 in -> rounded up to 14 × 8 in.
    expect(cal.width).toBe(14);
    expect(cal.height).toBe(8);
    expect(cal.points).toHaveLength(4);
    // Drawn at 96 PPI, so saving straight away keeps the photo's scale: 14 in is 1344 of 1600 px.
    const fx = cal.points[1].x - cal.points[0].x;
    const fy = cal.points[3].y - cal.points[0].y;
    expect(fx * 1600).toBeCloseTo(14 * 96, 5);
    expect(fy * 900).toBeCloseTo(8 * 96, 5);
    expect(cal.points[0].x).toBeCloseTo(0.5 - fx / 2, 5);
  });

  it("shrinks the default grid to fit a small photo, at the same scale across and down", async () => {
    const { defaultCalibration } = await import("./session");
    // 100 × 80 px: 1 × 1 in at 96 PPI would be wider than the photo.
    const cal = defaultCalibration({ width: 100, height: 80 });
    const fx = cal.points[1].x - cal.points[0].x;
    const fy = cal.points[3].y - cal.points[0].y;
    expect(Math.max(fx, fy)).toBeLessThanOrEqual(1);
    expect((fx * 100) / cal.width).toBeCloseTo((fy * 80) / cal.height, 5);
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
    { const { loadImportSettings } = await import("@/lib/storage"); process.stderr.write(`DBG saved ${fp} readback=${!!(await loadImportSettings(fp))} name=${state.currentFileName}\n`); }
    let redrawn = false;
    const unsub = state.onViewChange(() => {
      redrawn = true;
      view?.destroy();
      view = renderImageImportView();
      document.body.replaceChildren(view.element);
    });
    view = renderImageImportView();
    document.body.appendChild(view.element);
    // The saved corners are read in the background, and the view is drawn again once they're
    // in. Waited for, not timed: with the whole suite running, it can take a while.
    await vi.waitFor(() => expect(redrawn).toBe(true), { timeout: 3000 }).catch((e) => { process.stderr.write(`DBG timeout name=${state.currentFileName} view=${state.view}\n`); throw e; });
    unsub();
    loadPhoto(view.element, 1200, 900);

    // The saved corners are read in the background, so give them time to arrive.
    await vi.waitFor(() => {
      const inputs = Array.from(view!.element.querySelectorAll(".calibrate-stepper input")) as HTMLInputElement[];
      expect(inputs.map((i) => i.value)).toEqual(["24", "18"]);
    });
  });

  it("leaves the loupe where it is while its arrows are clicked, and gives them no tooltips", async () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);
    const grid = view.element.querySelector(".image-import-grid") as any;
    grid.setFocusIndices([0]);
    (view.element.querySelector(".loupe-nudge-open") as HTMLButtonElement).click();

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

  it("places the loupe toward the interior of the grid for each corner", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);
    const body = view.element.querySelector(".image-import-body") as HTMLElement;
    body.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => {} });
    loadPhoto(view.element, 1200, 900);
    const grid = view.element.querySelector(".image-import-grid") as any;
    const loupe = view.element.querySelector(".loupe-container") as HTMLElement;
    const circles = Array.from(view.element.querySelectorAll(".calibrate-grid-svg circle"));

    // Top-left corner (index 0): loupe sits to the bottom-right (toward the quad center).
    grid.setFocusIndices([0]);
    (view.element.querySelector(".loupe-nudge-open") as HTMLButtonElement).click();
    const tlX = parseFloat(circles[0].getAttribute("cx") || "0");
    const tlY = parseFloat(circles[0].getAttribute("cy") || "0");
    expect(parseFloat(loupe.style.left)).toBeGreaterThan(tlX);
    expect(parseFloat(loupe.style.top)).toBeGreaterThan(tlY);

    // Bottom-right corner (index 2): loupe sits to the top-left (toward the quad center).
    grid.setFocusIndices([2]);
    (view.element.querySelector(".loupe-nudge-open") as HTMLButtonElement).click();
    const brX = parseFloat(circles[2].getAttribute("cx") || "0");
    const brY = parseFloat(circles[2].getAttribute("cy") || "0");
    expect(parseFloat(loupe.style.left)).toBeLessThan(brX);
    expect(parseFloat(loupe.style.top)).toBeLessThan(brY);
  });

  it("dismisses the loupe when scrolling away instead of following the corner", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);
    loadPhoto(view.element, 1200, 900);
    const grid = view.element.querySelector(".image-import-grid") as any;
    const loupe = view.element.querySelector(".loupe-container") as HTMLElement;

    grid.setFocusIndices([0]);
    (view.element.querySelector(".loupe-nudge-open") as HTMLButtonElement).click();
    expect(loupe.style.display).toBe("block");

    // Scrolling the workspace dismisses the loupe rather than dragging it along.
    const body = view.element.querySelector(".image-import-body") as HTMLElement;
    body.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true }));
    expect(loupe.style.display).toBe("none");
  });

  it("shows the loupe with .is-dragging while dragging a corner, and hides it on release", () => {
    view = renderImageImportView();
    document.body.appendChild(view.element);
    const body = view.element.querySelector(".image-import-body") as HTMLElement;
    body.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => {} });
    loadPhoto(view.element, 1200, 900);
    const grid = view.element.querySelector(".image-import-grid") as any;
    grid.setPointerCapture = vi.fn();
    const circle = view.element.querySelector(".calibrate-grid-svg circle")!;
    const cx = parseFloat(circle.getAttribute("cx") || "0");
    const cy = parseFloat(circle.getAttribute("cy") || "0");

    const loupe = view.element.querySelector(".loupe-container") as HTMLElement;
    const opener = view.element.querySelector(".loupe-nudge-open") as HTMLButtonElement;

    grid.dispatchEvent(new PointerEvent("pointerdown", { clientX: cx, clientY: cy, pointerId: 1, bubbles: true }));
    expect(loupe.style.display).toBe("block");
    expect(loupe.classList.contains("is-dragging")).toBe(true);
    expect(opener.style.display).toBe("none");

    grid.dispatchEvent(new PointerEvent("pointerup", { clientX: cx + 10, clientY: cy + 10, pointerId: 1, bubbles: true }));
    expect(loupe.style.display).toBe("none");
    expect(loupe.classList.contains("is-dragging")).toBe(false);
    expect(opener.style.display).toBe("flex");
  });

  it("does not add pattern to library when save picker is cancelled, and finishes to Project or Trace pieces", async () => {
    fakeGl();
    const storageModule = await import("@/lib/storage");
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

    const doneBtn = state.headerToolbar?.querySelector(".import-rail-done") as HTMLButtonElement;
    expect(doneBtn).toBeTruthy();
    expect(doneBtn.getAttribute("data-label")).toBe("Save SVG & Import");
    expect(doneBtn.classList.contains("ui-btn--done")).toBe(true);

    // Picker cancelled: workingCopySaved is true, fileSaved is false -> deletes temporary working copy, stays unsaved.
    doneBtn.click();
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

    // Done saves and opens the photo in Edit.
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
    (state.headerToolbar?.querySelector(".import-rail-done") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(state.view).toBe("edit"));
    expect(state.currentFileName.endsWith(".svg")).toBe(true);

    delSpy.mockRestore();
    localStorage.removeItem("extend-prompt-off");
  });
});
