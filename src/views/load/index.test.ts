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
      expect(card?.querySelector(".open-card-drop-hint")?.textContent).toBe("Or drop a file anywhere here");
      expect(card?.textContent).toContain("PDF, SVG, JPEG, PNG");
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
      expect(view.element.querySelector(".recent-heading")?.textContent).toContain("Your 11 most recent patterns");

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

    it("displays Edit and Project action buttons on active card only", async () => {
      const mockFiles = [
        {
          id: "1",
          name: "active-dress.svg",
          mimeType: "image/svg+xml",
          thumbnail: "<svg></svg>",
          lastOpened: Date.now(),
        },
        {
          id: "2",
          name: "inactive-shirt.svg",
          mimeType: "image/svg+xml",
          thumbnail: "<svg></svg>",
          lastOpened: Date.now() - 1000,
        },
      ];
      vi.spyOn(storage, "getAllRecentFiles").mockResolvedValue(mockFiles as any);
      state.currentFileName = "active-dress.svg";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const cards = view.element.querySelectorAll(".recent-card");
      // cards[0] is Add pattern card, cards[1] is active-dress, cards[2] is inactive-shirt
      const activeCard = cards[1];
      const inactiveCard = cards[2];

      expect(activeCard.classList.contains("active-card")).toBe(true);
      expect(inactiveCard.classList.contains("active-card")).toBe(false);

      const activeActions = activeCard.querySelector(".card-actions");
      expect(activeActions).not.toBeNull();
      expect(activeActions?.querySelector(".card-btn-edit")).not.toBeNull();
      expect(activeActions?.querySelector(".card-btn-project")).not.toBeNull();

      // Other cards have the buttons too, for hover; CSS hides them until then.
      expect(inactiveCard.querySelector(".card-actions .card-btn-project")).not.toBeNull();

      unsub();
      view.destroy();
    });

    it("clicking an inactive card makes it active and shows actions without navigating to project view", async () => {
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
      vi.spyOn(storage, "getFileById").mockResolvedValue({
        id: "1",
        name: "dress.svg",
        mimeType: "image/svg+xml",
        thumbnail: "<svg></svg>",
        lastOpened: Date.now(),
        data: new Blob(["<svg></svg>"], { type: "image/svg+xml" }),
      } as any);

      state.currentFileName = "";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(fileCard.classList.contains("active-card")).toBe(false);

      // Click card
      fileCard.click();
      await new Promise((r) => setTimeout(r, 50));

      // View should remain "load"
      expect(state.view).toBe("load");
      expect(state.currentFileName).toBe("dress.svg");

      const updatedCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(updatedCard.classList.contains("active-card")).toBe(true);
      expect(updatedCard.querySelector(".card-actions")).not.toBeNull();

      unsub();
      view.destroy();
    });

    it("clicking the Edit button on active card navigates to edit view", async () => {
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

    it("clicking the Project button on active card sets calibrating and navigates to project view", async () => {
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

    it("clicking an already active card body stays on load view", async () => {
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
      state.fileData = new Blob(["<svg></svg>"], { type: "image/svg+xml" });
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const activeCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      activeCard.click();

      expect(state.view).toBe("load");

      unsub();
      view.destroy();
    });

    it("activates an inactive card via keyboard Enter key and avoids nested .thumbnail padding", async () => {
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
      vi.spyOn(storage, "getFileById").mockResolvedValue({
        id: "1",
        name: "dress.svg",
        mimeType: "image/svg+xml",
        thumbnail: "<svg></svg>",
        lastOpened: Date.now(),
        data: new Blob(["<svg></svg>"], { type: "image/svg+xml" }),
      } as any);

      state.currentFileName = "";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(fileCard.getAttribute("tabindex")).toBe("0");
      expect(fileCard.getAttribute("aria-pressed")).toBe("false");
      expect(fileCard.querySelectorAll(".thumbnail")).toHaveLength(1);
      expect(fileCard.querySelector(".thumbnail-preview")).not.toBeNull();

      fileCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));

      const updatedCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(updatedCard.classList.contains("active-card")).toBe(true);
      expect(updatedCard.getAttribute("aria-pressed")).toBe("true");

      unsub();
      view.destroy();
    });

    it("opens the More menu with Project, Edit, and Delete options on a card", async () => {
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
      vi.spyOn(storage, "getFileById").mockResolvedValue({
        id: "1",
        name: "dress.svg",
        mimeType: "image/svg+xml",
        thumbnail: "<svg></svg>",
        lastOpened: Date.now(),
        data: new Blob(["<svg></svg>"], { type: "image/svg+xml" }),
      } as any);

      state.currentFileName = "";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await new Promise((r) => setTimeout(r, 50));

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      const moreBtn = fileCard.querySelector(".btn-more-card") as HTMLButtonElement;
      expect(moreBtn).not.toBeNull();
      expect(document.querySelector(".card-more-menu")).toBeNull();

      moreBtn.click();

      const menu = document.querySelector(".card-more-menu");
      expect(menu).not.toBeNull();
      expect(menu?.querySelector(".card-menu-project")).not.toBeNull();
      expect(menu?.querySelector(".card-menu-edit")).not.toBeNull();
      expect(menu?.querySelector(".card-menu-delete")).not.toBeNull();

      // Clicking Edit in the More menu on an inactive card loads the file and navigates to edit
      (menu?.querySelector(".card-menu-edit") as HTMLButtonElement).click();
      await new Promise((r) => setTimeout(r, 50));

      expect(state.currentFileName).toBe("dress.svg");
      expect(state.view).toBe("edit");
      expect(document.querySelector(".card-more-menu")).toBeNull();

      unsub();
      view.destroy();
    });
  });
});
