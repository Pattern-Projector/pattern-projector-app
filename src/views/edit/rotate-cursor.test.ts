import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getMoveCursor, getMoveCursorSvg, getResizeCursor, getResizeCursorSvg, getRotateCursor, getRotateCursorSvg } from "@/lib/handle-cursor";
import { setupEditGestures } from "./gestures";
import { createEditCanvas } from "./canvas";
import * as Engine from "./engine";
import paper from "paper";

describe("rotate-cursor", () => {
  describe("getRotateCursorSvg", () => {
    it("generates dual curved arrow SVG with centered hotspot", () => {
      const info = getRotateCursorSvg();
      expect(info.svg).toContain("<svg");
      expect(info.svg).toContain("<path");
      expect(info.width).toBe(24);
      expect(info.height).toBe(24);
      expect(info.hotX).toBe(12);
      expect(info.hotY).toBe(12);
    });

    it("includes white contrast stroke and dark inner stroke", () => {
      const info = getRotateCursorSvg();
      expect(info.svg).toContain('stroke="#ffffff"');
      expect(info.svg).toContain('stroke="#111827"');
    });
  });

  describe("getRotateCursor", () => {
    it("formats valid CSS cursor string with url, hotspot, and crosshair fallback", () => {
      const cursor = getRotateCursor();
      expect(cursor).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\)\s+12\s+12,\s*crosshair$/);
    });
  });

  describe("gesture rotation cursor integration", () => {
    let scope: paper.PaperScope;
    let wrapper: HTMLDivElement;
    let canvas: HTMLCanvasElement;
    let cleanup: (() => void) | null = null;
    let cursorUpdated = false;

    beforeEach(() => {
      scope = new paper.PaperScope();
      scope.setup(new paper.Size(800, 600));
      Engine.setPaperScope(scope);

      wrapper = document.createElement("div");
      canvas = document.createElement("canvas");
      wrapper.appendChild(canvas);

      Engine.settings.activeTool = "select";
      Engine.settings.zoom = 1;
      Engine.settings.panX = 0;
      Engine.settings.panY = 0;
      cursorUpdated = false;
    });

    afterEach(() => {
      if (cleanup) {
        cleanup();
        cleanup = null;
      }
    });

    function setupTestGestures() {
      cleanup = setupEditGestures(wrapper, {
        canvas,
        updateTransform: () => {},
        renderDrawings: () => {},
        updateCursor: () => {
          cursorUpdated = true;
          wrapper.style.cursor = "default";
          canvas.style.cursor = "";
        },
      });
    }

    function createSelectionWithRotateHandle(center = new paper.Point(100, 100)) {
      new scope.Layer({ name: "Layer 1" });
      const textItem = new scope.PointText({
        point: center,
        content: "Test text",
        fontSize: 20,
      });
      textItem.selected = true;
      Engine.settings.activeTool = "select";
      Engine.updateLayoutSelectionBoxes();

      const rotateHandle = Engine.layoutSelectionGroup!.children.find(
        (c: any) => c.data?.isRotateHandle
      ) as paper.Path;

      const rotateHandlePos = rotateHandle.bounds.center;
      return { textItem, rotateHandle, rotateHandlePos };
    }

    it("changes cursor to rotate when hovering over rotate handle", () => {
      setupTestGestures();
      const { rotateHandlePos } = createSelectionWithRotateHandle();

      // Move over rotate handle
      const moveEvent = new PointerEvent("pointermove", {
        clientX: rotateHandlePos.x,
        clientY: rotateHandlePos.y,
        bubbles: true,
      });
      wrapper.dispatchEvent(moveEvent);

      expect(wrapper.style.cursor).toContain("data:image/svg+xml");
      expect(canvas.style.cursor).toContain("data:image/svg+xml");

      // Move away from rotate handle
      const moveAwayEvent = new PointerEvent("pointermove", {
        clientX: 400,
        clientY: 400,
        bubbles: true,
      });
      wrapper.dispatchEvent(moveAwayEvent);

      expect(cursorUpdated).toBe(true);
      expect(wrapper.style.cursor).toBe("default");
    });

    it("sets rotate cursor when pointerdown on rotate handle and keeps it while rotating", () => {
      setupTestGestures();
      const { rotateHandlePos } = createSelectionWithRotateHandle();

      // Pointer down on rotate handle
      const downEvent = new PointerEvent("pointerdown", {
        pointerId: 1,
        clientX: rotateHandlePos.x,
        clientY: rotateHandlePos.y,
        bubbles: true,
      });
      wrapper.dispatchEvent(downEvent);

      expect(wrapper.style.cursor).toContain("data:image/svg+xml");
      expect(canvas.style.cursor).toContain("data:image/svg+xml");

      // Pointer move while rotating
      const dragEvent = new PointerEvent("pointermove", {
        pointerId: 1,
        clientX: rotateHandlePos.x + 30,
        clientY: rotateHandlePos.y + 10,
        bubbles: true,
      });
      wrapper.dispatchEvent(dragEvent);

      expect(wrapper.style.cursor).toContain("data:image/svg+xml");

      // Pointer up ends rotation
      const upEvent = new PointerEvent("pointerup", {
        pointerId: 1,
        clientX: rotateHandlePos.x + 30,
        clientY: rotateHandlePos.y + 10,
        bubbles: true,
      });
      wrapper.dispatchEvent(upEvent);

      expect(cursorUpdated).toBe(true);
      expect(wrapper.style.cursor).toBe("default");
    });

    it("restores cursor when rotation is cancelled via pointercancel or stopDragging", () => {
      setupTestGestures();
      const { rotateHandlePos } = createSelectionWithRotateHandle();

      const downEvent = new PointerEvent("pointerdown", {
        pointerId: 1,
        clientX: rotateHandlePos.x,
        clientY: rotateHandlePos.y,
        bubbles: true,
      });
      wrapper.dispatchEvent(downEvent);
      expect(wrapper.style.cursor).toContain("data:image/svg+xml");

      const cancelEvent = new PointerEvent("pointercancel", {
        pointerId: 1,
        bubbles: true,
      });
      wrapper.dispatchEvent(cancelEvent);

      expect(cursorUpdated).toBe(true);
      expect(wrapper.style.cursor).toBe("default");
    });

    it("prevents updateCursor from overwriting rotate cursor during renderDrawings", () => {
      const editCanvas = createEditCanvas();
      const rotateCursor = getRotateCursor();
      editCanvas.workspace.dataset.cursor = "rotate";
      editCanvas.workspace.style.cursor = rotateCursor;

      // When renderDrawings runs (e.g. during rotation angle update)
      editCanvas.updateCursor();

      // Cursor should remain rotate cursor and not be reset to default
      expect(editCanvas.workspace.style.cursor).toBe(rotateCursor);

      delete editCanvas.workspace.dataset.cursor;
      editCanvas.updateCursor();
      expect(editCanvas.workspace.style.cursor).toBe("default");

      editCanvas.cleanup();
    });

    it("generates move and resize cursors and applies them when hovering move and resize handles", () => {
      expect(getMoveCursorSvg().svg).toContain("<svg");
      expect(getMoveCursor()).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\)\s+12\s+12,\s*move$/);
      expect(getResizeCursorSvg().svg).toContain("<svg");
      expect(getResizeCursor()).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\)\s+12\s+12,\s*nesw-resize$/);

      setupTestGestures();
      createSelectionWithRotateHandle();

      const moveHandle = Engine.layoutSelectionGroup!.children.find((c: any) => c.data?.isMoveHandle) as paper.Path;
      const scaleHandle = Engine.layoutSelectionGroup!.children.find((c: any) => c.data?.isScaleHandle) as paper.Path;
      const rotateHandle = Engine.layoutSelectionGroup!.children.find((c: any) => c.data?.isRotateHandle) as paper.Path;

      // Move and Rotate are side by side at the top (move on left, rotate on right); Resize is at top-right
      expect(moveHandle.bounds.center.y).toBeCloseTo(rotateHandle.bounds.center.y, 1);
      expect(moveHandle.bounds.center.x).toBeLessThan(rotateHandle.bounds.center.x);
      expect(scaleHandle.bounds.center.y).toBeGreaterThan(rotateHandle.bounds.center.y);

      wrapper.dispatchEvent(new PointerEvent("pointermove", {
        pointerId: 1,
        clientX: moveHandle.bounds.center.x,
        clientY: moveHandle.bounds.center.y,
        bubbles: true,
      }));
      expect(wrapper.style.cursor).toBe(getMoveCursor());

      wrapper.dispatchEvent(new PointerEvent("pointermove", {
        pointerId: 1,
        clientX: scaleHandle.bounds.center.x,
        clientY: scaleHandle.bounds.center.y,
        bubbles: true,
      }));
      expect(wrapper.style.cursor).toBe(getResizeCursor());
    });
  });
});
