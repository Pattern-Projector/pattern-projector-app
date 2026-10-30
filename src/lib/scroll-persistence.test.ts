import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  attachScrollPersistence,
  clearScrollPositions,
  getSavedScrollPosition,
  restoreScrollPosition,
  saveScrollPosition,
} from "./scroll-persistence";

describe("scroll-persistence", () => {
  beforeEach(() => {
    clearScrollPositions();
  });

  it("saves and retrieves scroll positions", () => {
    saveScrollPosition("test-toolbar", 120, 45);
    expect(getSavedScrollPosition("test-toolbar")).toEqual({ left: 120, top: 45 });
  });

  it("restores scroll position to an element", () => {
    saveScrollPosition("test-toolbar", 150, 0);
    const div = document.createElement("div");
    restoreScrollPosition(div, "test-toolbar", "x");
    expect(div.scrollLeft).toBe(150);
  });

  it("attaches scroll listener to element and updates saved position", () => {
    const div = document.createElement("div");
    const cleanup = attachScrollPersistence(div, "test-key", "x");

    div.scrollLeft = 80;
    div.dispatchEvent(new Event("scroll"));

    expect(getSavedScrollPosition("test-key")?.left).toBe(80);

    cleanup();
    div.scrollLeft = 120;
    div.dispatchEvent(new Event("scroll"));
    // Cleanup removed listener, so saved position remains 80
    expect(getSavedScrollPosition("test-key")?.left).toBe(80);
  });

  it("restores position on newly attached element", () => {
    saveScrollPosition("test-toolbar-2", 200, 50);
    const div = document.createElement("div");
    attachScrollPersistence(div, "test-toolbar-2", "both");
    expect(div.scrollLeft).toBe(200);
    expect(div.scrollTop).toBe(50);
  });
});
