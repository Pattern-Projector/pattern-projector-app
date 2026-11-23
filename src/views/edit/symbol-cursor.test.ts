import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { getNotchCursor, getSymbolCursor, getSymbolCursorSvg, stampSizeFromWidth, SYMBOL_INK } from "./symbol-cursor";
import { createEditCanvas } from "./canvas";
import * as Engine from "./engine";
import { EDIT_ANNOTATION_COLOR } from "./engine/state";

describe("symbol-cursor", () => {
  describe("getSymbolCursorSvg", () => {
    it("generates buttonhole SVG with lines and centered hotspot", () => {
      const info = getSymbolCursorSvg("svg-buttonhole", 20, 1);
      expect(info.svg).toContain("<svg");
      expect(info.svg).toContain("<line");
      expect(info.svg).toContain(EDIT_ANNOTATION_COLOR);
      expect(info.hotX).toBe(Math.round(info.width / 2));
      expect(info.hotY).toBe(Math.round(info.height / 2));
    });

    it("generates cross SVG for 'close'", () => {
      const info = getSymbolCursorSvg("close", 20, 1);
      expect(info.svg).toContain("<line");
      expect(info.svg).toContain(EDIT_ANNOTATION_COLOR);
      expect(info.hotX).toBe(Math.round(info.width / 2));
      expect(info.hotY).toBe(Math.round(info.height / 2));
    });

    it("generates circle outline SVG for 'radio_button_unchecked'", () => {
      const info = getSymbolCursorSvg("radio_button_unchecked", 20, 1);
      expect(info.svg).toContain("<circle");
      expect(info.svg).toContain('fill="none"');
      expect(info.svg).toContain(EDIT_ANNOTATION_COLOR);
    });

    it("generates circle plus SVG for 'add_circle'", () => {
      const info = getSymbolCursorSvg("add_circle", 20, 1);
      expect(info.svg).toContain("<circle");
      expect(info.svg).toContain("<line");
      expect(info.svg).toContain(EDIT_ANNOTATION_COLOR);
    });

    it("generates star polygon SVG for 'star'", () => {
      const info = getSymbolCursorSvg("star", 20, 1);
      expect(info.svg).toContain("<polygon");
      expect(info.svg).toContain(EDIT_ANNOTATION_COLOR);
    });

    it("falls back to buttonhole for unknown or custom icons", () => {
      const infoDefault = getSymbolCursorSvg("svg-custom", 20, 1);
      const infoButtonhole = getSymbolCursorSvg("svg-buttonhole", 20, 1);
      expect(infoDefault.svg).toBe(infoButtonhole.svg);
    });

    it("scales dimensions with stampSize", () => {
      const small = getSymbolCursorSvg("star", 20, 1);
      const large = getSymbolCursorSvg("star", 40, 1);
      expect(large.width).toBeGreaterThan(small.width);
      expect(large.height).toBeGreaterThan(small.height);
    });

    it("scales dimensions with canvas zoom", () => {
      const zoom1 = getSymbolCursorSvg("close", 20, 1);
      const zoom2 = getSymbolCursorSvg("close", 20, 2);
      expect(zoom2.width).toBeGreaterThan(zoom1.width);
      expect(zoom2.height).toBeGreaterThan(zoom1.height);
    });

    it("clamps cursor dimension to browser limits (max 128px)", () => {
      const huge = getSymbolCursorSvg("star", 100, 5); // 500px raw
      expect(huge.width).toBeLessThanOrEqual(128);
      expect(huge.height).toBeLessThanOrEqual(128);
    });

    it("clamps cursor dimension to minimum visible size (min 8px)", () => {
      const tiny = getSymbolCursorSvg("close", 10, 0.1); // 1px raw
      expect(tiny.width).toBeGreaterThanOrEqual(8);
      expect(tiny.height).toBeGreaterThanOrEqual(8);
    });
  });

  describe("sizes", () => {
    it("draws the circle with a plus the width the stamp is, with the plus out to the circle's edge", () => {
      const info = getSymbolCursorSvg("add_circle", 40, 1);
      const r = Math.round((40 * SYMBOL_INK.circle) / 2);
      expect(info.svg).toContain(`r="${r}"`);
      expect(info.svg).toContain(`x1="${Math.round(info.width / 2) - r}"`);
      expect(info.svg).toContain(`x2="${Math.round(info.width / 2) + r}"`);
    });

    it("gives a stamp's size back from how wide it's drawn", () => {
      expect(stampSizeFromWidth("svg-buttonhole", 32)).toBeCloseTo(40);
      expect(stampSizeFromWidth("add_circle", 40 * SYMBOL_INK.circle)).toBeCloseTo(40);
      expect(stampSizeFromWidth("star", 40 * 2 * SYMBOL_INK.starRadius * Math.cos(Math.PI / 10))).toBeCloseTo(40);
    });
  });

  describe("getNotchCursor", () => {
    it("formats a CSS cursor with a hotspot", () => {
      expect(getNotchCursor(1)).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\)\s+\d+\s+\d+,\s*crosshair$/);
    });

    it("grows with the zoom", () => {
      expect(getNotchCursor(2)).not.toBe(getNotchCursor(1));
    });
  });

  describe("turned cursor", () => {
    it("turns the symbol the way it will be placed, on a square with the hotspot in the middle", () => {
      const flat = getSymbolCursorSvg("svg-buttonhole", 20, 1);
      const turned = getSymbolCursorSvg("svg-buttonhole", 20, 1, 90);
      expect(flat.svg).not.toContain("rotate(");
      expect(turned.svg).toContain("rotate(90");
      expect(turned.width).toBe(turned.height);
      expect(turned.width).toBeGreaterThanOrEqual(Math.max(flat.width, flat.height));
      expect(turned.hotX).toBe(Math.round(turned.width / 2));
    });
  });

  describe("getSymbolCursor", () => {
    it("formats valid CSS cursor string with url and hotspot", () => {
      const cursor = getSymbolCursor("star", 25, 1.5);
      expect(cursor).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\)\s+\d+\s+\d+,\s*crosshair$/);
    });
  });

  describe("canvas cursor integration", () => {
    let canvasContext: ReturnType<typeof createEditCanvas> | null = null;

    beforeEach(() => {
      Engine.settings.activeTool = "select";
      Engine.settings.currentStampIcon = "svg-buttonhole";
      Engine.settings.stampSize = 20;
      Engine.settings.zoom = 1;
    });

    afterEach(() => {
      if (canvasContext) {
        canvasContext.cleanup();
        canvasContext = null;
      }
    });

    it("sets default cursor when in select tool", () => {
      canvasContext = createEditCanvas();
      Engine.settings.activeTool = "select";
      canvasContext.updateCursor();
      expect(canvasContext.workspace.style.cursor).toBe("default");
    });

    it("sets a notch cursor when the notch tool is active", () => {
      canvasContext = createEditCanvas();
      Engine.settings.activeTool = "notch";
      canvasContext.updateCursor();
      expect(canvasContext.workspace.style.cursor).toContain("data:image/svg+xml");
      expect(canvasContext.canvas.style.cursor).toContain("data:image/svg+xml");
    });

    it("sets symbol cursor when stamp tool is active", () => {
      canvasContext = createEditCanvas();
      Engine.settings.activeTool = "stamp";
      Engine.settings.currentStampIcon = "svg-buttonhole";
      canvasContext.updateCursor();
      expect(canvasContext.workspace.style.cursor).toContain("data:image/svg+xml");
      expect(canvasContext.canvas.style.cursor).toContain("data:image/svg+xml");
    });

    it("updates cursor when active symbol icon changes", () => {
      canvasContext = createEditCanvas();
      Engine.settings.activeTool = "stamp";
      Engine.settings.currentStampIcon = "star";
      canvasContext.updateCursor();
      const starCursor = canvasContext.workspace.style.cursor;
      expect(starCursor).toContain("data:image/svg+xml");

      Engine.settings.currentStampIcon = "close";
      canvasContext.updateCursor();
      const closeCursor = canvasContext.workspace.style.cursor;
      expect(closeCursor).toContain("data:image/svg+xml");
      expect(closeCursor).not.toBe(starCursor);
    });

    it("updates cursor size when zoom changes", () => {
      canvasContext = createEditCanvas();
      Engine.settings.activeTool = "stamp";
      Engine.settings.currentStampIcon = "radio_button_unchecked";
      Engine.settings.zoom = 1;
      canvasContext.updateCursor();
      const zoom1Cursor = canvasContext.workspace.style.cursor;

      Engine.settings.zoom = 2;
      canvasContext.updateCursor();
      const zoom2Cursor = canvasContext.workspace.style.cursor;

      expect(zoom2Cursor).not.toBe(zoom1Cursor);
    });

    it("updates cursor size when stampSize changes", () => {
      canvasContext = createEditCanvas();
      Engine.settings.activeTool = "stamp";
      Engine.settings.currentStampIcon = "add_circle";
      Engine.settings.stampSize = 20;
      canvasContext.updateCursor();
      const size20Cursor = canvasContext.workspace.style.cursor;

      Engine.settings.stampSize = 40;
      canvasContext.updateCursor();
      const size40Cursor = canvasContext.workspace.style.cursor;

      expect(size40Cursor).not.toBe(size20Cursor);
    });
  });
});
