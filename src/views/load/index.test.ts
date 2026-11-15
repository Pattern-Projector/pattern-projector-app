import { describe, it, expect, beforeEach, vi } from "vitest";
import { formatPatternName, renderLoadView, invalidateLoadViewCache } from "./index";
import { state } from "@/state";
import * as storage from "@/lib/storage";
import * as Engine from "@/views/project/engine";
import * as Extend from "@/lib/extend/controller";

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
      expect(card?.textContent).toContain("Open a pattern");
      expect(card?.querySelector(".open-card-drop-hint")?.textContent).toBe("Or drop a file here");
      expect(card?.textContent).toContain("PDF, SVG, JPEG or PNG");
      expect(Array.from(card!.querySelectorAll(".icon")).map((i) => i.getAttribute("data-icon"))).toEqual(["apparel", "add"]);
      // No recent patterns, so no heading for them.
      expect(view.element.querySelector(".recent-heading")).toBeNull();

      unsub();
      view.destroy();
    });

    it("renders the Add pattern card and up to 11 pattern cards (12 total), showing the eviction hint when full", async () => {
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

      // Add pattern first (normal size), then the 11 most recent patterns = 12 cards total.
      const cards = view.element.querySelectorAll(".recent-card");
      expect(cards.length).toBe(12);
      expect(cards[0].classList.contains("add-pattern-card")).toBe(true);
      expect(cards[0].classList.contains("is-hero")).toBe(false);
      expect(cards[0].querySelector(".open-card-filetypes")?.textContent).toBe(
        "Replaces oldest: “summer dress pattern 11”",
      );
      expect(view.element.querySelector(".recent-heading")?.textContent).toContain("Your last 11 patterns");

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

    it("gives every card Edit and Project (shown on hover), with no card left picked", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() },
        { id: "2", name: "shirt.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() - 1000 },
      ];
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);
      // The pattern that was open: back in the library, it's closed.
      state.currentFileName = "dress.svg";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });
      await new Promise((r) => setTimeout(r, 50));

      const cards = Array.from(view.element.querySelectorAll(".recent-card")).slice(1);
      expect(cards).toHaveLength(2);
      for (const card of cards) {
        expect(card.classList.contains("active-card")).toBe(false);
        expect(card.querySelector(".card-actions .card-btn-edit")).not.toBeNull();
        expect(card.querySelector(".card-actions .card-btn-project")).not.toBeNull();
      }

      unsub();
      view.destroy();
    });

    it("tapping a card opens the pattern and projects it, starting with calibration", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() },
      ];
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);
      vi.spyOn(storage, "getFileById").mockResolvedValue({
        id: "1",
        name: "dress.svg",
        mimeType: "image/svg+xml",
        thumbnail: "<svg></svg>",
        lastOpened: Date.now(),
        data: new Blob(["<svg></svg>"], { type: "image/svg+xml" }),
      } as any);
      localStorage.setItem("extend-prompt-off", "true");
      state.currentFileName = "";
      state.view = "load";
      Engine.settings.isCalibrating = false;

      const view = renderLoadView();
      await new Promise((r) => setTimeout(r, 50));

      (view.element.querySelectorAll(".recent-card")[1] as HTMLElement).click();
      await new Promise((r) => setTimeout(r, 50));

      expect(state.currentFileName).toBe("dress.svg");
      expect(state.view).toBe("project");
      expect(Engine.settings.isCalibrating).toBe(true);
      // Opened from the library, so Close (or Back) goes back to it.
      expect(history.state?.fromLoad).toBe(true);

      localStorage.removeItem("extend-prompt-off");
      view.destroy();
    });

    it("clicking a card's Edit button opens it in the edit view", async () => {
      const mockFiles = [
        {
          id: "1",
          name: "dress.svg",
          mimeType: "image/svg+xml",
          thumbnail: "<svg></svg>",
          lastOpened: Date.now(),
        },
      ];
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);
      state.currentFileName = "dress.svg";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const editBtn = view.element.querySelector(".card-btn-edit") as HTMLButtonElement;
      expect(editBtn).not.toBeNull();

      editBtn.click();
      expect(state.view).toBe("edit");

      unsub();
      view.destroy();
    });

    it("clicking a card's Project button calibrates first", async () => {
      const mockFiles = [
        {
          id: "1",
          name: "dress.svg",
          mimeType: "image/svg+xml",
          thumbnail: "<svg></svg>",
          lastOpened: Date.now(),
        },
      ];
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);
      state.currentFileName = "dress.svg";
      state.view = "load";
      Engine.settings.isCalibrating = false;

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const projectBtn = view.element.querySelector(".card-btn-project") as HTMLButtonElement;
      expect(projectBtn).not.toBeNull();

      localStorage.setItem("extend-prompt-off", "true");
      projectBtn.click();
      await Promise.resolve();
      expect(Engine.settings.isCalibrating).toBe(true);
      expect(state.view).toBe("project");

      localStorage.removeItem("extend-prompt-off");
      unsub();
      view.destroy();
    });

    it("suggests extended mode before calibrating, and goes on to calibrate whichever is chosen", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() },
      ];
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);
      const start = vi.spyOn(Extend, "startExtend").mockResolvedValue(true);
      state.currentFileName = "dress.svg";

      for (const choice of [".extend-prompt-skip", ".extend-prompt-start", ".extend-prompt-never"]) {
        state.view = "load";
        Engine.settings.isCalibrating = false;
        const view = renderLoadView();
        await new Promise((r) => setTimeout(r, 50));
        (view.element.querySelector(".card-btn-project") as HTMLButtonElement).click();
        await Promise.resolve();
        // Waits for an answer.
        expect(state.view, choice).toBe("load");
        (document.querySelector(choice) as HTMLButtonElement).click();
        await Promise.resolve();
        expect(state.view, choice).toBe("project");
        expect(Engine.settings.isCalibrating, choice).toBe(true);
        view.destroy();
      }
      expect(start).toHaveBeenCalledTimes(1);

      // Not asked again after "Don't ask again".
      state.view = "load";
      const view = renderLoadView();
      await new Promise((r) => setTimeout(r, 50));
      (view.element.querySelector(".card-btn-project") as HTMLButtonElement).click();
      await Promise.resolve();
      expect(document.querySelector(".extend-prompt")).toBeNull();
      expect(state.view).toBe("project");

      localStorage.removeItem("extend-prompt-off");
      start.mockRestore();
      view.destroy();
    });

    it("projects a card with the keyboard's Enter, and avoids nested .thumbnail padding", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() },
      ];
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);
      vi.spyOn(storage, "getFileById").mockResolvedValue({
        id: "1",
        name: "dress.svg",
        mimeType: "image/svg+xml",
        thumbnail: "<svg></svg>",
        lastOpened: Date.now(),
        data: new Blob(["<svg></svg>"], { type: "image/svg+xml" }),
      } as any);
      localStorage.setItem("extend-prompt-off", "true");
      state.currentFileName = "";
      state.view = "load";

      const view = renderLoadView();
      await new Promise((r) => setTimeout(r, 50));

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(fileCard.getAttribute("tabindex")).toBe("0");
      expect(fileCard.querySelectorAll(".thumbnail")).toHaveLength(1);
      expect(fileCard.querySelector(".thumbnail-preview")).not.toBeNull();

      fileCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      expect(state.view).toBe("project");

      localStorage.removeItem("extend-prompt-off");
      view.destroy();
    });

    it("takes a pattern off the active projects with its x, without asking", async () => {
      const mockFiles = [
        {
          id: "1",
          name: "dress.svg",
          mimeType: "image/svg+xml",
          thumbnail: "<svg></svg>",
          lastOpened: Date.now(),
        },
      ];
      vi.spyOn(storage, "getAllRecentFiles")
        .mockResolvedValueOnce(mockFiles as any)
        .mockResolvedValue([]);
      const remove = vi.spyOn(storage, "removeFileFromIDB").mockResolvedValue();

      state.currentFileName = "dress.svg";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view.destroy();
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(fileCard.querySelector(".btn-more-card")).toBeNull();
      const removeBtn = fileCard.querySelector(".btn-remove-card") as HTMLButtonElement;
      expect(removeBtn.querySelector('[data-icon="close"]')).not.toBeNull();

      removeBtn.click();
      await new Promise((r) => setTimeout(r, 50));

      expect(remove).toHaveBeenCalledWith("1");
      expect(document.querySelector(".modal-overlay")).toBeNull();
      expect(state.currentFileName).toBe("");
      expect(state.view).toBe("load");

      unsub();
      view.destroy();
    });
  });
});
