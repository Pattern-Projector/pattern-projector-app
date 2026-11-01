import { describe, it, expect, beforeEach, vi } from "vitest";
import { formatPatternName, renderLoadView, invalidateLoadViewCache } from "./index";
import { state } from "@/state";
import * as storage from "@/lib/storage";

describe("Load View", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    invalidateLoadViewCache();
    state.currentFileName = "";
    state.fileData = null as any;
    state.isLoading = false;
  });

  describe("formatPatternName", () => {
    it("removes extension and replaces dashes and underscores with spaces", () => {
      expect(formatPatternName("my-super_pattern_v2.pdf")).toBe("my super pattern v2");
      expect(formatPatternName("dress-pattern-size-10.svg")).toBe("dress pattern size 10");
      expect(formatPatternName("shirt_front_A4.png")).toBe("shirt front A4");
      expect(formatPatternName("simple.pdf")).toBe("simple");
    });
  });

  describe("renderLoadView", () => {
    it("renders empty description and stitched curly arrow when no patterns are loaded yet", async () => {
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue([]);

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      // Allow lazy loading of recents to complete
      await new Promise((r) => setTimeout(r, 50));

      const container = view.element.querySelector(".empty-hero-container");
      expect(container).not.toBeNull();
      expect(container?.querySelector(".empty-hero-description")?.textContent).toContain("Drag and drop");
      expect(container?.querySelector(".stitched-arrow-svg")).not.toBeNull();
      expect(container?.querySelector(".stitched-arrow-line")?.getAttribute("d")).toContain("C");
      expect(container?.querySelector(".stitched-arrow-head")?.getAttribute("d")).toContain("L");

      unsub();
      view.destroy();
    });

    it("renders up to 12 pattern cards without an open card and with name-area at bottom", async () => {
      const mockFiles = Array.from({ length: 14 }, (_, i) => ({
        id: String(i + 1),
        name: `summer_dress-pattern-${i + 1}.svg`,
        mimeType: "image/svg+xml",
        thumbnail: "<svg></svg>",
        lastOpened: Date.now() - i * 1000,
      }));
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const cards = view.element.querySelectorAll(".recent-card");
      expect(cards.length).toBe(12);
      expect(view.element.querySelector(".open-card")).toBeNull();

      const fileCard = cards[0];
      const children = Array.from(fileCard.children).filter((c) => !c.classList.contains("loading-overlay"));
      // Thumbnail is first child
      expect(children[0].classList.contains("thumbnail")).toBe(true);
      // Name area is second child (at the bottom)
      expect(children[1].classList.contains("name-area")).toBe(true);
      expect(children[1].querySelector(".name")?.textContent).toBe("summer dress pattern 1");

      unsub();
      view.destroy();
    });
  });
});
