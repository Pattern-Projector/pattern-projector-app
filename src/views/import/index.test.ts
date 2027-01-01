import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getImportTabs, renderImportToolbar } from "./toolbar";
import { ElementsHistory } from "./history";
import { state } from "@/state";
import type { StitchGuess } from "@/lib/auto-stitch";
import { t } from "@/lib/i18n";
import { showPageMenu } from "./actions";
import { computeConnectedPathGroups } from "./path-connectivity";
import { createPageGrid } from "@/components/page-grid";


describe("Import Wizard Steps & Path Deletion", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });
  describe("getImportTabs", () => {
    it("should return Layout, optional Layers, Styles, and Paths", () => {
      expect(getImportTabs(false)).toEqual(["Layout", "Styles", "Paths"]);
      expect(getImportTabs(true)).toEqual(["Layout", "Layers", "Styles", "Paths"]);
    });
  });

  describe("computeConnectedPathGroups", () => {
    it("should connect paths that meet across stitched page boundaries or overlap margins", () => {
      const pageGrid = document.createElement("div");
      pageGrid.innerHTML = `
        <div class="page-item">
          <svg viewBox="0 0 612 792">
            <path data-style-group-id="size_s" data-element-id="p0_e0" d="M 100 300 L 600 300" />
            <path data-style-group-id="size_m" data-element-id="p0_e1" d="M 100 500 L 400 500" />
          </svg>
        </div>
        <div class="page-item">
          <svg viewBox="0 0 612 792">
            <path data-style-group-id="size_s" data-element-id="p1_e0" d="M 12 300 L 450 300" />
            <path data-style-group-id="size_l" data-element-id="p1_e1" d="M 12 300 L 450 300" />
          </svg>
        </div>
      `;

      // With 36pt horizontal overlap: page 1 is at xOffset = 612 - 36 = 576pt.
      // p0_e0 goes from (100, 300) to (600, 300); p1_e0 goes from (576+12=588, 300) to (576+450=1026, 300).
      const groups = computeConnectedPathGroups(pageGrid, {
        pageWidth: 816, // 612pt
        pageHeight: 1056, // 792pt
        currentHorizontalMargin: 36,
        currentVerticalMargin: 0,
        currentLineDirection: "column",
        currentLineCount: 2,
        currentVerticalAlignment: "top",
      });

      expect(groups.get("p0_e0")?.sort()).toEqual(["p0_e0", "p1_e0"]);
      expect(groups.get("p1_e0")?.sort()).toEqual(["p0_e0", "p1_e0"]);
      // Different style or non-connecting paths stay separate
      expect(groups.get("p0_e1")).toEqual(["p0_e1"]);
      expect(groups.get("p1_e1")).toEqual(["p1_e1"]);
    });
  });

  describe("createPageGrid zoom stroke scaling", () => {
    it("should set --svg-scale, --base-stroke-width, and --el-scale on SVG shapes while excluding hit targets", () => {
      const grid = createPageGrid({
        onShowPageMenu: vi.fn(),
        onHighlightStyle: vi.fn(),
        onReapplyHighlight: vi.fn(),
        onUpdateTransform: vi.fn(),
      });

      grid.update({
        settings: {
          pageWidth: 480,
          pageHeight: 480,
          currentHorizontalMargin: 0,
          currentVerticalMargin: 0,
          currentLineDirection: "column",
          currentLineCount: 1,
          currentVerticalAlignment: "top",
          lineOffsets: {},
        },
        activePrepTab: "stitch",
        svgs: [
          `<svg viewBox="0 0 5 5">
            <g stroke="#b4b4b4" stroke-width="0.01">
              <line id="grid-line" data-style-group-id="g1" x1="0" y1="0" x2="5" y2="5" />
            </g>
            <path id="scaled-path" data-style-group-id="g2" transform="matrix(0.5, 0, 0, -0.5, 0, 5)" stroke="#000" stroke-width="2" d="M 0 0 L 4 4" />
          </svg>`,
        ],
      });

      const svgEl = grid.element.querySelector("svg")!;
      expect(svgEl.style.getPropertyValue("--svg-scale")).toBe("96");

      const gridLine = svgEl.querySelector("#grid-line") as SVGElement;
      expect(gridLine.dataset.origStrokeWidth).toBe("0.01");
      expect(gridLine.style.getPropertyValue("--base-stroke-width")).toBe("0.01px");

      const scaledPath = svgEl.querySelector("#scaled-path") as SVGElement;
      expect(scaledPath.dataset.origStrokeWidth).toBe("2");
      expect(scaledPath.style.getPropertyValue("--base-stroke-width")).toBe("2px");
      expect(scaledPath.style.getPropertyValue("--el-scale")).toBe("0.5");

      const hitTargetClone = svgEl.querySelector(".hit-targets-group path") as SVGElement;
      expect(hitTargetClone.style.strokeWidth).toBe("24px");
      expect(hitTargetClone.style.getPropertyValue("--base-stroke-width")).toBe("");

      const moreBtn = grid.element.querySelector(".page-more-btn") as HTMLButtonElement;
      expect(moreBtn.textContent).toBe("1");
    });
  });

  describe("page-more-btn interaction", () => {
    it("should toggle active class on page-more-btn when opening and closing context menu", () => {
      vi.useFakeTimers();
      const pageItem = document.createElement("div");
      pageItem.className = "page-item";
      const moreBtn = document.createElement("button");
      moreBtn.className = "page-more-btn";
      pageItem.appendChild(moreBtn);
      const pageGrid = document.createElement("div");
      pageGrid.appendChild(pageItem);
      document.body.appendChild(pageGrid);

      const deps: any = { pageGrid, actions: { updateGridLayout: vi.fn() } };
      const event = new MouseEvent("click", { clientX: 100, clientY: 100 });
      Object.defineProperty(event, "currentTarget", { value: moreBtn });

      showPageMenu(deps, 0, event);
      expect(moreBtn.classList.contains("active")).toBe(true);

      const menu = document.querySelector(".page-context-menu");
      expect(menu).toBeTruthy();

      vi.advanceTimersByTime(20);

      // Trigger document click to close menu
      document.dispatchEvent(new MouseEvent("click"));
      expect(moreBtn.classList.contains("active")).toBe(false);
      expect(document.querySelector(".page-context-menu")).toBeNull();
      vi.useRealTimers();
    });

    it("should display simplified page context menu with Move right in column order", async () => {
      const Engine = await import("./engine");
      Engine.settings.currentPageRange = "1-10";
      Engine.settings.pageCount = 10;
      Engine.settings.currentLineCount = 3;
      Engine.settings.currentLineDirection = "column";
      Engine.settings.currentVerticalAlignment = "top";

      const pageItem = document.createElement("div");
      pageItem.className = "page-item";
      const moreBtn = document.createElement("button");
      moreBtn.className = "page-more-btn";
      pageItem.appendChild(moreBtn);
      const pageGrid = document.createElement("div");
      pageGrid.appendChild(pageItem);
      document.body.appendChild(pageGrid);

      const deps: any = { pageGrid, actions: { updateGridLayout: vi.fn(), triggerRender: vi.fn() } };
      const event = new MouseEvent("click", { clientX: 100, clientY: 100 });
      Object.defineProperty(event, "currentTarget", { value: moreBtn });

      showPageMenu(deps, 0, event);

      const menu = document.querySelector(".page-context-menu")!;
      expect(menu).toBeTruthy();

      const itemTexts = Array.from(menu.querySelectorAll(".menu-item")).map(b => (b.querySelector(".icon")?.getAttribute("data-icon") ?? "") + b.textContent?.trim());
      expect(itemTexts).toContain("deleteDelete page");
      expect(itemTexts).toContain("first_pageStart pattern here");
      expect(itemTexts).toContain("last_pageStart new row here");
      expect(itemTexts).toContain("arrow_forwardMove right");
      expect(itemTexts.some(t => t?.includes("Insert Blank"))).toBe(false);

      menu.remove();
      pageGrid.remove();
    });

    it("should display Move down in row order with top alignment and Move up with bottom alignment", async () => {
      const Engine = await import("./engine");
      Engine.settings.currentPageRange = "1-10";
      Engine.settings.pageCount = 10;
      Engine.settings.currentLineCount = 3;
      Engine.settings.currentLineDirection = "row";
      Engine.settings.currentVerticalAlignment = "top";

      const pageItem = document.createElement("div");
      pageItem.className = "page-item";
      const moreBtn = document.createElement("button");
      moreBtn.className = "page-more-btn";
      pageItem.appendChild(moreBtn);
      const pageGrid = document.createElement("div");
      pageGrid.appendChild(pageItem);
      document.body.appendChild(pageGrid);

      const deps: any = { pageGrid, actions: { updateGridLayout: vi.fn(), triggerRender: vi.fn() } };
      const event = new MouseEvent("click", { clientX: 100, clientY: 100 });
      Object.defineProperty(event, "currentTarget", { value: moreBtn });

      // Top alignment -> Move down, Start new column here
      showPageMenu(deps, 0, event);
      let menu = document.querySelector(".page-context-menu")!;
      let itemTexts = Array.from(menu.querySelectorAll(".menu-item")).map(b => (b.querySelector(".icon")?.getAttribute("data-icon") ?? "") + b.textContent?.trim());
      expect(itemTexts).toContain("last_pageStart new column here");
      expect(itemTexts).toContain("arrow_downwardMove down");
      menu.remove();

      // Bottom alignment -> Move up, Start new column here
      Engine.settings.currentVerticalAlignment = "bottom";
      showPageMenu(deps, 0, event);
      menu = document.querySelector(".page-context-menu")!;
      itemTexts = Array.from(menu.querySelectorAll(".menu-item")).map(b => (b.querySelector(".icon")?.getAttribute("data-icon") ?? "") + b.textContent?.trim());
      expect(itemTexts).toContain("last_pageStart new column here");
      expect(itemTexts).toContain("arrow_upwardMove up");
      menu.remove();
      pageGrid.remove();
    });

    it("should shift only the target column in row order via page menu stepper", async () => {
      const Engine = await import("./engine");
      Engine.settings.currentPageRange = "1-6";
      Engine.settings.pageCount = 6;
      Engine.settings.currentLineCount = 3; // 3 rows per col: col 0 has pages 0, 1, 2; col 1 has pages 3, 4, 5
      Engine.settings.currentLineDirection = "row";
      Engine.settings.currentVerticalAlignment = "top";
      Engine.settings.lineOffsets = {};

      const pageGrid = document.createElement("div");
      for (let i = 0; i < 6; i++) {
        const item = document.createElement("div");
        item.className = "page-item";
        const btn = document.createElement("button");
        btn.className = "page-more-btn";
        item.appendChild(btn);
        pageGrid.appendChild(item);
      }
      document.body.appendChild(pageGrid);

      const deps: any = { pageGrid, actions: { updateGridLayout: vi.fn(), triggerRender: vi.fn() } };
      
      // Open menu for page 4 (which is in column 1)
      const page4Btn = pageGrid.querySelectorAll(".page-more-btn")[4] as HTMLElement;
      const event = new MouseEvent("click", { clientX: 100, clientY: 100 });
      Object.defineProperty(event, "currentTarget", { value: page4Btn });

      showPageMenu(deps, 4, event);

      const menu = document.querySelector(".page-context-menu")!;
      expect(menu).toBeTruthy();

      const staticItem = menu.querySelector(".menu-item-static");
      expect(staticItem?.textContent).toContain("Shift column");

      // Click the + button in the stepper to increase offset for column 1
      const plusBtn = staticItem?.querySelectorAll("button")[1];
      expect(plusBtn).toBeTruthy();
      plusBtn?.dispatchEvent(new PointerEvent("pointerdown", { button: 0, pointerId: 1, bubbles: true }));

      // Column 1 (index 1) should be offset by 1
      expect(Engine.settings.lineOffsets[1]).toBe(1);
      // Column 0 should not have an offset set
      expect(Engine.settings.lineOffsets[0]).toBeUndefined();

      menu.remove();
      pageGrid.remove();
    });

    it("sets one row's own overlap in the page menu, until it's the usual one again", async () => {
      const { showPageMenu } = await import("./actions");
      const Engine = await import("./engine");
      Object.assign(Engine.settings, {
        currentPageRange: "1-6", pageCount: 6, currentLineCount: 2, currentLineDirection: "column", currentVerticalAlignment: "top",
        currentVerticalMargin: 20, overlapUnit: "pt", pageWidth: 600, pageHeight: 800, pageRotation: 0, lineOffsets: {}, lineOverlaps: {},
      });
      const deps: any = { pageGrid: document.createElement("div"), actions: { updateGridLayout: vi.fn(), triggerRender: vi.fn() } };
      const open = (page: number) => {
        showPageMenu(deps, page, new MouseEvent("click", { clientX: 10, clientY: 10 }));
        return [...document.querySelectorAll(".page-context-menu .menu-item-static")].find((item) => item.textContent!.includes(t("StitchMenu.overlapAbove")));
      };
      const press = (item: Element, which: number) => ["pointerdown", "pointerup"].forEach((type) =>
        item.querySelectorAll("button")[which].dispatchEvent(new PointerEvent(type, { button: 0, pointerId: 1, bubbles: true })));

      // The first row has none above it.
      expect(open(1)).toBeUndefined();
      const row = open(2)!;
      expect(row.querySelector("input")!.value).toBe("20");
      // A menu item is covered while the mouse is over it, so − and + couldn't be pressed.
      expect(row.closest(".menu-item")).toBeNull();
      press(row, 1);
      expect(Engine.settings.lineOverlaps).toEqual({ 1: 21 });
      expect(Engine.settings.currentVerticalMargin).toBe(20);
      press(row, 0);
      expect(Engine.settings.lineOverlaps).toEqual({});

      // The fraction bar can come up under a tap on the number, and its buttons are for typing: the menu stays.
      await new Promise((done) => setTimeout(done, 20));
      const menus = () => document.querySelectorAll(".page-context-menu").length;
      const bar = document.body.appendChild(document.createElement("div"));
      bar.className = "fraction-accessory-bar";
      row.querySelector("input")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      document.body.click();
      bar.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      bar.click();
      expect(menus()).toBe(1);
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      document.body.click();
      expect(menus()).toBe(0);
      bar.remove();
    });

    it("keeps each row's own overlap with it when the rows before it are taken off", async () => {
      const { handlePageAction } = await import("./actions");
      const Engine = await import("./engine");
      Object.assign(Engine.settings, { currentPageRange: "1-8", pageCount: 8, currentLineCount: 2, currentLineDirection: "column", lineOffsets: { 2: 5 }, lineOverlaps: { 1: 90, 3: 70 } });
      const deps: any = { pageGrid: document.createElement("div"), actions: { updateGridLayout: vi.fn(), triggerRender: vi.fn() } };
      handlePageAction(deps, 4, "setFirstPage");
      expect(Engine.settings).toMatchObject({ lineOffsets: { 0: 5 }, lineOverlaps: { 1: 70 } });
      Object.assign(Engine.settings, { lineOffsets: {}, lineOverlaps: {} });
    });

    it("should remove pages before the selected one and shift pan coordinates when setFirstPage is triggered", async () => {
      const { handlePageAction } = await import("./actions");
      const Engine = await import("./engine");
      Engine.settings.currentPageRange = "1-10";
      Engine.settings.pageCount = 10;
      Engine.settings.currentLineCount = 3;
      Engine.settings.pageWidth = 400;
      Engine.settings.pageHeight = 500;
      Engine.settings.currentHorizontalMargin = 0;
      Engine.settings.currentVerticalMargin = 0;
      Engine.settings.currentLineDirection = "column";

      const deps: any = {
        vs: { panX: 50, panY: 60, zoomScale: 1 },
        actions: { triggerRender: vi.fn(), updateGridLayout: vi.fn() },
        updateTransform: vi.fn(),
      };

      // Set page at index 3 (4th page) as first page
      handlePageAction(deps, 3, "setFirstPage");
      expect(Engine.settings.currentPageRange).toBe("4-10");
      expect(deps.actions.triggerRender).toHaveBeenCalled();
      expect(deps.updateTransform).toHaveBeenCalled();
      // index 3 in 3-col column layout: col = 3 % 3 = 0, row = Math.floor(3/3) = 1
      // row * pageHeight = 1 * (500 * 72/96) = 375pt
      expect(deps.vs.panY).toBe(60 + 375);
      expect(deps.vs.panX).toBe(50);

      // Subsequent setFirstPage on remaining pages
      handlePageAction(deps, 1, "setFirstPage");
      expect(Engine.settings.currentPageRange).toBe("5-10");
    });

    it("moves the selected page and subsequent pages to the next row when fillLine is triggered", async () => {
      const Engine = await import("./engine");
      const { handlePageAction } = await import("./actions");
      const { getFlatRangeArray } = await import("@/lib/pagination");

      Engine.settings.pageCount = 6;
      Engine.settings.currentPageRange = "1-6";
      Engine.settings.currentLineCount = 3;
      Engine.settings.currentLineDirection = "column";

      const deps: any = {
        vs: { panX: 0, panY: 0, zoomScale: 1 },
        actions: { triggerRender: vi.fn(), updateGridLayout: vi.fn() },
        updateTransform: vi.fn(),
      };

      // Trigger "Start new row here" on page 2 (index 1)
      handlePageAction(deps, 1, "fillLine");
      expect(Engine.settings.currentPageRange).toBe("1,>,2-6");
      expect(getFlatRangeArray(Engine.settings.currentPageRange, 6, 3)).toEqual([
        "1", "0", "0",
        "2", "3", "4",
        "5", "6",
      ]);
      expect(deps.actions.triggerRender).toHaveBeenCalled();
    });
  });

  describe("renderImportView wizard flow", () => {
    it("should go straight into stitching for multi-page patterns and show print toggle button", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "import";
      state.currentFileName = "test-pattern.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-pattern.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [{ id: "l1", name: "Layer 1", visible: true }],
        pageCount: 2,
        lineStyles: [],
        dimensions: { width: 500, height: 500 },
        svgs: [],
        viewTransform: null
      });

      const view = renderImportView();
      expect(view.element.querySelector(".import-choose-container")).toBeNull();
      const rail = () => state.headerToolbar!;
      // Stitch + one Show/Hide button for Layers, Styles and Paths.
      expect(rail().querySelectorAll(".import-rail-tab").length).toBe(2);
      expect(rail().querySelector(".import-rail-visibility")).toBeTruthy();
      expect(rail().querySelector(".import-rail-visibility")?.getAttribute("data-label")).toBe("Sizes & Layers");
      expect(rail().querySelector(".import-rail-print")).toBeTruthy();
      expect(rail().querySelector(".import-rail-print")?.getAttribute("data-label")).toBe("Print");
      expect(view.element.querySelector(".import-next-btn")).toBeNull();
      expect(rail().querySelector(".import-rail-edit")).toBeNull();
      expect(rail().querySelector(".import-rail-project")).toBeNull();
      expect(rail().querySelector(".import-rail-done")?.getAttribute("title")).toBe("Save and open in Project");
      expect(rail().querySelector(".import-rail-done")?.getAttribute("data-label")).toBe("Save SVG & Import");
      expect(rail().querySelector(".import-rail-done")?.classList.contains("ui-btn--done")).toBe(true);
      expect(rail().querySelector(".import-rail-done [data-icon]")?.getAttribute("data-icon")).toBe("check");

      // Print downloads a PDF straight away: there's no print mode, so the rail doesn't change.
      const printBtn = rail().querySelector(".import-rail-print") as HTMLButtonElement;
      printBtn.click();
      const updatedView = renderImportView();
      expect(rail().querySelectorAll(".import-rail-tab").length).toBe(2);
      expect(rail().querySelector(".import-rail-done")?.getAttribute("title")).toBe("Save and open in Project");
      expect(rail().querySelector(".import-rail-print")?.classList.contains("active")).toBe(false);
      view.destroy();
      updatedView.destroy();
    });

    it("should go straight to layers/styles for single-page patterns", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "single-page.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "single-page.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [{ id: "l1", name: "Layer 1", visible: true }],
        pageCount: 1,
        lineStyles: [],
        dimensions: { width: 500, height: 500 },
        svgs: [],
        viewTransform: null
      });

      const view = renderImportView();
      expect(view.element.querySelector(".import-choose-container")).toBeNull();
      // Single-page PDFs skip the rail's Stitch & Show buttons and show the toolbar directly.
      expect(state.headerToolbar?.querySelector(".import-rail-tab")).toBeNull();
      expect(state.headerToolbar?.querySelector(".import-rail-visibility")).toBeNull();
      expect(state.headerToolbar?.querySelector(".btn-appearance")).toBeNull();
      expect(view.element.querySelector(".appearance-tabs .segmented-option.active")?.getAttribute("aria-label")).toBe("Layers");
      view.destroy();
    });
  });

  describe("ElementsHistory", () => {
    it("should handle push, undo, redo, and equal snapshots", () => {
      const history = new ElementsHistory();
      expect(history.canUndo).toBe(false);
      expect(history.canRedo).toBe(false);

      const s0 = {
        deletedElementIds: [],
        lineStyles: [{ id: "s1", visible: true, width: 2 }],
      };
      history.reset(s0);
      expect(history.canUndo).toBe(false);
      expect(history.canRedo).toBe(false);

      const s1 = {
        deletedElementIds: ["el-1"],
        lineStyles: [{ id: "s1", visible: false }],
      };
      history.push(s1);
      expect(history.canUndo).toBe(true);
      expect(history.canRedo).toBe(false);

      // Undo to s0
      const undone = history.undo();
      expect(undone?.deletedElementIds).toEqual([]);
      expect(history.canUndo).toBe(false);
      expect(history.canRedo).toBe(true);

      // Redo to s1
      const redone = history.redo();
      expect(redone?.deletedElementIds).toEqual(["el-1"]);
      expect(history.canUndo).toBe(true);
      expect(history.canRedo).toBe(false);
    });
  });

  describe("renderImportToolbar rail", () => {
    const rail = (singlePage: boolean) => {
      const settings = { currentPageRange: "1-", pageCount: 1, currentLineCount: 1 } as any;
      const actions = { triggerRender: vi.fn(), updateGridLayout: vi.fn(), fitToScreen: vi.fn(), refreshView: vi.fn(), autoStitch: vi.fn(), resetStitch: vi.fn() };
      renderImportToolbar(
        settings, actions, 1, document.createElement("div"), document.createElement("div"),
        false, vi.fn(), vi.fn(), undefined, singlePage,
      );
      return state.headerToolbar!.querySelector('[data-icon="grid_view"]');
    };

    it("shows the Stitch button for several pages and hides it for one", () => {
      expect(rail(false)).toBeTruthy();
      expect(rail(true)).toBeNull();
    });
  });

  describe("Auto", () => {
    const sure = {
      pageRange: "2-7", lineCount: 3, lineDirection: "column", verticalAlignment: "top",
      horizontalMargin: 36, verticalMargin: 36, confidence: 0.9,
    } as const;

    /** Presses Auto on a 7-page PDF with this guess, and gives what's said and the settings, and Reset. */
    async function pressAuto(guess: StitchGuess | null) {
      const { renderImportView } = await import("./index");
      const Engine = await import("./engine");
      Engine.resetSession("auto.pdf");
      // Leaving Import goes back to its first tab, Stitch.
      state.view = "load";
      state.view = "import";
      state.currentFileName = "auto.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      const page = `<svg viewBox="0 0 500 500"><rect width="500" height="500"/></svg>`;
      Engine.setCachedPrepData({
        fileName: "auto.pdf", pdfBuffer: new ArrayBuffer(8), layers: null, pageCount: 7, lineStyles: null,
        dimensions: { width: 500, height: 500 }, svgs: Array(7).fill(page), viewTransform: null,
      });
      Engine.updateCurrentSVGs(Array(7).fill(page));
      Engine.setPdfBuffer(new ArrayBuffer(8));
      Engine.settings.pageCount = 7;
      const detect = vi.spyOn(Engine, "detectStitch").mockResolvedValue(guess);
      const drawing = [
        vi.spyOn(Engine, "requestRender").mockImplementation(() => {}),
        vi.spyOn(Engine, "renderHiddenPages").mockResolvedValue(),
      ];
      const view = renderImportView();
      const button = (name: string) => view.element.querySelector<HTMLButtonElement>(name)!;
      const pages = Engine.settings.currentPageRange;
      button(".auto-stitch-btn").click();
      await vi.waitFor(() => expect(detect).toHaveBeenCalled());
      await new Promise((done) => setTimeout(done, 20));
      return {
        settings: Engine.settings, pages, reset: () => button(".stitch-reset-btn").click(),
        said: Array.from(document.querySelectorAll(".toast"), (toast) => toast.textContent),
        done: () => { view.destroy(); detect.mockRestore(); drawing.forEach((spy) => spy.mockRestore()); },
      };
    }

    it("sets a doubtful layout, asks for it to be checked, and Reset takes it back", async () => {
      const { settings, reset, said, done } = await pressAuto({ ...sure, confidence: 0.3, doubtful: true });
      expect(settings).toMatchObject({ currentPageRange: "2-7", currentLineCount: 3, currentHorizontalMargin: 36 });
      expect(said).toEqual([t("StitchMenu.autoDoubtful")]);
      reset();
      expect(settings).toMatchObject({ currentPageRange: "1-7", currentLineCount: 1, currentHorizontalMargin: 0 });
      done();
    });

    it("sets a sure layout and says nothing", async () => {
      const { settings, said, done } = await pressAuto(sure);
      expect(settings).toMatchObject({ currentPageRange: "2-7", currentLineCount: 3 });
      expect(said).toEqual([]);
      done();
    });

    it("leaves the layout alone when there's no telling, and says so", async () => {
      const { settings, pages, said, done } = await pressAuto(null);
      expect(settings).toMatchObject({ currentPageRange: pages, currentLineCount: 1 });
      expect(said).toEqual([t("StitchMenu.autoFailed")]);
      done();
    });
  });

  describe("show/hide tabs", () => {
    it("keeps Layers in the segmented control on Layers, Styles and Paths", () => {
      const settings = { currentPageRange: "1-", pageCount: 1, currentLineCount: 1 } as any;
      const actions = { triggerRender: vi.fn(), updateGridLayout: vi.fn(), fitToScreen: vi.fn(), refreshView: vi.fn(), autoStitch: vi.fn(), resetStitch: vi.fn() };
      for (const [index, active] of [[1, "layers"], [2, "styles"], [3, "paths"]] as const) {
        const toolbar = renderImportToolbar(settings, actions, index, document.createElement("div"), document.createElement("div"), true, vi.fn(), vi.fn());
        const options = Array.from(toolbar.querySelectorAll(".appearance-tabs .segmented-option"));
        expect(options.map((o) => o.getAttribute("data-value"))).toEqual(["layers", "styles", "paths"]);
        expect(toolbar.querySelector(".appearance-tabs .segmented-option.active")?.getAttribute("data-value")).toBe(active);
      }
    });
  });

  describe("Elements highlight and selection styling", () => {
    it("should apply bookmarked-line to all selected elements and currently-selected-line to the active one", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-pattern.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-pattern.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 1,
        lineStyles: [
          { id: "s1", type: "path", visible: true, bookmarked: true },
          { id: "s2", type: "path", visible: true, bookmarked: true },
        ],
        dimensions: { width: 500, height: 500 },
        svgs: [`<svg viewBox="0 0 500 500"><path data-style-group-id="s1" data-element-id="e1" d="M0 0 L10 10"/><path data-style-group-id="s2" data-element-id="e2" d="M0 10 L10 20"/></svg>`],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([`<svg viewBox="0 0 500 500"><path data-style-group-id="s1" data-element-id="e1" d="M0 0 L10 10"/><path data-style-group-id="s2" data-element-id="e2" d="M0 10 L10 20"/></svg>`]);

      const view = renderImportView();
      const paths = view.element.querySelectorAll("path[data-element-id]:not(.hit-targets-group *)");
      expect(paths.length).toBe(2);
      expect(paths[0].classList.contains("bookmarked-line")).toBe(true);
      expect(paths[1].classList.contains("bookmarked-line")).toBe(true);
      expect(paths[0].classList.contains("currently-selected-line")).toBe(true);
      expect(paths[1].classList.contains("currently-selected-line")).toBe(false);

      view.destroy();
    });

    it("should reliably hide selected style group when clicking Hide even with # in group IDs", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-pattern.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-pattern.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 1,
        lineStyles: [
          { id: "#stroke_000000", type: "path", visible: true, bookmarked: true },
          { id: "#stroke_ff0000", type: "path", visible: true, bookmarked: false },
        ],
        dimensions: { width: 500, height: 500 },
        svgs: [`<svg viewBox="0 0 500 500"><path data-style-group-id="#stroke_000000" data-element-id="e1" d="M0 0 L10 10"/><path data-style-group-id="#stroke_ff0000" data-element-id="e2" d="M0 10 L10 20"/></svg>`],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([`<svg viewBox="0 0 500 500"><path data-style-group-id="#stroke_000000" data-element-id="e1" d="M0 0 L10 10"/><path data-style-group-id="#stroke_ff0000" data-element-id="e2" d="M0 10 L10 20"/></svg>`]);

      const view = renderImportView();
      const hideBtn = view.element.querySelector(".show-hide-bar .btn-hide") as HTMLButtonElement | null;
      expect(hideBtn).toBeTruthy();
      expect(hideBtn?.hasAttribute("disabled")).toBe(false);

      hideBtn?.click();

      const paths = view.element.querySelectorAll("path[data-element-id]:not(.hit-targets-group *)");
      expect((paths[0] as SVGElement).style.display).toBe("none");
      expect((paths[1] as SVGElement).style.display).toBe("");

      const undoBtn = () => (state.headerToolbar?.querySelector('button[title^="Undo"]') || view.element.querySelector('button[title^="Undo"]')) as HTMLButtonElement;
      const redoBtn = () => (state.headerToolbar?.querySelector('button[title^="Redo"]') || view.element.querySelector('button[title^="Redo"]')) as HTMLButtonElement;
      expect(undoBtn().disabled).toBe(false);

      undoBtn().click();
      expect((paths[0] as SVGElement).style.display).toBe("");

      expect(redoBtn().disabled).toBe(false);
      redoBtn().click();
      expect((paths[0] as SVGElement).style.display).toBe("none");

      view.destroy();
    });

    it("should not show thickness stepper for path selection and should prevent clear-background paths from blocking clicks inside", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-pattern-2.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-pattern-2.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 1,
        lineStyles: [
          { id: "#stroke_000000", type: "path", width: 1.5, visible: true, bookmarked: false },
          { id: "#stroke_ff0000", type: "path", width: 4.5, visible: true, bookmarked: false },
        ],
        dimensions: { width: 500, height: 500 },
        svgs: [`<svg viewBox="0 0 500 500"><path data-style-group-id="#stroke_000000" data-element-id="e1" fill="none" stroke="none" d="M0 0 H500 V500 H0 Z"/><path data-style-group-id="#stroke_ff0000" data-element-id="e2" fill="none" stroke="#ff0000" stroke-width="4.5" d="M0 10 L10 20"/></svg>`],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([`<svg viewBox="0 0 500 500"><path data-style-group-id="#stroke_000000" data-element-id="e1" fill="none" stroke="none" d="M0 0 H500 V500 H0 Z"/><path data-style-group-id="#stroke_ff0000" data-element-id="e2" fill="none" stroke="#ff0000" stroke-width="4.5" d="M0 10 L10 20"/></svg>`]);

      const view = renderImportView();
      const clearBgPath = view.element.querySelector('path[data-element-id="e1"]') as SVGElement;
      expect(clearBgPath.style.pointerEvents).toBe("none");

      const strokedClone = view.element.querySelector('.hit-targets-group path[data-element-id="e2"]') as SVGElement;
      expect(strokedClone.style.pointerEvents).toBe("stroke");
      expect(strokedClone.style.fill).toBe("none");

      if (!Element.prototype.setPointerCapture) {
        Element.prototype.setPointerCapture = () => {};
      }
      if (!Element.prototype.releasePointerCapture) {
        Element.prototype.releasePointerCapture = () => {};
      }

      const p2 = view.element.querySelector('path[data-element-id="e2"]') as SVGElement;
      p2.dispatchEvent(new PointerEvent("pointerdown", { clientX: 10, clientY: 10, bubbles: true }));
      p2.dispatchEvent(new PointerEvent("pointerup", { clientX: 10, clientY: 10, bubbles: true }));

      expect(view.element.querySelector(".styles-inspector .stepper-input")).toBeNull();

      view.destroy();
    });

    it("should allow selecting text as styles in styles mode", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-text-style.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      const styleId = "text__currentcolor__sans-serif__12__1";
      Engine.setCachedPrepData({
        fileName: "test-text-style.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 1,
        lineStyles: [
          { id: `${styleId}:::text:not([fill])[font-family="sans-serif"][font-size="12"]`, type: "text", fontSize: 12, visible: true, bookmarked: false },
        ],
        dimensions: { width: 500, height: 500 },
        svgs: [`<svg viewBox="0 0 500 500"><text data-style-group-id="${styleId}" data-element-id="e1" font-family="sans-serif" font-size="12"><tspan>Pattern Size</tspan></text></svg>`],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([`<svg viewBox="0 0 500 500"><text data-style-group-id="${styleId}" data-element-id="e1" font-family="sans-serif" font-size="12"><tspan>Pattern Size</tspan></text></svg>`]);

      let view = renderImportView();
      if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => {};
      if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => {};

      const tEl = (view.element.querySelector('.hit-targets-group text[data-element-id="e1"] tspan') ||
        view.element.querySelector('.hit-targets-group text[data-element-id="e1"]') ||
        view.element.querySelector('text[data-element-id="e1"] tspan') ||
        view.element.querySelector('text[data-element-id="e1"]')) as SVGElement;
      expect(tEl).toBeTruthy();
      tEl.dispatchEvent(new PointerEvent("pointerdown", { clientX: 10, clientY: 10, bubbles: true }));
      tEl.dispatchEvent(new PointerEvent("pointerup", { clientX: 10, clientY: 10, bubbles: true }));

      expect(Engine.cachedPrepData?.lineStyles?.[0].bookmarked).toBe(true);
      expect(view.element.querySelector(".styles-inspector")).toBeNull();
      expect(view.element.querySelector(".show-hide-bar .stepper-input")).toBeNull();
      view.destroy();
    });

    it("should allow selecting text when lineStyles is initially null", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-null-styles.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      const styleId = "text__currentcolor__sans-serif__12__1";
      Engine.setCachedPrepData({
        fileName: "test-null-styles.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 1,
        lineStyles: null,
        dimensions: { width: 500, height: 500 },
        svgs: [`<svg viewBox="0 0 500 500"><text data-style-group-id="${styleId}" data-element-id="e1" font-family="sans-serif" font-size="12"><tspan>Pattern Size</tspan></text></svg>`],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([`<svg viewBox="0 0 500 500"><text data-style-group-id="${styleId}" data-element-id="e1" font-family="sans-serif" font-size="12"><tspan>Pattern Size</tspan></text></svg>`]);

      let view = renderImportView();
      if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => {};
      if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => {};

      const tEl = (view.element.querySelector('.hit-targets-group text[data-element-id="e1"] tspan') ||
        view.element.querySelector('.hit-targets-group text[data-element-id="e1"]') ||
        view.element.querySelector('text[data-element-id="e1"] tspan') ||
        view.element.querySelector('text[data-element-id="e1"]')) as SVGElement;
      expect(tEl).toBeTruthy();
      tEl.dispatchEvent(new PointerEvent("pointerdown", { clientX: 10, clientY: 10, bubbles: true }));
      tEl.dispatchEvent(new PointerEvent("pointerup", { clientX: 10, clientY: 10, bubbles: true }));

      const textStyle = Engine.cachedPrepData?.lineStyles?.find((s: any) => s.type === "text");
      expect(textStyle).toBeDefined();
      expect(textStyle?.bookmarked).toBe(true);
      expect(view.element.querySelector(".styles-inspector")).toBeNull();
      expect(view.element.querySelector(".show-hide-bar .stepper-input")).toBeNull();
      view.destroy();
    });

    it("does not show link pages button or font size change in import Show bar", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-no-link-or-font.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-no-link-or-font.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 2,
        lineStyles: [
          { id: "text__12", type: "text", fontSize: 12, visible: true, bookmarked: false },
        ],
        dimensions: { width: 500, height: 500 },
        svgs: [
          `<svg viewBox="0 0 500 500"><text data-style-group-id="text__12" data-element-id="e1" font-size="12"><tspan>Size 10</tspan></text></svg>`,
          `<svg viewBox="0 0 500 500"><path data-element-id="e2" d="M0 0 L10 10"/></svg>`,
        ],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([
        `<svg viewBox="0 0 500 500"><text data-style-group-id="text__12" data-element-id="e1" font-size="12"><tspan>Size 10</tspan></text></svg>`,
        `<svg viewBox="0 0 500 500"><path data-element-id="e2" d="M0 0 L10 10"/></svg>`,
      ]);

      let view = renderImportView();
      const visBtn = state.headerToolbar?.querySelector(".import-rail-visibility") as HTMLButtonElement;
      expect(visBtn).toBeTruthy();
      visBtn.click();
      view.destroy();

      view = renderImportView();
      const pathTab = view.element.querySelector('.appearance-tabs .segmented-option[data-value="paths"]') as HTMLButtonElement;
      expect(pathTab).toBeTruthy();
      pathTab.click();
      view.destroy();

      view = renderImportView();
      expect(view.element.querySelector(".show-hide-bar")).toBeTruthy();
      expect(view.element.querySelector(".btn-link-pages")).toBeNull();

      if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => {};
      if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => {};
      const tEl = (view.element.querySelector('text[data-element-id="e1"] tspan') ||
        view.element.querySelector('text[data-element-id="e1"]')) as SVGElement;
      expect(tEl).toBeTruthy();
      tEl.dispatchEvent(new PointerEvent("pointerdown", { clientX: 10, clientY: 10, bubbles: true }));
      tEl.dispatchEvent(new PointerEvent("pointerup", { clientX: 10, clientY: 10, bubbles: true }));

      expect(view.element.querySelector(".styles-inspector")).toBeNull();
      expect(view.element.querySelector(".show-hide-bar .stepper-input")).toBeNull();
      view.destroy();
    });

    it("should allow selecting all images in styles mode and a specific image in paths mode", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-image-selection.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });

      Engine.setCachedPrepData({
        fileName: "test-image-selection.pdf",
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 1,
        lineStyles: [
          { id: "images", type: "image", visible: true, bookmarked: false, variants: ["image", "use"] },
          { id: "stroke_000000", type: "path", visible: true, bookmarked: false, variants: ["path"] },
        ],
        dimensions: { width: 500, height: 500 },
        svgs: [
          `<svg viewBox="0 0 500 500">
            <image data-style-group-id="images" data-element-id="img1" href="data:image/png;base64,123" width="50" height="50"/>
            <image data-style-group-id="images" data-element-id="img2" href="data:image/png;base64,456" width="50" height="50"/>
            <path data-style-group-id="stroke_000000" data-element-id="p1" d="M0 0 L10 10"/>
          </svg>`
        ],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([
        `<svg viewBox="0 0 500 500">
          <image data-style-group-id="images" data-element-id="img1" href="data:image/png;base64,123" width="50" height="50"/>
          <image data-style-group-id="images" data-element-id="img2" href="data:image/png;base64,456" width="50" height="50"/>
          <path data-style-group-id="stroke_000000" data-element-id="p1" d="M0 0 L10 10"/>
        </svg>`
      ]);

      let view = renderImportView();
      if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => {};
      if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => {};

      // 1. In Styles mode, clicking an image should bookmark the entire images style group
      let img1 = view.element.querySelector('image[data-element-id="img1"]') as SVGElement;
      let img2 = view.element.querySelector('image[data-element-id="img2"]') as SVGElement;
      expect(img1).toBeTruthy();
      expect(img2).toBeTruthy();

      img1.dispatchEvent(new PointerEvent("pointerdown", { clientX: 25, clientY: 25, bubbles: true }));
      img1.dispatchEvent(new PointerEvent("pointerup", { clientX: 25, clientY: 25, bubbles: true }));

      const imageStyle = Engine.cachedPrepData?.lineStyles?.find((s: any) => s.id === "images");
      expect(imageStyle?.bookmarked).toBe(true);
      expect(img1.classList.contains("bookmarked-line")).toBe(true);
      expect(img2.classList.contains("bookmarked-line")).toBe(true);
      expect(view.element.querySelectorAll(".image-highlight-rect").length).toBe(2);

      // Hide in styles mode hides all images
      const hideStylesBtn = view.element.querySelector(".show-hide-bar .btn-hide") as HTMLButtonElement | null;
      expect(hideStylesBtn).toBeTruthy();
      hideStylesBtn?.click();
      expect(img1.style.display).toBe("none");
      expect(img2.style.display).toBe("none");

      // Switch to Paths mode
      const pathTab = view.element.querySelector('.appearance-tabs .segmented-option[data-value="paths"]') as HTMLButtonElement;
      expect(pathTab).toBeTruthy();
      pathTab.click();
      view.destroy();
      view = renderImportView();
      img1 = view.element.querySelector('image[data-element-id="img1"]') as SVGElement;
      img2 = view.element.querySelector('image[data-element-id="img2"]') as SVGElement;

      // Restore images first
      const showAllBtn = view.element.querySelector(".show-hide-bar .btn-show-all") as HTMLButtonElement;
      expect(showAllBtn).toBeTruthy();
      showAllBtn.click();
      expect(img1.style.display).toBe("");
      expect(img2.style.display).toBe("");

      // 2. In Paths mode, clicking img1 selects only img1
      img1.dispatchEvent(new PointerEvent("pointerdown", { clientX: 25, clientY: 25, bubbles: true }));
      img1.dispatchEvent(new PointerEvent("pointerup", { clientX: 25, clientY: 25, bubbles: true }));

      expect(img1.classList.contains("bookmarked-line")).toBe(true);
      expect(img2.classList.contains("bookmarked-line")).toBe(false);

      // Hide in paths mode hides only img1
      const hidePathBtn = view.element.querySelector(".show-hide-bar .btn-hide") as HTMLButtonElement | null;
      expect(hidePathBtn).toBeTruthy();
      hidePathBtn?.click();

      expect(img1.style.display).toBe("none");
      expect(img2.style.display).toBe("");

      view.destroy();
    });

    it("should preserve zoom when clicking drag in the stitch toolbar", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-drag-zoom.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-drag-zoom.pdf",
        pdfBuffer: new ArrayBuffer(0),
        layers: null,
        pageCount: 2,
        lineStyles: null,
        dimensions: { width: 500, height: 500 },
        svgs: [
          `<svg viewBox="0 0 500 500"><rect width="500" height="500"/></svg>`,
          `<svg viewBox="0 0 500 500"><rect width="500" height="500"/></svg>`,
        ],
        viewTransform: { zoom: 2.5, x: 100, y: 150 },
      });
      Engine.updateCurrentSVGs([
        `<svg viewBox="0 0 500 500"><rect width="500" height="500"/></svg>`,
        `<svg viewBox="0 0 500 500"><rect width="500" height="500"/></svg>`,
      ]);

      const stitchView = renderImportView();
      const dragBtn = stitchView.element.querySelector(".stitch-drag-btn") as HTMLButtonElement;
      expect(dragBtn).toBeTruthy();

      const zoomWrapper = stitchView.element.querySelector(".zoom-wrapper") as HTMLElement;
      expect(zoomWrapper.style.transform).toContain("scale(2.5)");

      dragBtn.click();

      // Transform should still preserve zoom level 2.5
      expect(zoomWrapper.style.transform).toContain("scale(2.5)");
      expect(Engine.cachedPrepData?.viewTransform?.zoom).toBe(2.5);
      expect(Engine.settings.isDraggingOverlap).toBe(true);
      expect(dragBtn.classList.contains("active")).toBe(true);
      const preview = stitchView.element.querySelector(".output-preview") as HTMLElement;
      expect(preview.classList.contains("is-dragging-overlap")).toBe(true);

      stitchView.destroy();
    });

    it("should never mount canvas tiles in any step, mounting real SVGs across all pages", async () => {
      const { createPageGrid } = await import("@/components/page-grid");
      const grid = createPageGrid({
        onShowPageMenu: vi.fn(),
        onHighlightStyle: vi.fn(),
        onHighlightElement: vi.fn(),
        onReapplyHighlight: vi.fn(),
        onUpdateTransform: vi.fn(),
      });

      // 8 pages in stitch step
      const svgs = Array.from({ length: 8 }, (_, i) =>
        `<svg viewBox="0 0 100 100"><path data-style-group-id="s${i}" d="M0 0 L100 100"/></svg>`
      );

      grid.update({
        settings: {
          pageWidth: 100,
          pageHeight: 100,
          currentHorizontalMargin: 0,
          currentVerticalMargin: 0,
          currentLineDirection: "column",
          currentLineCount: 4,
          currentVerticalAlignment: "top",
          lineOffsets: {},
        },
        activePrepTab: "stitch",
        svgs,
      }, true);

      // Verify no canvas tiles were mounted in stitch step
      expect(grid.element.querySelectorAll(".page-tile-canvas").length).toBe(0);
      expect(grid.element.querySelectorAll("svg").length).toBe(8);
    });

    it("should update --zoom-scale on zoomWrapper when zooming out so lines stay visible", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-zoom-lines.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-zoom-lines.pdf",
        pdfBuffer: new ArrayBuffer(0),
        layers: [],
        pageCount: 1,
        lineStyles: [],
        dimensions: { width: 500, height: 500 },
        svgs: [`<svg viewBox="0 0 500 500"><path d="M0 0 L500 500"/></svg>`],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([`<svg viewBox="0 0 500 500"><path d="M0 0 L500 500"/></svg>`]);

      const view = renderImportView();
      const zoomWrapper = view.element.querySelector(".zoom-wrapper") as HTMLElement;
      expect(zoomWrapper).not.toBeNull();

      // Trigger zoom gesture (pinch / Ctrl+wheel)
      const preview = view.element.querySelector(".output-preview") as HTMLElement;
      preview.dispatchEvent(new WheelEvent("wheel", { deltaY: 200, clientX: 250, clientY: 250, ctrlKey: true, bubbles: true }));

      const zoomScaleStr = zoomWrapper.style.getPropertyValue("--zoom-scale");
      expect(zoomScaleStr).toBeTruthy();
      expect(parseFloat(zoomScaleStr)).toBeLessThan(1.0);

      view.destroy();
    });

    it("pans instead of zooming on two-finger trackpad scroll (wheel without ctrlKey)", async () => {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");
      state.view = "load";
      state.view = "import";
      state.currentFileName = "test-pan-wheel.pdf";
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setCachedPrepData({
        fileName: "test-pan-wheel.pdf",
        pdfBuffer: new ArrayBuffer(0),
        layers: [],
        pageCount: 1,
        lineStyles: [],
        dimensions: { width: 500, height: 500 },
        svgs: [`<svg viewBox="0 0 500 500"><path d="M0 0 L500 500"/></svg>`],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs([`<svg viewBox="0 0 500 500"><path d="M0 0 L500 500"/></svg>`]);

      const view = renderImportView();
      const zoomWrapper = view.element.querySelector(".zoom-wrapper") as HTMLElement;
      expect(zoomWrapper).not.toBeNull();
      const initialZoom = zoomWrapper.style.getPropertyValue("--zoom-scale");
      const initialTransform = zoomWrapper.style.transform;

      const preview = view.element.querySelector(".output-preview") as HTMLElement;
      preview.dispatchEvent(new WheelEvent("wheel", { deltaX: 40, deltaY: 120, clientX: 250, clientY: 250, ctrlKey: false, bubbles: true }));

      expect(zoomWrapper.style.getPropertyValue("--zoom-scale")).toBe(initialZoom);
      expect(zoomWrapper.style.transform).not.toBe(initialTransform);
      expect(Engine.cachedPrepData?.viewTransform?.x).toBe(-40);
      expect(Engine.cachedPrepData?.viewTransform?.y).toBe(-120);

      view.destroy();
    });

    it("should dynamically calculate page dimensions based only on pages in the active page range", async () => {
      const Engine = await import("./engine");
      const { handlePageAction } = await import("./actions");

      Engine.setCachedPrepData({
        fileName: "multi-size.pdf",
        pdfBuffer: new ArrayBuffer(0),
        layers: [],
        pageCount: 4,
        lineStyles: [],
        dimensions: { width: 1200, height: 1800 },
        pageSizes: [
          { width: 1200, height: 1800 }, // Page 1: oversized sheet
          { width: 600, height: 800 },   // Page 2: standard page
          { width: 600, height: 800 },   // Page 3: standard page
          { width: 600, height: 800 },   // Page 4: standard page
        ],
        svgs: [],
        viewTransform: null,
      });

      // Range includes all 4 pages
      Engine.settings.currentPageRange = "1-4";
      Engine.settings.pageCount = 4;
      Engine.settings.currentLineCount = 2;
      Engine.updateRangeDimensions();

      expect(Engine.settings.pageWidth).toBe(1200);
      expect(Engine.settings.pageHeight).toBe(1800);
      expect(Engine.cachedPrepData?.dimensions).toEqual({ width: 1200, height: 1800 });

      // Removing page 1: range becomes "2-4"
      Engine.settings.currentPageRange = "2-4";
      Engine.updateRangeDimensions();

      expect(Engine.settings.pageWidth).toBe(600);
      expect(Engine.settings.pageHeight).toBe(800);
      expect(Engine.cachedPrepData?.dimensions).toEqual({ width: 600, height: 800 });

      // Adding page 1 back: range expands back to "1-4"
      Engine.settings.currentPageRange = "1-4";
      Engine.updateRangeDimensions();

      expect(Engine.settings.pageWidth).toBe(1200);
      expect(Engine.settings.pageHeight).toBe(1800);

      // Trigger deletion via handlePageAction
      const deps: any = {
        pageGrid: document.createElement("div"),
        actions: { triggerRender: vi.fn(), updateGridLayout: vi.fn() },
      };
      // Delete page index 0 (page 1)
      handlePageAction(deps, 0, "delete");
      expect(Engine.settings.currentPageRange).toBe("2-4");
      expect(Engine.settings.pageWidth).toBe(600);
      expect(Engine.settings.pageHeight).toBe(800);
    });
  });

  describe("Import Save and Exit prompt", () => {
    let activeView: { element: HTMLElement; destroy: () => void } | null = null;
    const spies: Array<{ mockRestore: () => void }> = [];
    const track = <T extends { mockRestore: () => void }>(spy: T): T => {
      spies.push(spy);
      return spy;
    };

    afterEach(() => {
      activeView?.destroy();
      activeView = null;
      while (spies.length) spies.pop()!.mockRestore();
      document.body.innerHTML = "";
    });

    async function mountUnsavedPdfImport(fileName: string) {
      const { renderImportView } = await import("./index");
      const { state } = await import("@/state");
      const Engine = await import("./engine");

      let workerHandler: ((data: any) => void) | undefined;
      track(vi.spyOn(Engine, "initEngine").mockImplementation((onMessage) => {
        if (onMessage) workerHandler = onMessage;
      }));
      const triggerExportSpy = track(vi.spyOn(Engine, "triggerExport").mockImplementation((_layers, _styles, format, _stitch, outName) => {
        workerHandler?.({
          type: "EXPORT_RESULT",
          format: format || "svg",
          fileName: outName || fileName.replace(/\.[^/.]+$/, ""),
          data: new TextEncoder().encode('<svg viewBox="0 0 100 100"><path d="M0 0 L10 10"/></svg>'),
        });
      }));

      state.onNavigateRequest = null;
      state.view = "import";
      state.currentProjectId = null;
      state.currentFileName = fileName;
      state.fileData = new Blob(["%PDF-1.4"], { type: "application/pdf" });
      Engine.setPdfBuffer(new ArrayBuffer(8));
      Engine.setCachedPrepData({
        fileName,
        pdfBuffer: new ArrayBuffer(8),
        layers: [],
        pageCount: 1,
        lineStyles: [],
        dimensions: { width: 500, height: 500 },
        svgs: ['<svg viewBox="0 0 100 100"><path d="M0 0 L10 10"/></svg>'],
        viewTransform: null,
      });
      Engine.updateCurrentSVGs(['<svg viewBox="0 0 100 100"><path d="M0 0 L10 10"/></svg>']);

      activeView = renderImportView();
      document.body.appendChild(activeView.element);
      return { state, triggerExportSpy };
    }

    it("finishes import via Done, saving first and opening the pattern", async () => {
      const saveModule = await import("@/lib/save");
      const fileName = `save-to-file-${Math.random()}.pdf`;
      const svgName = fileName.replace(/\.pdf$/, ".svg");
      const savedRecord = {
        id: "proj-import-saved",
        name: svgName,
        lastOpenedAt: Date.now(),
        revision: 1,
        bytes: 64,
        thumbnail: "",
        home: { fileName: svgName, savedRevision: 1, fileLastModified: 100 },
      };
      const saveSpy = track(vi.spyOn(saveModule, "savePattern").mockResolvedValue({
        projectId: "proj-import-saved",
        record: savedRecord as any,
        workingCopySaved: true,
        fileSaved: true,
      }));
      localStorage.setItem("extend-prompt-off", "true");

      const { state, triggerExportSpy } = await mountUnsavedPdfImport(fileName);

      const doneBtn = state.headerToolbar?.querySelector(".import-rail-done") as HTMLButtonElement;
      expect(doneBtn).toBeTruthy();
      expect(doneBtn.getAttribute("data-label")).toBe("Save SVG & Import");

      doneBtn.click();
      await vi.waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
      expect(triggerExportSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({
        name: svgName,
        silent: false,
      }));
      await vi.waitFor(() => expect(state.view).toBe("project"));
      expect(state.currentProjectId).toBe("proj-import-saved");
      localStorage.removeItem("extend-prompt-off");
    });

    it("prompts Save this pattern? when leaving import unfinished, supporting Cancel, Don't save, and Save", async () => {
      const saveModule = await import("@/lib/save");
      const storageModule = await import("@/lib/storage");
      const getProjSpy = track(vi.spyOn(storageModule, "getProject").mockResolvedValue(undefined));
      const delProjSpy = track(vi.spyOn(storageModule, "deleteProject").mockResolvedValue(undefined));

      const { state } = await mountUnsavedPdfImport(`unsaved-exit-${Math.random()}.pdf`);

      // 1. Cancel closes the modal and keeps the user in import.
      state.view = "load";
      await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
      const modal1 = document.querySelector(".modal-overlay")!;
      expect(modal1.textContent).toContain("Save this pattern?");
      expect(modal1.textContent).toContain("Don't save");
      (modal1.querySelector(".ui-btn--ghost:not(.modal-discard-btn)") as HTMLButtonElement).click();
      expect(document.querySelector(".modal-overlay")).toBeNull();
      expect(state.view).toBe("import");

      // 2. Don't save leaves immediately to load.
      state.view = "load";
      await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
      (document.querySelector(".modal-discard-btn") as HTMLButtonElement).click();
      await vi.waitFor(() => expect(state.view).toBe("load"));

      // 3. Save in modal when picker is cancelled (fileSaved: false) deletes temporary working copy and stays in import;
      //    when fileSaved: true, navigates to load.
      activeView?.destroy();
      const fileName2 = `unsaved-save-modal-${Math.random()}.pdf`;
      const svgName2 = fileName2.replace(/\.pdf$/, ".svg");
      const { state: state2 } = await mountUnsavedPdfImport(fileName2);

      const unsavedRecord = {
        id: "proj-unsaved-modal",
        name: svgName2,
        lastOpenedAt: Date.now(),
        revision: 1,
        bytes: 64,
        thumbnail: "",
      };
      const savedRecord = {
        ...unsavedRecord,
        revision: 2,
        home: { fileName: svgName2, savedRevision: 2, fileLastModified: 100 },
      };

      const saveSpy = track(vi.spyOn(saveModule, "savePattern")
        .mockResolvedValueOnce({
          projectId: "proj-unsaved-modal",
          record: unsavedRecord as any,
          workingCopySaved: true,
          fileSaved: false,
        })
        .mockResolvedValueOnce({
          projectId: "proj-unsaved-modal",
          record: savedRecord as any,
          workingCopySaved: true,
          fileSaved: true,
        }));

      // Cancelled picker: stays in import and cleans up temporary project.
      state2.view = "load";
      await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
      (document.querySelector(".modal-save-btn") as HTMLButtonElement).click();
      await vi.waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(1));
      await vi.waitFor(() => expect(delProjSpy).toHaveBeenCalledWith("proj-unsaved-modal"));
      await new Promise((r) => setTimeout(r, 20));
      expect(state2.view).toBe("import");

      // Second attempt succeeds (fileSaved: true): exits to load.
      getProjSpy.mockResolvedValueOnce(undefined);
      state2.view = "load";
      await vi.waitFor(() => expect(document.querySelector(".modal-overlay")).toBeTruthy());
      (document.querySelector(".modal-save-btn") as HTMLButtonElement).click();
      await vi.waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(state2.view).toBe("load"));
    });
  });
});


