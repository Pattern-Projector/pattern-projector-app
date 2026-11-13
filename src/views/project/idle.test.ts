import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { setupIdleTimer, ProjectInteractionContext } from "./interaction";
import * as Engine from "@/views/project/engine";
import { state } from "@/state";
import * as Extend from "@/lib/extend/controller";

describe("setupIdleTimer", () => {
  let headerContainer: HTMLElement;
  let container: HTMLElement;
  let ctx: ProjectInteractionContext;

  beforeEach(() => {
    vi.useFakeTimers();

    headerContainer = document.createElement("div");
    headerContainer.id = "header-container";
    document.body.appendChild(headerContainer);

    container = document.createElement("div");
    container.className = "view-project";
    document.body.appendChild(container);

    ctx = {
      elements: {
        container,
        workspace: document.createElement("div"),
        magnifier: document.createElement("div"),
        magContent: document.createElement("div"),
        crosshair: document.createElement("div"),
        guidelinesSvg: document.createElementNS("http://www.w3.org/2000/svg", "svg"),
        draftingSvg: document.createElementNS("http://www.w3.org/2000/svg", "svg")
      },
      state: {
        isPanning: false,
        startPan: { x: 0, y: 0 },
        invCal: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        panRequestRef: null,
        drawRequestRef: null,
        dragLineIndex: -1,
        dragHandleIndex: -1,
        dragRectIndex: -1,
        dragRectHandleIndex: -1,
        isShiftKey: false,
        isDrawingNewLine: false
      },
      callbacks: {
        updateTransform: vi.fn(),
        refreshView: vi.fn(),
        getStitchedDimensions: vi.fn().mockReturnValue({ totalW: 100, totalH: 100, isSVG: true })
      }
    };

    Engine.settings.isCalibrating = false;
    Engine.settings.isZoomedOut = false;
    Engine.settings.showLayers = false;
    Engine.settings.showGuideline = false;
    Engine.settings.showDraftingToolbar = false;
    Engine.settings.showScaleMenu = false;
    state.currentFileName = "test-pattern.pdf";
    state.silentSetView("project");
  });

  afterEach(() => {
    vi.useRealTimers();
    state.silentSetView("load");
    headerContainer.remove();
    container.remove();
  });

  it("does not hide menus when view is not project (e.g. load or import)", () => {
    state.silentSetView("load");
    const timer = setupIdleTimer(ctx);

    vi.advanceTimersByTime(9000);

    expect(container.classList.contains("idle-hidden")).toBe(false);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(false);

    timer.cleanup();
  });

  it("hides menus and cursor after 8 seconds of inactivity", () => {
    const timer = setupIdleTimer(ctx);

    expect(container.classList.contains("idle-hidden")).toBe(false);
    expect(container.classList.contains("idle-cursor-none")).toBe(false);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(false);

    vi.advanceTimersByTime(8000);

    expect(container.classList.contains("idle-hidden")).toBe(true);
    expect(container.classList.contains("idle-cursor-none")).toBe(true);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(true);

    timer.cleanup();
  });

  it("keeps the menus in extended mode, where the pattern's on the other screen", () => {
    const extended = vi.spyOn(Extend, "isExtended").mockReturnValue(true);
    const timer = setupIdleTimer(ctx);
    vi.advanceTimersByTime(20000);
    expect(container.classList.contains("idle-hidden")).toBe(false);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(false);
    timer.cleanup();
    extended.mockRestore();
  });

  it("keeps the menus (and cursor) while a toolbar is open, and hides them again once it's closed", () => {
    const toolbars = ["showLayers", "showGuideline", "showDraftingToolbar", "showScaleMenu"] as const;
    for (const key of toolbars) {
      Engine.settings[key] = true;
      const timer = setupIdleTimer(ctx);
      vi.advanceTimersByTime(20000);
      expect(container.classList.contains("idle-hidden"), key).toBe(false);
      expect(container.classList.contains("idle-cursor-none"), key).toBe(false);
      expect(headerContainer.classList.contains("idle-hidden"), key).toBe(false);

      // Closed (a tap): the usual 8 seconds, then hidden.
      Engine.settings[key] = false;
      window.dispatchEvent(new Event("pointerdown"));
      vi.advanceTimersByTime(8000);
      expect(container.classList.contains("idle-hidden"), key).toBe(true);
      timer.cleanup();
    }

    // The nudge pad alone doesn't keep them up (it's open by default on touch screens).
    Engine.settings.showMovement = true;
    const timer = setupIdleTimer(ctx);
    vi.advanceTimersByTime(8000);
    expect(container.classList.contains("idle-hidden")).toBe(true);
    timer.cleanup();
    Engine.settings.showMovement = false;
  });

  it("resets idle timeout on user interaction", () => {
    const timer = setupIdleTimer(ctx);

    vi.advanceTimersByTime(5000);
    window.dispatchEvent(new Event("pointermove"));

    vi.advanceTimersByTime(5000);
    expect(container.classList.contains("idle-hidden")).toBe(false);

    vi.advanceTimersByTime(3000);
    expect(container.classList.contains("idle-hidden")).toBe(true);

    window.dispatchEvent(new Event("pointerdown"));
    expect(container.classList.contains("idle-hidden")).toBe(false);

    timer.cleanup();
  });

  it("resets idle timeout on touch screen interaction", () => {
    const timer = setupIdleTimer(ctx);

    vi.advanceTimersByTime(8000);
    expect(container.classList.contains("idle-hidden")).toBe(true);

    window.dispatchEvent(new Event("touchstart"));
    expect(container.classList.contains("idle-hidden")).toBe(false);

    vi.advanceTimersByTime(8000);
    expect(container.classList.contains("idle-hidden")).toBe(true);

    window.dispatchEvent(new Event("touchend"));
    expect(container.classList.contains("idle-hidden")).toBe(false);

    vi.advanceTimersByTime(8000);
    expect(container.classList.contains("idle-hidden")).toBe(true);

    const child = document.createElement("button");
    child.addEventListener("pointerdown", (e) => e.stopPropagation());
    container.appendChild(child);

    child.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(container.classList.contains("idle-hidden")).toBe(false);

    child.remove();
    timer.cleanup();
  });

  it("does not hide menus when calibrating", () => {
    Engine.settings.isCalibrating = true;
    const timer = setupIdleTimer(ctx);

    vi.advanceTimersByTime(9000);

    expect(container.classList.contains("idle-hidden")).toBe(false);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(false);

    timer.cleanup();
  });

  it("does not hide menus when zoomed out", () => {
    Engine.settings.isZoomedOut = true;
    const timer = setupIdleTimer(ctx);

    vi.advanceTimersByTime(9000);

    expect(container.classList.contains("idle-hidden")).toBe(false);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(false);

    timer.cleanup();
  });

  it("resets idle timeout when typing in an input element", () => {
    const timer = setupIdleTimer(ctx);
    const input = document.createElement("input");
    document.body.appendChild(input);

    vi.advanceTimersByTime(5000);
    input.dispatchEvent(new Event("input", { bubbles: true }));

    vi.advanceTimersByTime(5000);
    expect(container.classList.contains("idle-hidden")).toBe(false);

    input.remove();
    timer.cleanup();
  });

  it("does not hide menus while an input element is focused", () => {
    const timer = setupIdleTimer(ctx);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();

    vi.advanceTimersByTime(9000);

    expect(container.classList.contains("idle-hidden")).toBe(false);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(false);

    input.blur();
    input.remove();
    timer.cleanup();
  });

  it("cleans up classes and event listeners on destroy", () => {
    const timer = setupIdleTimer(ctx);

    vi.advanceTimersByTime(8000);
    expect(container.classList.contains("idle-hidden")).toBe(true);

    timer.cleanup();
    expect(container.classList.contains("idle-hidden")).toBe(false);
    expect(container.classList.contains("idle-cursor-none")).toBe(false);
    expect(headerContainer.classList.contains("idle-hidden")).toBe(false);
  });
});
