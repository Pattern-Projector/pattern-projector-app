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
    it("shows just a large, centred Add pattern card when no patterns are loaded yet", async () => {
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue([]);

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      // Allow lazy loading of recents to complete
      await new Promise((r) => setTimeout(r, 50));

      const card = view.element.querySelector(".add-pattern-card");
      expect(card).not.toBeNull();
      expect(card?.classList.contains("is-hero")).toBe(true);
      expect(view.element.querySelectorAll(".recent-card")).toHaveLength(1);
      expect(card?.textContent).toContain("New Pattern");
      expect(card?.textContent).toContain("Drop here or browse files");
      expect(card?.textContent).toContain("PDF, SVG, JPEG, PNG");
      expect(Array.from(card!.querySelectorAll(".material-symbols-rounded")).map((i) => i.textContent)).toEqual(["apparel", "add"]);

      unsub();
      view.destroy();
    });

    it("renders the Add pattern card and up to 12 pattern cards, each with its name at the bottom", async () => {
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

      // Add pattern first (normal size), then the 12 most recent patterns.
      const cards = view.element.querySelectorAll(".recent-card");
      expect(cards.length).toBe(13);
      expect(cards[0].classList.contains("add-pattern-card")).toBe(true);
      expect(cards[0].classList.contains("is-hero")).toBe(false);

      const fileCard = cards[1];
      const children = Array.from(fileCard.children).filter((c) => !c.classList.contains("loading-overlay"));
      // Thumbnail is first child
      expect(children[0].classList.contains("thumbnail")).toBe(true);
      // Name area is second child (at the bottom)
      expect(children[1].classList.contains("name-area")).toBe(true);
      expect(children[1].querySelector(".name")?.textContent).toBe("summer dress pattern 1");

      unsub();
      view.destroy();
    });

    it("ensures the recolor-green SVG filter is mounted for green theme thumbnails", () => {
      expect(document.getElementById("recolor-green")).toBeNull();
      const view = renderLoadView();
      const filter = document.getElementById("recolor-green");
      expect(filter).not.toBeNull();
      expect(filter?.tagName.toLowerCase()).toBe("filter");
      view.destroy();
    });
  });
});
