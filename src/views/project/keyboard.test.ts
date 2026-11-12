import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { setupKeyboard } from "./keyboard";
import { setupProjectGestures } from "./gestures";
import type { ProjectInteractionContext } from "./interaction";
import * as Engine from "@/views/project/engine";

describe("setupKeyboard", () => {
  let container: HTMLElement;
  let ctx: ProjectInteractionContext;
  let cleanup: () => void;

  beforeEach(() => {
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
        getStitchedDimensions: vi.fn().mockReturnValue({ totalW: 1000, totalH: 800, isSVG: false })
      }
    };

    Engine.resetSession();
    Engine.settings.isCalibrating = false;
    Engine.settings.unit = "in";
    cleanup = setupKeyboard(ctx);
  });

  afterEach(() => {
    cleanup();
    container.remove();
  });

  const sendKey = (
    key: string,
    shiftKey = false,
    target: HTMLElement = container,
    mods: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean } = {},
  ) => {
    const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true, ...mods });
    Object.defineProperty(event, "target", { value: target, enumerable: true });
    container.dispatchEvent(event);
    return event;
  };
  const sendMod = (key: string, shiftKey = false) => sendKey(key, shiftKey, container, { metaKey: true });

  it("handles the pattern and view shortcuts (⌘] ⌘[, H, V, C, Z, 5, 1, D, G, N)", () => {
    expect(Engine.settings.rotation).toBe(0);
    sendMod("]");
    expect(Engine.settings.rotation).toBe(90);
    sendMod("[");
    expect(Engine.settings.rotation).toBe(0);
    sendMod("[");
    expect(Engine.settings.rotation).toBe(270);
    sendMod("]");

    expect(Engine.settings.flipH).toBe(false);
    sendKey("h");
    expect(Engine.settings.flipH).toBe(true);

    expect(Engine.settings.flipV).toBe(false);
    sendKey("v");
    expect(Engine.settings.flipV).toBe(true);

    sendKey("c");
    expect(Engine.settings.rotation).toBe(0);
    expect(Engine.settings.flipH).toBe(false);
    expect(Engine.settings.flipV).toBe(false);

    expect(Engine.settings.isMagnifying).toBe(false);
    sendKey("z");
    expect(Engine.settings.isMagnifying).toBe(true);
    sendKey("z");
    expect(Engine.settings.isMagnifying).toBe(false);

    expect(Engine.settings.isZoomedOut).toBe(false);
    sendKey("5");
    expect(Engine.settings.isZoomedOut).toBe(true);
    sendKey("1");
    expect(Engine.settings.isZoomedOut).toBe(false);
    sendMod("0");
    expect(Engine.settings.isZoomedOut).toBe(true);
    sendMod("1");
    expect(Engine.settings.isZoomedOut).toBe(false);

    expect(Engine.settings.showDraftingToolbar).toBe(false);
    sendKey("d");
    expect(Engine.settings.showDraftingToolbar).toBe(true);

    expect(Engine.settings.showGuideline).toBe(false);
    sendKey("g");
    expect(Engine.settings.showGuideline).toBe(true);
    sendKey("g");
    expect(Engine.settings.showGuideline).toBe(false);

    Engine.settings.showMovement = false;
    sendKey("n");
    expect(Engine.settings.showMovement).toBe(true);
    sendKey("n");
    expect(Engine.settings.showMovement).toBe(false);
  });

  it("leaves browser shortcuts alone: a letter with ⌘ or Ctrl isn't the plain letter", () => {
    const reload = sendKey("r", false, container, { metaKey: true });
    expect(Engine.settings.draftingMode).toBe("none");
    expect(reload.defaultPrevented).toBe(false);

    const find = sendKey("f", false, container, { ctrlKey: true });
    expect(find.defaultPrevented).toBe(false);
  });

  it("opens the show/hide panel on a tab with ⌘⇧S / ⌘⇧P, and closes it on a second press", async () => {
    const { getLastAppearanceTab } = await import("@/components/appearance-tabs");
    Engine.settings.showGuideline = true;

    sendMod("s", true);
    expect(Engine.settings.showLineSettings).toBe(true);
    expect(Engine.settings.showGuideline).toBe(false);
    expect(getLastAppearanceTab()).toBe("styles");

    sendMod("p", true);
    expect(Engine.settings.showLineSettings).toBe(true);
    expect(getLastAppearanceTab()).toBe("paths");

    sendMod("p", true);
    expect(Engine.settings.showLineSettings).toBe(false);

    // Layers: only when the pattern has layers.
    ctx.callbacks.hasLayers = () => false;
    sendMod("l", true);
    expect(Engine.settings.showLayers).toBe(false);
    ctx.callbacks.hasLayers = () => true;
    sendMod("l", true);
    expect(Engine.settings.showLayers).toBe(true);
    expect(Engine.settings.showLineSettings).toBe(false);
  });

  it("saves with ⌘S and doesn't treat ⌘⇧S as save", () => {
    const save = vi.fn();
    ctx.callbacks.save = save;
    sendMod("s");
    expect(save).toHaveBeenCalledTimes(1);
    sendMod("s", true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("toggles the Show panel with S", async () => {
    const { setLastAppearanceTab } = await import("@/components/appearance-tabs");
    setLastAppearanceTab("layers");
    Engine.settings.showLayers = false;
    Engine.settings.showLineSettings = false;
    ctx.callbacks.hasLayers = () => true;

    sendKey("s");
    expect(Engine.settings.showLayers).toBe(true);

    sendKey("s");
    expect(Engine.settings.showLayers).toBe(false);
    expect(Engine.settings.showLineSettings).toBe(false);
  });

  it("handles panning with arrow keys and fast panning with shift", () => {
    Engine.settings.panX = 0;
    Engine.settings.panY = 0;

    sendKey("ArrowRight");
    expect(Engine.settings.panX).toBe(1 / 8);

    sendKey("ArrowDown");
    expect(Engine.settings.panY).toBe(1 / 8);

    sendKey("ArrowLeft", true);
    expect(ctx.state.isShiftKey).toBe(true);
    expect(Engine.settings.panX).toBeCloseTo(-7 / 8);

    // Alt: a fine step.
    sendKey("ArrowRight", false, container, { altKey: true });
    expect(Engine.settings.panX).toBeCloseTo(-7 / 8 + 1 / 32);
  });

  it("opens the pen tool with P and turns it off on a second press; ignores R and T", () => {
    expect(Engine.settings.showDraftingToolbar).toBe(false);

    sendKey("r");
    expect(Engine.settings.showDraftingToolbar).toBe(false);
    expect(Engine.settings.draftingMode).toBe("none");

    sendKey("p");
    expect(Engine.settings.showDraftingToolbar).toBe(true);
    expect(Engine.settings.draftingMode).toBe("line");

    sendKey("t");
    expect(Engine.settings.draftingMode).toBe("line");

    sendKey("p");
    expect(Engine.settings.draftingMode).toBe("none");
    expect(Engine.settings.showDraftingToolbar).toBe(false);
  });

  it("handles Escape to cancel / deselect", () => {
    Engine.settings.showDraftingToolbar = true;
    Engine.settings.draftingMode = "rectangle";
    Engine.settings.selectedRectangleIndex = 0;

    sendKey("Escape");
    expect(Engine.settings.showDraftingToolbar).toBe(false);
    expect(Engine.settings.draftingMode).toBe("none");
    expect(Engine.settings.selectedRectangleIndex).toBe(-1);
  });

  it("handles Delete / Backspace for guidelines and drafted elements", () => {
    Engine.settings.showGuideline = true;
    Engine.settings.lines = [
      { points: [{ x: 0, y: 0 }, { x: 10, y: 10 }], unit: "in", distance: "1", angle: "0", arrowEndIndex: 1 }
    ];
    Engine.settings.selectedLineIndex = 0;

    sendKey("Delete");
    expect(Engine.settings.lines.length).toBe(0);

    Engine.settings.showGuideline = false;
    Engine.settings.rectangles = [
      { x: 0, y: 0, w: 10, h: 10, unit: "in" }
    ];
    Engine.settings.selectedRectangleIndex = 0;

    // A leftover selection with the drafting tool closed isn't deleted.
    Engine.settings.showDraftingToolbar = false;
    sendKey("Backspace");
    expect(Engine.settings.rectangles.length).toBe(1);

    // Selected (the drafting tool opens with it): deleted.
    Engine.settings.showDraftingToolbar = true;
    sendKey("Backspace");
    expect(Engine.settings.rectangles.length).toBe(0);
  });

  it("duplicates the selected drafted shape with ⌘D or ⌘J, offset and selected", () => {
    Engine.settings.showDraftingToolbar = true;
    Engine.settings.rectangles = [{ x: 0, y: 0, w: 10, h: 10, unit: "in" }];
    Engine.settings.selectedRectangleIndex = 0;
    expect(sendMod("d").defaultPrevented).toBe(true);
    expect(Engine.settings.rectangles).toHaveLength(2);
    expect(Engine.settings.rectangles[1]).toMatchObject({ x: 24, y: 24, w: 10, h: 10 });
    expect(Engine.settings.selectedRectangleIndex).toBe(1);

    Engine.settings.selectedRectangleIndex = -1;
    Engine.settings.draftingTexts = [{ id: "t1", x: 5, y: 5, text: "Hi", fontSize: 20, unit: "in" }];
    Engine.settings.selectedDraftingTextIndex = 0;
    sendMod("j");
    expect(Engine.settings.draftingTexts).toHaveLength(2);
    expect(Engine.settings.draftingTexts[1].id).not.toBe("t1");

    // Nothing selected: the browser keeps ⌘D.
    Engine.settings.selectedDraftingTextIndex = -1;
    expect(sendMod("d").defaultPrevented).toBe(false);
  });

  it("moves the arrow to the other end of the guideline when moving the pattern by its length", () => {
    Engine.settings.showGuideline = true;
    Engine.settings.lines = [
      { points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], unit: "in", distance: "1", angle: "0", arrowEndIndex: 1 }
    ];
    Engine.settings.selectedLineIndex = 0;
    const arrowPoint = () => {
      const line = Engine.settings.lines[0];
      return line.points[line.arrowEndIndex !== 0 ? 1 : 0];
    };
    expect(arrowPoint()).toEqual({ x: 10, y: 0 });

    sendKey("T", true);
    expect(arrowPoint()).toEqual({ x: 0, y: 0 });

    sendKey("T", true);
    expect(arrowPoint()).toEqual({ x: 10, y: 0 });
  });

  it("keeps the mirror on the line it was turned on with, and stops drafting while mirrored", async () => {
    const { toggleMirror, turnOffMirror, setDraftingMode } = await import("./actions");
    Engine.settings.showGuideline = true;
    Engine.settings.lines = [
      Engine.createLine({ x: 0, y: 0 }, { x: 0, y: 96 }, "in"),
      Engine.createLine({ x: 96, y: 0 }, { x: 96, y: 96 }, "in"),
    ];
    Engine.settings.showDraftingToolbar = true;
    Engine.settings.draftingMode = "rectangle";
    Engine.settings.rectangles = [{ x: 0, y: 0, w: 10, h: 10, unit: "in" }];
    Engine.settings.selectedRectangleIndex = 0;
    Engine.settings.selectedLineIndex = 0; // deselects the rectangle: one selection at a time

    toggleMirror(ctx, "left");
    expect(Engine.getActiveMirror(Engine.settings)?.index).toBe(0);
    expect(Engine.settings.draftingMode).toBe("none");
    expect(Engine.settings.selectedRectangleIndex).toBe(-1);

    // Selecting the other guideline doesn't move the mirror.
    Engine.settings.selectedLineIndex = 1;
    expect(Engine.getActiveMirror(Engine.settings)?.index).toBe(0);

    // No drawing while mirrored.
    setDraftingMode(ctx, "line");
    expect(Engine.settings.draftingMode).toBe("none");
    sendKey("r");
    expect(Engine.settings.draftingMode).toBe("none");

    // The other line's mirror button switches to it; the same one again turns it off.
    toggleMirror(ctx, "left");
    expect(Engine.getActiveMirror(Engine.settings)?.index).toBe(1);
    toggleMirror(ctx, "left");
    expect(Engine.getActiveMirror(Engine.settings)).toBeNull();

    toggleMirror(ctx, "right");
    turnOffMirror(ctx);
    expect(Engine.settings.isMirroring).toBe(false);
    expect(Engine.settings.isWaitingToDrawNewLine).toBe(true);
    setDraftingMode(ctx, "line");
    expect(Engine.settings.draftingMode).toBe("line");
  });

  it("draws with the pen: points, undo, Enter to finish (a one-point line is dropped), Esc too", async () => {
    const { penAddPoint, finishPen } = await import("./actions");
    Engine.settings.draftingLines = [];
    Engine.settings.showDraftingToolbar = false;
    Engine.settings.draftingMode = "none";
    Engine.settings.penLineIndex = -1;
    sendKey("p");
    expect(Engine.settings.draftingMode).toBe("line");

    penAddPoint(ctx, { x: 0, y: 0 });
    penAddPoint(ctx, { x: 96, y: 0 });
    penAddPoint(ctx, { x: 96, y: 96 });
    expect(Engine.settings.draftingLines[0].nodes).toHaveLength(3);

    sendKey("Backspace");
    expect(Engine.settings.draftingLines[0].nodes).toHaveLength(2);

    sendKey("Enter");
    expect(Engine.settings.penLineIndex).toBe(-1);
    expect(Engine.settings.draftingMode).toBe("none");
    expect(Engine.settings.selectedDraftingLineIndex).toBe(0);

    // A second line with a single point doesn't stay.
    sendKey("p");
    penAddPoint(ctx, { x: 10, y: 10 });
    sendKey("Escape");
    expect(Engine.settings.draftingLines).toHaveLength(1);

    // Closing makes a shape: one more segment, back to the start.
    sendKey("p");
    penAddPoint(ctx, { x: 0, y: 0 });
    penAddPoint(ctx, { x: 50, y: 0 });
    penAddPoint(ctx, { x: 50, y: 50 });
    finishPen(ctx, { close: true });
    const shape = Engine.settings.draftingLines[1];
    expect(shape.closed).toBe(true);
    expect(shape.nodes).toHaveLength(3);
  });

  it("accepts math in the guideline angle and wraps it to 0-360", async () => {
    const { parseLineAngle } = await import("./actions");
    expect(parseLineAngle("90+45")).toBe(135);
    expect(parseLineAngle("-30")).toBe(330);
    expect(parseLineAngle("360")).toBe(360);
    expect(parseLineAngle("400")).toBe(40);
    expect(parseLineAngle("0")).toBe(0);
    expect(parseLineAngle("90+")).toBeNull();
    expect(parseLineAngle("abc")).toBeNull();
  });

  it("accepts math in the guideline length", async () => {
    const { updateLineDistance } = await import("./actions");
    Engine.settings.showGuideline = true;
    Engine.settings.lines = [Engine.createLine({ x: 0, y: 0 }, { x: 96, y: 0 }, "in")];
    Engine.settings.selectedLineIndex = 0;

    updateLineDistance(ctx as any, "1+1/2");
    expect(Engine.settings.lines[0].points[1].x).toBeCloseTo(144);

    updateLineDistance(ctx as any, "2 1/4");
    expect(Engine.settings.lines[0].points[1].x).toBeCloseTo(216);

    // Half-typed input leaves the line alone.
    updateLineDistance(ctx as any, "3+");
    expect(Engine.settings.lines[0].points[1].x).toBeCloseTo(216);
  });

  it("switches a guideline between inches and centimetres without changing its length", async () => {
    const { toggleLineUnit } = await import("./actions");
    Engine.settings.showGuideline = true;
    Engine.settings.lines = [Engine.createLine({ x: 0, y: 0 }, { x: 96, y: 0 }, "in")];
    Engine.settings.selectedLineIndex = 0;
    expect(Engine.settings.lines[0].distance).toBe("1.000");

    toggleLineUnit(ctx as any);
    expect(Engine.settings.lines[0].unit).toBe("cm");
    expect(Engine.settings.lines[0].distance).toBe("2.540");
    expect(Engine.settings.lines[0].points[1]).toEqual({ x: 96, y: 0 });

    toggleLineUnit(ctx as any);
    expect(Engine.settings.lines[0].unit).toBe("in");
    expect(Engine.settings.lines[0].distance).toBe("1.000");
  });

  it("ignores key events when typing inside input elements", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);

    const initialRotation = Engine.settings.rotation;
    sendMod("]");
    const afterShortcut = Engine.settings.rotation;
    expect(afterShortcut).not.toBe(initialRotation);
    sendKey("]", false, input, { metaKey: true });
    expect(Engine.settings.rotation).toBe(afterShortcut);
    sendKey("g", false, input);
    expect(Engine.settings.showGuideline).toBe(false);
    Engine.settings.rotation = initialRotation;

    input.remove();
  });

  it("updates magnifier position on touch press and drag without moving canvas, and disables on release", () => {
    (ctx.elements.workspace as any).setPointerCapture = vi.fn();
    (ctx.elements.workspace as any).releasePointerCapture = vi.fn();
    (ctx.elements.workspace as any).hasPointerCapture = vi.fn().mockReturnValue(true);

    Engine.settings.points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    const cleanupGestures = setupProjectGestures(ctx);

    Engine.settings.isMagnifying = true;
    ctx.elements.workspace.classList.add("magnifying");

    const pointerDownEvent = new PointerEvent("pointerdown", {
      clientX: 150,
      clientY: 200,
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true
    });
    ctx.elements.workspace.dispatchEvent(pointerDownEvent);

    expect(ctx.state.isPanning).toBe(false);
    expect(ctx.elements.magnifier.style.display).toBe("block");
    expect((ctx.elements.workspace as any).setPointerCapture).toHaveBeenCalledWith(1);

    const pointerMoveEvent = new PointerEvent("pointermove", {
      clientX: 250,
      clientY: 300,
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true
    });
    ctx.elements.workspace.dispatchEvent(pointerMoveEvent);

    expect(ctx.state.isPanning).toBe(false);
    expect(ctx.elements.magnifier.style.width).toBe("100px");
    expect(ctx.elements.magnifier.style.left).toBe("200px");
    expect(ctx.elements.magnifier.style.top).toBe("180px");
    expect(ctx.elements.crosshair.style.display).toBe("");

    const pointerUpEvent = new PointerEvent("pointerup", {
      clientX: 250,
      clientY: 300,
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true
    });
    ctx.elements.workspace.dispatchEvent(pointerUpEvent);

    expect(Engine.settings.isMagnifying).toBe(false);
    expect(ctx.elements.workspace.classList.contains("magnifying")).toBe(false);
    expect(ctx.elements.magnifier.style.display).toBe("none");
    expect(ctx.callbacks.refreshView).toHaveBeenCalled();

    cleanupGestures();
  });

  it("toggles magnify active on button click and displays pattern in magnifier on workspace touch and drag", async () => {
    const { toggleMagnify } = await import("./actions");
    (ctx.elements.workspace as any).setPointerCapture = vi.fn();
    (ctx.elements.workspace as any).releasePointerCapture = vi.fn();
    (ctx.elements.workspace as any).hasPointerCapture = vi.fn().mockReturnValue(true);

    const patternLayer = document.createElement("div");
    patternLayer.className = "pattern-layer";
    patternLayer.innerHTML = "<svg><path d='M0 0 L10 10'/></svg>";
    patternLayer.style.setProperty("--theme-filter", "invert(1)");
    patternLayer.style.setProperty("--line-weight", "2px");
    ctx.elements.workspace.appendChild(patternLayer);

    const cleanupGestures = setupProjectGestures(ctx);

    // 1. Tap magnify button to activate tool without showing circle yet
    toggleMagnify(ctx);
    expect(Engine.settings.isMagnifying).toBe(true);
    expect(ctx.elements.magnifier.style.display).toBe("");
    expect(ctx.callbacks.refreshView).toHaveBeenCalled();

    // 2. Touch and drag on workspace to use magnifier on the pattern
    ctx.elements.workspace.dispatchEvent(new PointerEvent("pointerdown", {
      clientX: 150,
      clientY: 200,
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true
    }));

    expect(ctx.elements.magnifier.style.display).toBe("block");
    expect(ctx.elements.magContent.style.display).toBe("block");
    expect(ctx.elements.magContent.innerHTML).toBe("<svg><path d=\"M0 0 L10 10\"></path></svg>");
    expect(ctx.elements.magContent.style.getPropertyValue("--theme-filter")).toBe("invert(1)");
    expect(ctx.elements.magContent.style.getPropertyValue("--line-weight")).toBe("2px");

    ctx.elements.workspace.dispatchEvent(new PointerEvent("pointermove", {
      clientX: 200,
      clientY: 250,
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true
    }));

    expect(ctx.elements.magnifier.style.left).toBe("150px");

    ctx.elements.workspace.dispatchEvent(new PointerEvent("pointerup", {
      clientX: 200,
      clientY: 250,
      pointerId: 2,
      pointerType: "touch",
      isPrimary: true,
      bubbles: true
    }));

    expect(Engine.settings.isMagnifying).toBe(false);
    expect(ctx.elements.magnifier.style.display).toBe("none");

    cleanupGestures();
  });
});
