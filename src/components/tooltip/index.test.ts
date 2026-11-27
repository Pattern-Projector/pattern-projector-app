import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  initTooltip,
  destroyTooltip,
  calculateTooltipPosition,
} from "./index";

describe("Tooltip Component", () => {
  let btn: HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = "";
    btn = document.createElement("button");
    btn.setAttribute("title", "Export Pattern");
    btn.id = "test-btn";
    document.body.appendChild(btn);
    initTooltip();
  });

  afterEach(() => {
    destroyTooltip();
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("calculates tooltip position with flip and clamp", () => {
    const targetRect = {
      left: 100,
      top: 50,
      right: 150,
      bottom: 80,
      width: 50,
      height: 30,
      x: 100,
      y: 50,
      toJSON: () => {},
    };
    const tooltipRect = {
      left: 0,
      top: 0,
      right: 80,
      bottom: 24,
      width: 80,
      height: 24,
      x: 0,
      y: 0,
      toJSON: () => {},
    };
    const viewport = { width: 800, height: 600 };

    const pos = calculateTooltipPosition(targetRect, tooltipRect, viewport);
    expect(pos.placement).toBe("top");
    expect(pos.top).toBe(50 - 24 - 8); // target.top - tooltip.height - margin
    expect(pos.left).toBe(100 + (50 - 80) / 2); // 85

    // Near top edge should flip to bottom
    const topEdgeRect = { ...targetRect, top: 4, bottom: 34 };
    const flippedPos = calculateTooltipPosition(topEdgeRect, tooltipRect, viewport);
    expect(flippedPos.placement).toBe("bottom");
    expect(flippedPos.top).toBe(34 + 8);
  });

  it("calculates position for touch point", () => {
    const targetRect = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => {} };
    const tooltipRect = { left: 0, top: 0, right: 100, bottom: 30, width: 100, height: 30, x: 0, y: 0, toJSON: () => {} };
    const viewport = { width: 500, height: 800 };

    const pos = calculateTooltipPosition(targetRect, tooltipRect, viewport, { x: 200, y: 300 });
    expect(pos.placement).toBe("top");
    expect(pos.top).toBe(300 - 30 - 16);
    expect(pos.left).toBe(200 - 50);
  });

  it("shows tooltip after hover delay and suppresses native title", () => {
    const tooltip = document.getElementById("app-tooltip");
    expect(tooltip).toBeTruthy();

    btn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));

    // Before delay expires
    vi.advanceTimersByTime(200);
    expect(tooltip?.classList.contains("visible")).toBe(false);

    // Title attribute should be temporarily suppressed to prevent native browser tooltip
    expect(btn.getAttribute("title")).toBeNull();
    expect(btn.dataset.tooltip).toBe("Export Pattern");

    // After delay expires
    vi.advanceTimersByTime(100);
    expect(tooltip?.classList.contains("visible")).toBe(true);
    expect(tooltip?.textContent).toBe("Export Pattern");

    // Pointer out hides tooltip and restores title
    btn.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    expect(tooltip?.classList.contains("visible")).toBe(false);
    expect(btn.getAttribute("title")).toBe("Export Pattern");
  });

  it("shows immediately on warm hop between tooltipped elements", () => {
    const btn2 = document.createElement("button");
    btn2.setAttribute("title", "Import File");
    document.body.appendChild(btn2);

    const tooltip = document.getElementById("app-tooltip");

    // Hover first button
    btn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(300);
    expect(tooltip?.classList.contains("visible")).toBe(true);

    // Leave first button
    btn.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));

    // Immediately hover second button within warm grace period
    vi.advanceTimersByTime(50);
    btn2.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));

    // Should appear with 0ms delay
    expect(tooltip?.classList.contains("visible")).toBe(true);
    expect(tooltip?.textContent).toBe("Import File");
  });

  it("shows on keyboard focus and hides on Escape", () => {
    const tooltip = document.getElementById("app-tooltip");

    btn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(tooltip?.classList.contains("visible")).toBe(true);
    expect(tooltip?.textContent).toBe("Export Pattern");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(tooltip?.classList.contains("visible")).toBe(false);
  });

  it("triggers on touchscreen long-press", () => {
    const tooltip = document.getElementById("app-tooltip");

    btn.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      pointerType: "touch",
      clientX: 100,
      clientY: 200,
    }));

    vi.advanceTimersByTime(200);
    expect(tooltip?.classList.contains("visible")).toBe(false);

    vi.advanceTimersByTime(200); // Reaches 400ms
    expect(tooltip?.classList.contains("visible")).toBe(true);
    expect(tooltip?.textContent).toBe("Export Pattern");

    // Pointer up keeps it visible briefly then hides
    btn.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true,
      pointerType: "touch",
    }));
    vi.advanceTimersByTime(1500);
    expect(tooltip?.classList.contains("visible")).toBe(false);
  });

  it("does not show tooltips when showLabels is active and suppresses browser tooltips", () => {
    document.documentElement.dataset.showLabels = "true";
    const tooltip = document.getElementById("app-tooltip");

    // Hover attempt
    btn.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(btn.getAttribute("title")).toBeNull();
    expect(btn.dataset.tooltip).toBe("Export Pattern");

    vi.advanceTimersByTime(500);
    expect(tooltip?.classList.contains("visible")).toBe(false);

    // Pointerout restores title
    btn.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    expect(btn.getAttribute("title")).toBe("Export Pattern");

    // Focus attempt
    btn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(btn.getAttribute("title")).toBeNull();
    expect(tooltip?.classList.contains("visible")).toBe(false);

    btn.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    expect(btn.getAttribute("title")).toBe("Export Pattern");

    // Touch long-press attempt
    btn.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      pointerType: "touch",
      clientX: 100,
      clientY: 200,
    }));
    vi.advanceTimersByTime(500);
    expect(tooltip?.classList.contains("visible")).toBe(false);

    delete document.documentElement.dataset.showLabels;
  });

  it("places drawer tooltips to the left (or right) of the drawer when space allows", () => {
    const targetRect = {
      left: 720,
      top: 200,
      right: 760,
      bottom: 232,
      width: 40,
      height: 32,
      x: 720,
      y: 200,
      toJSON: () => {},
    };
    const tooltipRect = {
      left: 0,
      top: 0,
      right: 120,
      bottom: 28,
      width: 120,
      height: 28,
      x: 0,
      y: 0,
      toJSON: () => {},
    };
    const viewport = { width: 1000, height: 700 };

    const rightDrawer = { ...targetRect, left: 710, right: 990, width: 280 };
    const leftPos = calculateTooltipPosition(targetRect, tooltipRect, viewport, null, rightDrawer);
    expect(leftPos.placement).toBe("left");
    expect(leftPos.left).toBe(710 - 120 - 8);
    expect(leftPos.top).toBe(200 + (32 - 28) / 2);

    const leftDrawer = { ...targetRect, left: 8, right: 288, width: 280 };
    const rightPos = calculateTooltipPosition(targetRect, tooltipRect, viewport, null, leftDrawer);
    expect(rightPos.placement).toBe("right");
    expect(rightPos.left).toBe(288 + 8);

    // Full-width bottom sheet falls back to top/bottom
    const fullSheet = { ...targetRect, left: 0, right: 1000, width: 1000 };
    const fallbackPos = calculateTooltipPosition(targetRect, tooltipRect, viewport, null, fullSheet);
    expect(fallbackPos.placement).toBe("top");
  });

  it("disables warm-hop inside .edit-drawer-content", () => {
    const drawerContent = document.createElement("div");
    drawerContent.className = "edit-drawer-content";
    const rowBtn1 = document.createElement("button");
    rowBtn1.setAttribute("title", "First row");
    const rowBtn2 = document.createElement("button");
    rowBtn2.setAttribute("title", "Second row");
    drawerContent.append(rowBtn1, rowBtn2);
    document.body.appendChild(drawerContent);

    const tooltip = document.getElementById("app-tooltip");

    rowBtn1.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(300);
    expect(tooltip?.classList.contains("visible")).toBe(true);

    rowBtn1.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    vi.advanceTimersByTime(50);
    rowBtn2.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));

    // Should NOT appear immediately via warm-hop
    expect(tooltip?.classList.contains("visible")).toBe(false);

    vi.advanceTimersByTime(300);
    expect(tooltip?.classList.contains("visible")).toBe(true);
    expect(tooltip?.textContent).toBe("Second row");
  });
});
