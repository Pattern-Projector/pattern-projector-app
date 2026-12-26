import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderLoadView, invalidateLoadViewCache, drawStaleThumbnails } from "./index";
import { formatPatternName } from "@/lib/opening";
import { state } from "@/state";
import * as storage from "@/lib/storage";
import * as Engine from "@/views/project/engine";
import * as thumbnail from "@/lib/thumbnail";

/** Waits until `check` passes, however busy the computer is, rather than for a set time. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 10 });
/** Waits for the patterns to be read and their cards shown, after the Add pattern card. */
const cardsShown = (view: () => { element: HTMLElement }) =>
  until(() => expect(view().element.querySelectorAll(".recent-card").length).toBeGreaterThan(1));

describe("Load View", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
    invalidateLoadViewCache();
    state.currentProjectId = null;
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
      vi.spyOn(storage, "listProjects").mockResolvedValue([]);

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await until(() => expect(view.element.querySelector(".add-pattern-card.is-hero")).not.toBeNull());

      const card = view.element.querySelector(".add-pattern-card");
      expect(card).not.toBeNull();
      expect(card?.classList.contains("is-hero")).toBe(true);
      expect(view.element.querySelectorAll(".recent-card")).toHaveLength(1);
      expect(card?.querySelector(".open-card-title")?.textContent).toBe("Project a pattern");
      // File tabs say what the pattern opens in. Project is lit until the user picks Edit.
      expect(card?.querySelector(".card-mode-tab.is-edit")?.textContent).toContain("Edit");
      expect(card?.querySelector(".card-mode-tab.is-project")?.textContent).toContain("Project");
      expect(card?.querySelector(".card-mode-tab.is-project")?.classList.contains("is-active")).toBe(true);
      expect(card?.querySelector(".open-card-tagline")?.textContent).toBe(
        "Mirror pattern pieces, draw changes, and project to a separate screen.",
      );
      // Tapping the lit tab leaves it lit; tapping the other one picks it.
      (card?.querySelector(".card-mode-tab.is-project") as HTMLButtonElement).click();
      expect(card?.classList.contains("is-mode-project")).toBe(true);
      (card?.querySelector(".card-mode-tab.is-edit") as HTMLButtonElement).click();
      (card?.querySelector(".card-mode-tab.is-edit") as HTMLButtonElement).click();
      expect(card?.querySelector(".card-mode-tab.is-edit")?.classList.contains("is-active")).toBe(true);
      expect(card?.classList.contains("is-mode-edit")).toBe(true);
      expect(card?.querySelector(".open-card-title")?.textContent).toBe("Edit a pattern");
      expect(card?.querySelector(".open-card-tagline")?.textContent).toBe(
        "Plan your layout, clean up pattern photos, and make bust or fit alterations.",
      );
      expect(localStorage.getItem("open-card-mode")).toBe("edit");
      expect(card?.textContent).toContain("PDF, SVG, JPEG, or PNG");
      expect(card?.textContent).not.toContain("Or drop a file here");
      expect(Array.from(card!.querySelectorAll(".icon")).map((i) => i.getAttribute("data-icon"))).toContain("apparel");
      expect(Array.from(card!.querySelectorAll(".icon")).map((i) => i.getAttribute("data-icon"))).toContain("add");
      // No recent patterns, so no heading or title for them.
      expect(view.element.querySelector(".recent-heading")).toBeNull();
      expect(view.element.querySelector(".library-header .recent-title")).toBeNull();

      unsub();
      view.destroy();
    });

    it("renders the Add pattern card and up to 11 pattern cards (12 total)", async () => {
      const mockFiles = Array.from({ length: 14 }, (_, i) => ({
        id: String(i + 1),
        name: `summer_dress-pattern-${i + 1}.svg`,
        thumbnail: "<svg></svg>",
        lastOpenedAt: Date.now() - i * 1000,
        revision: 1,
        bytes: 11,
      }));
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await cardsShown(() => view);

      // Add pattern first (normal size), then the 11 most recent patterns = 12 cards total.
      const cards = view.element.querySelectorAll(".recent-card");
      expect(cards.length).toBe(12);
      expect(cards[0].classList.contains("add-pattern-card")).toBe(true);
      expect(cards[0].classList.contains("is-hero")).toBe(false);
      expect(cards[0].querySelector(".open-card-filetypes")?.textContent).toBe(
        "PDF, SVG, JPEG, or PNG",
      );
      expect(view.element.querySelector(".library-header .library-header-inner .recent-title")?.textContent).toBe("Patterns");
      expect(view.element.querySelector(".recent-projects .recent-heading")?.textContent).toContain("Up to 11 patterns");

      const closeBtn = view.element.querySelector(".recent-heading-close") as HTMLButtonElement | null;
      expect(closeBtn).not.toBeNull();
      closeBtn?.click();
      expect(view.element.querySelector(".recent-heading")).toBeNull();
      expect(view.element.querySelector(".library-header .recent-title")?.textContent).toBe("Patterns");

      const fileCard = cards[1];
      const children = Array.from(fileCard.children).filter((c) => !c.classList.contains("loading-overlay"));
      // File tabs and the name along the top, then the thumbnail.
      expect(children[0].classList.contains("card-tabbar")).toBe(true);
      expect(children[0].querySelector(".name")?.textContent).toBe("summer dress pattern 1");
      expect(children[1].classList.contains("thumbnail")).toBe(true);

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

    it("gives every card Edit and Project tabs, a ... menu, and a close x", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() },
        { id: "2", name: "shirt.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() - 1000 },
      ];
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      state.currentProjectId = "1";
      state.currentFileName = "dress.svg";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });
      await cardsShown(() => view);

      const cards = Array.from(view.element.querySelectorAll(".recent-card")).slice(1);
      expect(cards).toHaveLength(2);
      for (const card of cards) {
        expect(card.classList.contains("active-card")).toBe(false);
        expect(card.querySelector(".card-tabbar .card-mode-tab.is-edit")).not.toBeNull();
        expect(card.querySelector(".card-tabbar .card-mode-tab.is-project")).not.toBeNull();
        // Icons only on pattern cards; the lit tab is Project until Edit has been picked for a pattern.
        expect(card.querySelectorAll(".card-mode-tab-label")).toHaveLength(0);
        expect(card.querySelector(".card-mode-tab.is-project")?.classList.contains("is-active")).toBe(true);
        expect(card.querySelector(".card-tabbar .btn-card-menu")).not.toBeNull();
        expect(card.querySelector(".card-tabbar .btn-remove-card")).not.toBeNull();
        expect(card.querySelector(".card-actions")).toBeNull();
        expect(card.querySelector(".name")?.getAttribute("title")).toBeNull();
        expect(card.querySelector(".save-status-badge")).toBeNull();
      }
      expect(view.element.querySelector(".library-footer")).toBeNull();

      unsub();
      view.destroy();
    });

    it("tapping a card selects it and opens its last-used mode", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", thumbnail: "<svg></svg>", lastOpenedAt: Date.now(), revision: 1, bytes: 11 },
      ];
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      vi.spyOn(storage, "getProject").mockResolvedValue(mockFiles[0] as any);
      vi.spyOn(storage, "getProjectWithContent").mockResolvedValue({
        record: mockFiles[0] as any,
        data: new TextEncoder().encode("<svg></svg>").buffer,
      });
      state.currentProjectId = null;
      state.currentFileName = "";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });
      await cardsShown(() => view);

      (view.element.querySelectorAll(".recent-card")[1] as HTMLElement).click();
      await until(() => expect(state.view).toBe("project"));
      expect(state.currentFileName).toBe("dress.svg");
      expect(state.currentProjectId).toBe("1");

      unsub();
      view.destroy();
    });

    it("opens the ... menu on a card with Download and Print", async () => {
      const mockFiles = [
        {
          id: "1",
          name: "dress.svg",
          mimeType: "image/svg+xml",
          thumbnail: "<svg></svg>",
          lastOpened: Date.now(),
        },
      ];
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      state.currentProjectId = "1";
      state.currentFileName = "dress.svg";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await cardsShown(() => view);

      const menuBtn = view.element.querySelector(".btn-card-menu") as HTMLButtonElement;
      expect(menuBtn).not.toBeNull();
      menuBtn.click();

      const popover = view.element.querySelector(".card-menu-popover");
      expect(popover).not.toBeNull();
      expect(popover?.textContent).toContain("Download");
      expect(popover?.textContent).toContain("Print");
      expect(popover?.textContent).not.toContain("Open in");

      unsub();
      view.destroy();
    });

    it("tapping a card's tab opens the pattern in that mode", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", mimeType: "image/svg+xml", thumbnail: "<svg></svg>", lastOpened: Date.now() },
      ];
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      state.currentProjectId = "1";
      state.currentFileName = "dress.svg";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });
      await cardsShown(() => view);

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      const editTab = fileCard.querySelector(".card-mode-tab.is-edit") as HTMLButtonElement;
      expect(editTab.getAttribute("aria-label")).toBe("Edit");
      expect(editTab.getAttribute("title")).toBe("Edit");
      editTab.click();
      await until(() => expect(state.view).toBe("edit"));
      expect(editTab.classList.contains("is-active")).toBe(true);
      expect(JSON.parse(localStorage.getItem("pattern-last-mode") ?? "{}")["1"]).toBe("edit");
      // The card takes its lit tab's colour.
      expect(fileCard.classList.contains("is-mode-edit")).toBe(true);
      expect(fileCard.classList.contains("is-mode-project")).toBe(false);

      // The lit tab goes to its own mode too.
      state.view = "load";
      editTab.click();
      await until(() => expect(state.view).toBe("edit"));
      expect(fileCard.classList.contains("is-mode-edit")).toBe(true);

      unsub();
      view.destroy();
    });

    it("clicking a card calibrates first when opening Project", async () => {
      const mockFiles = [
        {
          id: "1",
          name: "dress.svg",
          mimeType: "image/svg+xml",
          thumbnail: "<svg></svg>",
          lastOpened: Date.now(),
        },
      ];
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      state.currentProjectId = "1";
      state.currentFileName = "dress.svg";
      state.view = "load";
      Engine.settings.isCalibrating = false;

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });

      await cardsShown(() => view);

      const card = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(card).not.toBeNull();

      card.click();
      await Promise.resolve();
      expect(Engine.settings.isCalibrating).toBe(true);
      expect(state.view).toBe("project");

      unsub();
      view.destroy();
    });

    it("selects a card with the keyboard's Enter, and avoids nested .thumbnail padding", async () => {
      const mockFiles = [
        { id: "1", name: "dress.svg", thumbnail: "<svg></svg>", lastOpenedAt: Date.now(), revision: 1, bytes: 11 },
      ];
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      vi.spyOn(storage, "getProject").mockResolvedValue(mockFiles[0] as any);
      vi.spyOn(storage, "getProjectWithContent").mockResolvedValue({
        record: mockFiles[0] as any,
        data: new TextEncoder().encode("<svg></svg>").buffer,
      });
      state.currentProjectId = null;
      state.currentFileName = "";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view = renderLoadView();
      });
      await cardsShown(() => view);

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(fileCard.getAttribute("tabindex")).toBe("0");
      expect(fileCard.querySelectorAll(".thumbnail")).toHaveLength(1);
      expect(fileCard.querySelector(".thumbnail-preview")).not.toBeNull();

      fileCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await until(() => expect(state.view).toBe("project"));
      expect(state.currentProjectId).toBe("1");

      unsub();
      view.destroy();
    });

    it("closes a pattern from Patterns with its x, without asking", async () => {
      const mockFiles = [
        {
          id: "1",
          name: "dress.svg",
          thumbnail: "<svg></svg>",
          lastOpenedAt: Date.now(),
          revision: 1,
          bytes: 11,
          exportedRevision: 1,
        },
      ];
      vi.spyOn(storage, "listProjects")
        .mockResolvedValueOnce(mockFiles as any)
        .mockResolvedValue([]);
      // The x reads the pattern as it is now before deciding whether to ask.
      vi.spyOn(storage, "getProject").mockResolvedValue(mockFiles[0] as any);
      const remove = vi.spyOn(storage, "deleteProject").mockResolvedValue();

      state.currentProjectId = "1";
      state.currentFileName = "dress.svg";
      state.view = "load";

      let view = renderLoadView();
      const unsub = state.onViewChange(() => {
        view.destroy();
        view = renderLoadView();
      });

      await cardsShown(() => view);

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(fileCard.querySelector(".btn-card-menu")).not.toBeNull();
      const removeBtn = fileCard.querySelector(".btn-remove-card") as HTMLButtonElement;
      expect(removeBtn.querySelector('[data-icon="close"]')).not.toBeNull();
      expect(removeBtn.title).toBe("Remove");

      removeBtn.click();
      await until(() => expect(remove).toHaveBeenCalledWith("1"));
      await until(() => expect(state.currentFileName).toBe(""));
      expect(document.querySelector(".modal-overlay")).toBeNull();
      expect(state.view).toBe("load");

      // Wait for card fade-out and re-render
      await until(() => expect(fileCard.classList.contains("is-finishing")).toBe(true));
      await until(() => expect(view.element.querySelector(".add-pattern-card.is-hero")).not.toBeNull());

      unsub();
      view.destroy();
    });
  });

  describe("drawStaleThumbnails", () => {
    const spies: Array<{ mockRestore: () => void }> = [];
    const spyOn = <T extends object, K extends keyof T>(obj: T, key: K) => {
      const spy = vi.spyOn(obj, key as any);
      spies.push(spy);
      return spy;
    };

    afterEach(() => {
      while (spies.length) spies.pop()!.mockRestore();
    });

    it("renders legacy SVG-text thumbnails first and redraws them in the background", async () => {
      const legacySvg = "<svg viewBox='0 0 10 10'><path d='M0 0 L10 10'/></svg>";
      const record1 = {
        id: "proj-legacy-1",
        name: "dress.svg",
        thumbnail: legacySvg,
        lastOpenedAt: Date.now(),
        revision: 3,
        bytes: legacySvg.length,
        exportedRevision: 3,
      };
      spyOn(storage, "listProjects").mockResolvedValue([record1 as any]);
      const getContent = spyOn(storage, "getProjectWithContent").mockResolvedValue({
        record: record1 as any,
        data: new TextEncoder().encode(legacySvg).buffer,
      });
      const renderThumb = spyOn(thumbnail, "renderSvgThumbnail").mockResolvedValue("data:image/webp;base64,redrawn");
      const updateProj = spyOn(storage, "updateProject").mockResolvedValue({
        ...record1,
        thumbnail: "data:image/webp;base64,redrawn",
        thumbnailRevision: 3,
      } as any);

      let view = renderLoadView();
      document.body.replaceChildren(view.element);
      const unsub = state.onViewChange(() => {
        view.destroy();
        view = renderLoadView();
        document.body.replaceChildren(view.element);
      });

      await vi.waitFor(() => expect(updateProj).toHaveBeenCalledWith("proj-legacy-1", {
        thumbnail: "data:image/webp;base64,redrawn",
        thumbnailRevision: 3,
      }));
      expect(getContent).toHaveBeenCalledWith("proj-legacy-1");
      expect(renderThumb).toHaveBeenCalledWith(legacySvg);

      const finalImg = document.querySelector('.recent-card[data-id="proj-legacy-1"] .thumbnail-preview img') as HTMLImageElement;
      expect(finalImg.src).toBe("data:image/webp;base64,redrawn");

      // Legacy SVG-text thumbnails still display as data:image/svg+xml when redraw returns "".
      unsub();
      view.destroy();
      invalidateLoadViewCache();
      const record2 = {
        id: "proj-legacy-2",
        name: "skirt.svg",
        thumbnail: legacySvg,
        lastOpenedAt: Date.now(),
        revision: 1,
        bytes: legacySvg.length,
        exportedRevision: 1,
      };
      spyOn(storage, "listProjects").mockResolvedValue([record2 as any]);
      getContent.mockResolvedValue({
        record: record2 as any,
        data: new TextEncoder().encode(legacySvg).buffer,
      });
      renderThumb.mockResolvedValue("");

      let view2 = renderLoadView();
      document.body.replaceChildren(view2.element);
      const unsub2 = state.onViewChange(() => {
        view2.destroy();
        view2 = renderLoadView();
        document.body.replaceChildren(view2.element);
      });

      await vi.waitFor(() => {
        const img = document.querySelector('.recent-card[data-id="proj-legacy-2"] .thumbnail-preview img') as HTMLImageElement | null;
        expect(img?.src).toBe(`data:image/svg+xml;utf8,${encodeURIComponent(legacySvg)}`);
      });
      await vi.waitFor(() => expect(renderThumb).toHaveBeenCalledTimes(2));

      unsub2();
      view2.destroy();
    });

    it("skips projects whose data URL thumbnail already matches the current revision", async () => {
      const record = {
        id: "proj-up-to-date",
        name: "shirt.svg",
        thumbnail: "data:image/webp;base64,already-current",
        thumbnailRevision: 5,
        revision: 5,
        lastOpenedAt: Date.now(),
        bytes: 42,
        exportedRevision: 5,
      };
      spyOn(storage, "listProjects").mockResolvedValue([record as any]);
      const getContent = spyOn(storage, "getProjectWithContent");
      const renderThumb = spyOn(thumbnail, "renderSvgThumbnail");
      const updateProj = spyOn(storage, "updateProject");

      let view = renderLoadView();
      document.body.replaceChildren(view.element);
      const unsub = state.onViewChange(() => {
        view.destroy();
        view = renderLoadView();
        document.body.replaceChildren(view.element);
      });

      await cardsShown(() => view);
      // A moment in which a redraw would have started.
      await new Promise((r) => setTimeout(r, 50));

      const img = document.querySelector('.recent-card[data-id="proj-up-to-date"] .thumbnail-preview img') as HTMLImageElement | null;
      expect(img?.src).toBe("data:image/webp;base64,already-current");
      expect(getContent).not.toHaveBeenCalled();
      expect(renderThumb).not.toHaveBeenCalled();
      expect(updateProj).not.toHaveBeenCalled();

      unsub();
      view.destroy();
    });

    it("records failed thumbnail renders and does not retry the same revision", async () => {
      const svg = "<svg viewBox='0 0 10 10'></svg>";
      const record = {
        id: "proj-fail",
        name: "bad.svg",
        thumbnail: "",
        revision: 2,
        lastOpenedAt: Date.now(),
        bytes: svg.length,
        exportedRevision: 2,
      };
      const getContent = spyOn(storage, "getProjectWithContent").mockResolvedValue({
        record: record as any,
        data: new TextEncoder().encode(svg).buffer,
      });
      const renderThumb = spyOn(thumbnail, "renderSvgThumbnail").mockResolvedValue("");
      const updateProj = spyOn(storage, "updateProject").mockResolvedValue({
        ...record,
        thumbnail: "data:image/webp;base64,fixed",
        thumbnailRevision: 3,
      } as any);

      await drawStaleThumbnails([record as any]);
      expect(getContent).toHaveBeenCalledTimes(1);
      expect(renderThumb).toHaveBeenCalledTimes(1);
      expect(updateProj).not.toHaveBeenCalled();

      // Same revision: skipped because it was recorded in triedThumbnails.
      await drawStaleThumbnails([record as any]);
      expect(getContent).toHaveBeenCalledTimes(1);
      expect(renderThumb).toHaveBeenCalledTimes(1);
      expect(updateProj).not.toHaveBeenCalled();

      // New revision: retried and updated when rendering succeeds.
      record.revision = 3;
      renderThumb.mockResolvedValue("data:image/webp;base64,fixed");
      await drawStaleThumbnails([record as any]);
      expect(renderThumb).toHaveBeenCalledTimes(2);
      expect(updateProj).toHaveBeenCalledWith("proj-fail", {
        thumbnail: "data:image/webp;base64,fixed",
        thumbnailRevision: 3,
      });
    });
  });
});
