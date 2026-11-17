import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { formatPatternName, renderLoadView, invalidateLoadViewCache, drawStaleThumbnails } from "./index";
import { state } from "@/state";
import * as storage from "@/lib/storage";
import * as Engine from "@/views/project/engine";
import * as Extend from "@/lib/extend/controller";
import * as thumbnail from "@/lib/thumbnail";

describe("Load View", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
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

      await new Promise((r) => setTimeout(r, 50));

      // Add pattern first (normal size), then the 11 most recent patterns = 12 cards total.
      const cards = view.element.querySelectorAll(".recent-card");
      expect(cards.length).toBe(12);
      expect(cards[0].classList.contains("add-pattern-card")).toBe(true);
      expect(cards[0].classList.contains("is-hero")).toBe(false);
      expect(cards[0].querySelector(".open-card-filetypes")?.textContent).toBe(
        "PDF, SVG, JPEG or PNG",
      );
      expect(view.element.querySelector(".recent-heading")?.textContent).toContain("Up to 11 patterns");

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
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      // The pattern that was open: back in the library, it's closed.
      state.currentProjectId = "1";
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
        expect(card.querySelector(".name")?.getAttribute("title")).toBeNull();
        expect(card.querySelector(".save-status-badge")).toBeNull();
      }
      expect(view.element.querySelector(".library-footer")).toBeNull();

      unsub();
      view.destroy();
    });

    it("tapping a card selects it without navigating away", async () => {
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
      await new Promise((r) => setTimeout(r, 50));

      (view.element.querySelectorAll(".recent-card")[1] as HTMLElement).click();
      await new Promise((r) => setTimeout(r, 50));

      expect(state.currentFileName).toBe("dress.svg");
      expect(state.currentProjectId).toBe("1");
      expect(state.view).toBe("load");
      expect(view.element.querySelectorAll(".recent-card")[1].classList.contains("is-selected")).toBe(true);

      unsub();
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
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      state.currentProjectId = "1";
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
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      state.currentProjectId = "1";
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
      vi.spyOn(storage, "listProjects").mockResolvedValue(mockFiles as any);
      const start = vi.spyOn(Extend, "startExtend").mockResolvedValue(true);
      state.currentProjectId = "1";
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
      await new Promise((r) => setTimeout(r, 50));

      const fileCard = view.element.querySelectorAll(".recent-card")[1] as HTMLElement;
      expect(fileCard.getAttribute("tabindex")).toBe("0");
      expect(fileCard.querySelectorAll(".thumbnail")).toHaveLength(1);
      expect(fileCard.querySelector(".thumbnail-preview")).not.toBeNull();

      fileCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      expect(state.view).toBe("load");
      expect(state.currentProjectId).toBe("1");
      expect(view.element.querySelectorAll(".recent-card")[1].classList.contains("is-selected")).toBe(true);

      unsub();
      view.destroy();
    });

    it("takes a pattern off the active projects with its x, without asking", async () => {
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
      const remove = vi.spyOn(storage, "deleteProject").mockResolvedValue();

      state.currentProjectId = "1";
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
      expect(removeBtn.title).toBe("Finish and remove");

      removeBtn.click();
      await new Promise((r) => setTimeout(r, 50));

      expect(removeBtn.querySelector('[data-icon="check"]')).not.toBeNull();
      expect(removeBtn.classList.contains("is-finished")).toBe(true);
      expect(removeBtn.querySelector(".btn-remove-label")?.textContent).toBe("Done!");
      expect(remove).toHaveBeenCalledWith("1");
      expect(document.querySelector(".modal-overlay")).toBeNull();
      expect(state.currentFileName).toBe("");
      expect(state.view).toBe("load");

      // Wait for the Done! hold, then card fade-out and re-render
      await new Promise((r) => setTimeout(r, 380));
      expect(fileCard.classList.contains("is-finishing")).toBe(true);
      await new Promise((r) => setTimeout(r, 260));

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
