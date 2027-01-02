import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { setupProjectGestures } from "./gestures";
import type { ProjectInteractionContext } from "./interaction";
import * as Engine from "@/views/project/engine";

describe("two finger scrolling in project view", () => {
  let ctx: ProjectInteractionContext;
  let workspace: HTMLElement;
  let cleanup: () => void;

  beforeEach(() => {
    Engine.settings.isCalibrating = false;
    workspace = document.createElement("div");
    workspace.style.width = "800px";
    workspace.style.height = "600px";
    document.body.appendChild(workspace);

    workspace.getBoundingClientRect = vi.fn(() => ({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    }));

    (workspace as any).setPointerCapture = vi.fn();
    (workspace as any).releasePointerCapture = vi.fn();
    (workspace as any).hasPointerCapture = vi.fn().mockReturnValue(true);

    const magnifier = document.createElement("div");
    const magContent = document.createElement("div");
    const crosshair = document.createElement("div");
    const guidelinesSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as SVGElement;
    const draftingSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as SVGElement;

    ctx = {
      elements: {
        container: document.createElement("div"),
        workspace,
        crosshair,
        magnifier,
        magContent,
        guidelinesSvg,
        draftingSvg,
      },
      state: {
        isPanning: false,
        isDrawingNewLine: false,
        dragLineIndex: -1,
        dragHandleIndex: -1,
        dragRectIndex: -1,
        dragRectHandleIndex: -1,
        dragDraftingTextIndex: -1,
        dragDraftingLineIndex: -1,
        dragDraftingLineHandleIndex: -1,
        drawRequestRef: null,
        panRequestRef: null,
        startPan: { x: 0, y: 0 },
        invCal: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        isShiftKey: false,
      },
      callbacks: {
        updateTransform: vi.fn(),
        refreshView: vi.fn(),
        getStitchedDimensions: vi.fn().mockReturnValue({ totalW: 800, totalH: 600, isSVG: true }),
      },
    };

    Engine.settings.points = [
      { x: 0, y: 0 },
      { x: 800, y: 0 },
      { x: 800, y: 600 },
      { x: 0, y: 600 },
    ];
    Engine.settings.width = 800;
    Engine.settings.height = 600;
    Engine.settings.panX = 0;
    Engine.settings.panY = 0;
    Engine.settings.patternScale = 100;
    Engine.settings.showScaleMenu = false;
    Engine.settings.isZoomedOut = false;
    Engine.settings.isMagnifying = false;
    Engine.settings.showGuideline = false;
    Engine.settings.showDraftingToolbar = false;
    Engine.settings.lines = [];
    Engine.settings.draftingLines = [];
    Engine.settings.rectangles = [];
    Engine.settings.draftingTexts = [];

    cleanup = setupProjectGestures(ctx);
  });

  afterEach(() => {
    cleanup?.();
    workspace.remove();
  });

  it("scrolls with two fingers on trackpad or mouse wheel", () => {
    const initialPanX = Engine.settings.panX;
    const initialPanY = Engine.settings.panY;

    // Simulate two-finger scroll down and right
    workspace.dispatchEvent(
      new WheelEvent("wheel", {
        deltaX: 50,
        deltaY: 100,
        clientX: 400,
        clientY: 300,
        ctrlKey: false,
        bubbles: true,
      })
    );

    // Delta should be applied (moving content opposite of scroll direction)
    expect(Engine.settings.panX).not.toBe(initialPanX);
    expect(Engine.settings.panY).not.toBe(initialPanY);
    expect(ctx.state.panRequestRef).not.toBeNull();
  });

  it("keeps the magnifier showing what's under the pointer as the pattern scrolls", async () => {
    Engine.settings.isMagnifying = true;
    workspace.dispatchEvent(
      new PointerEvent("pointermove", { pointerId: 1, clientX: 400, clientY: 300, pointerType: "mouse", bubbles: true })
    );
    const magContent = ctx.elements.magContent;
    const before = magContent.style.transform;
    expect(before).not.toBe("");

    workspace.dispatchEvent(
      new WheelEvent("wheel", { deltaX: 0, deltaY: 100, clientX: 400, clientY: 300, bubbles: true })
    );
    await new Promise((r) => requestAnimationFrame(() => r(null)));

    expect(magContent.style.transform).not.toBe(before);
  });

  it("scrolls with two touch fingers moving together", () => {
    const initialPanX = Engine.settings.panX;
    const initialPanY = Engine.settings.panY;

    // Finger 1 down at (200, 200)
    workspace.dispatchEvent(
      new PointerEvent("pointerdown", {
        pointerId: 1,
        clientX: 200,
        clientY: 200,
        pointerType: "touch",
        isPrimary: true,
        bubbles: true,
      })
    );

    // Finger 2 down at (250, 200)
    workspace.dispatchEvent(
      new PointerEvent("pointerdown", {
        pointerId: 2,
        clientX: 250,
        clientY: 200,
        pointerType: "touch",
        isPrimary: false,
        bubbles: true,
      })
    );

    // Move both fingers down and right by 40px
    workspace.dispatchEvent(
      new PointerEvent("pointermove", {
        pointerId: 1,
        clientX: 240,
        clientY: 240,
        pointerType: "touch",
        bubbles: true,
      })
    );

    expect(Engine.settings.panX).not.toBe(initialPanX);
    expect(Engine.settings.panY).not.toBe(initialPanY);

    // Release fingers
    workspace.dispatchEvent(
      new PointerEvent("pointerup", {
        pointerId: 2,
        clientX: 240,
        clientY: 240,
        pointerType: "touch",
        bubbles: true,
      })
    );
    workspace.dispatchEvent(
      new PointerEvent("pointerup", {
        pointerId: 1,
        clientX: 240,
        clientY: 240,
        pointerType: "touch",
        bubbles: true,
      })
    );

    expect(ctx.callbacks.updateTransform).toHaveBeenCalled();
  });

  it("cancels single-touch drawing action when second finger touches down", () => {
    Engine.settings.showDraftingToolbar = true;
    Engine.settings.draftingMode = "line";

    // Finger 1 touches down to place a pen point
    workspace.dispatchEvent(
      new PointerEvent("pointerdown", {
        pointerId: 1,
        clientX: 300,
        clientY: 300,
        pointerType: "touch",
        isPrimary: true,
        bubbles: true,
      })
    );

    // Finger 2 touches down (user was attempting two-finger scroll)
    workspace.dispatchEvent(
      new PointerEvent("pointerdown", {
        pointerId: 2,
        clientX: 350,
        clientY: 300,
        pointerType: "touch",
        isPrimary: false,
        bubbles: true,
      })
    );

    // Any accidental line started by finger 1 should be cancelled
    expect(Engine.settings.draftingLines.length).toBe(0);
  });

  it("pinch / Ctrl+wheel zoom keeps the point under the cursor fixed", () => {
    Engine.settings.showScaleMenu = true;
    Engine.settings.isCalibrating = false;
    Engine.settings.patternScale = 100;
    Engine.settings.panX = 0;
    Engine.settings.panY = 0;

    // Cursor at (600, 450), which is (+200, +150) from mat center (400, 300).
    // Wheel zoom in by ~2x: deltaY = -100 -> zoomDelta = 1 - (-100) * 0.01 = 2.
    workspace.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: -100,
        ctrlKey: true,
        clientX: 600,
        clientY: 450,
        bubbles: true,
        cancelable: true,
      })
    );

    expect(Engine.settings.patternScale).toBe(110);
    // Pattern center shifts by (1 - 1.1) * (200, 150) = (-20, -15) so (600, 450) stays fixed.
    expect(Engine.settings.panX).toBeCloseTo(-20, 3);
    expect(Engine.settings.panY).toBeCloseTo(-15, 3);
  });

  it("keeps the align tool ready to draw another guideline after drawing one", () => {
    Engine.settings.showGuideline = true;
    Engine.settings.isWaitingToDrawNewLine = true;
    Engine.settings.isMirroring = false;

    const drawLine = (x1: number, y1: number, x2: number, y2: number) => {
      workspace.dispatchEvent(
        new PointerEvent("pointerdown", {
          pointerId: 1,
          button: 0,
          clientX: x1,
          clientY: y1,
          pointerType: "mouse",
          isPrimary: true,
          bubbles: true,
        })
      );
      workspace.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerId: 1,
          button: 0,
          clientX: x2,
          clientY: y2,
          pointerType: "mouse",
          isPrimary: true,
          bubbles: true,
        })
      );
      workspace.dispatchEvent(
        new PointerEvent("pointerup", {
          pointerId: 1,
          button: 0,
          clientX: x2,
          clientY: y2,
          pointerType: "mouse",
          isPrimary: true,
          bubbles: true,
        })
      );
    };

    drawLine(100, 100, 250, 100);
    expect(Engine.settings.lines).toHaveLength(1);
    expect(Engine.settings.showGuideline).toBe(true);
    expect(Engine.settings.isWaitingToDrawNewLine).toBe(true);

    drawLine(150, 200, 300, 250);
    expect(Engine.settings.lines).toHaveLength(2);
    expect(Engine.settings.showGuideline).toBe(true);
    expect(Engine.settings.isWaitingToDrawNewLine).toBe(true);
  });
});
