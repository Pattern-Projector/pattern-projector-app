import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import * as Engine from "@/views/import/engine";
import { ToolbarActions } from "@/views/import/toolbar";
import { getFlatRangeArray, compressRangeArray } from "@/lib/pagination";
import type { ImportViewState } from "@/views/import";
import { renderStepper } from "@/components/stepper";

export interface PrepInteractionDeps {
  vs: ImportViewState;
  preview: HTMLElement;
  pageGrid: HTMLElement;
  lineStyleList: HTMLElement;
  actions: ToolbarActions;
  updateTransform: (saveToCache?: boolean) => void;
  updateLineStyleList: () => void;
  updatePathList?: () => void;
  applyHighlight?: () => void;
  onStyleChange?: () => void;
}

export function handlePageAction(deps: PrepInteractionDeps, index: number, action: "delete" | "insert" | "fillLine" | "setFirstPage", offset: number = 0) {
  const { settings } = Engine;
  const flat = getFlatRangeArray(settings.currentPageRange, settings.pageCount, settings.currentLineCount);
  if (action === "delete") {
    flat.splice(index, 1);
  } else if (action === "setFirstPage") {
    if (index <= 0) {
      return;
    }

    let deltaX = 0;
    let deltaY = 0;

    const targetItem = deps.pageGrid?.querySelectorAll?.(".page-item")?.[index] as HTMLElement | undefined;
    const beforeRect = targetItem?.getBoundingClientRect?.();

    flat.splice(0, index);
    if (Engine.currentPageSVGs && Engine.currentPageSVGs.length >= index) {
      Engine.currentPageSVGs.splice(0, index);
    }

    settings.currentPageRange = compressRangeArray(flat);
    const rangeInput = document.querySelector(".technical-input") as HTMLInputElement;
    if (rangeInput) rangeInput.value = settings.currentPageRange;

    Engine.updateRangeDimensions();
    deps.actions.updateGridLayout?.(true);

    if (beforeRect && (beforeRect.width > 0 || beforeRect.height > 0)) {
      const newFirstItem = deps.pageGrid?.querySelectorAll?.(".page-item")?.[0] as HTMLElement | undefined;
      const afterRect = newFirstItem?.getBoundingClientRect?.();
      if (afterRect) {
        deltaX = beforeRect.left - afterRect.left;
        deltaY = beforeRect.top - afterRect.top;
      }
    } else {
      const pageWidthPt = (settings.pageWidth || 612) * (72 / 96);
      const pageHeightPt = (settings.pageHeight || 792) * (72 / 96);
      const trackWidth = pageWidthPt - (settings.currentHorizontalMargin || 0);
      const trackHeight = pageHeightPt - (settings.currentVerticalMargin || 0);
      const isCol = settings.currentLineDirection === "column";
      const col = isCol ? index % settings.currentLineCount : Math.floor(index / settings.currentLineCount);
      const row = isCol ? Math.floor(index / settings.currentLineCount) : index % settings.currentLineCount;
      const zoom = deps.vs?.zoomScale || 1;
      deltaX = col * trackWidth * zoom;
      deltaY = row * trackHeight * zoom;
    }

    if (deps.vs) {
      deps.vs.panX += deltaX;
      deps.vs.panY += deltaY;
    }

    deps.updateTransform?.(true);
    deps.actions.triggerRender();
    return;
  } else {
    if (action === "fillLine") {
      flat.splice(index + 1, 0, ">");
    } else { // "insert" action
      const insertPos = Math.max(0, Math.min(flat.length, index + offset));
      flat.splice(insertPos, 0, "0");
    }
  }
  settings.currentPageRange = compressRangeArray(flat);
  // Manually update the toolbar input to reflect the changes
  const rangeInput = document.querySelector(".technical-input") as HTMLInputElement;
  if (rangeInput) rangeInput.value = settings.currentPageRange;
  Engine.updateRangeDimensions();
  deps.actions.triggerRender();
}

export function showPageMenu(deps: PrepInteractionDeps, index: number, e: MouseEvent) {
  e.preventDefault();
  e.stopPropagation();
  const existing = document.querySelector(".page-context-menu");
  if (existing) existing.remove();
  document.querySelectorAll(".page-more-btn.active").forEach((b) => b.classList.remove("active"));

  const targetBtn = (e.currentTarget as HTMLElement)?.closest(".page-more-btn") ||
    deps.pageGrid.querySelectorAll(".page-item")[index]?.querySelector(".page-more-btn");
  targetBtn?.classList.add("active");

  const { settings } = Engine;
  const isColFlow = settings.currentLineDirection === "column";
  const lineCount = settings.currentLineCount;
  const lineIndex = isColFlow ? Math.floor(index / lineCount) : index % lineCount;
  const currentOffset = settings.lineOffsets?.[lineIndex] || 0;
  const offsetUnit = settings.overlapUnit || "pt";
  const offsetConversion = offsetUnit === "in" ? 72 : offsetUnit === "cm" ? 72 / 2.54 : 1;

  const flat = getFlatRangeArray(settings.currentPageRange, settings.pageCount, settings.currentLineCount);
  let currentFirstIndex = flat.findIndex((val) => val !== "0" && val !== ">");
  if (currentFirstIndex === -1) currentFirstIndex = 0;
  const isCurrentFirst = index === currentFirstIndex;

  const menu = el("div", { 
    class: "page-context-menu",
    style: `left: ${e.clientX}px; top: ${e.clientY}px;`
  }, [
    el("button", { class: "menu-item danger", onclick: () => handlePageAction(deps, index, "delete") }, [
      el("span", { class: "material-symbols-rounded" }, ["delete"]), t("StitchMenu.deletePage")
    ]),
    el("button", {
      class: `menu-item ${isCurrentFirst ? "disabled" : ""}`,
      disabled: isCurrentFirst,
      onclick: () => handlePageAction(deps, index, "setFirstPage"),
    }, [
      el("span", { class: "material-symbols-rounded" }, ["first_page"]), t("StitchMenu.setAsFirstPage") || "Remove Pages Before"
    ]),
    el("button", { class: "menu-item", onclick: () => handlePageAction(deps, index, "fillLine") }, [
      el("span", { class: "material-symbols-rounded" }, ["last_page"]), t(`StitchMenu.fillLine.${settings.currentLineDirection === 'column' ? 'row' : 'column'}`)
    ]),
    el("div", { class: "page-divider" }),
    // Relative to visual grid
    el("button", { class: "menu-item", onclick: () => handlePageAction(deps, index, "insert", 0) }, [
      el("span", { class: "material-symbols-rounded" }, ["keyboard_tab_rtl"]), t("StitchMenu.insertLeft")
    ]),
    el("button", { class: "menu-item", onclick: () => handlePageAction(deps, index, "insert", 1) }, [
      el("span", { class: "material-symbols-rounded" }, ["keyboard_tab"]), t("StitchMenu.insertRight")
    ]),
    el("button", { class: "menu-item", onclick: () => {
      const offset = isColFlow ? -lineCount : -1;
      handlePageAction(deps, index, "insert", offset);
    } }, [
      el("span", { class: "material-symbols-rounded" }, ["arrow_upward"]), t("StitchMenu.insertUp")
    ]),
    el("button", { class: "menu-item", onclick: () => {
      const offset = isColFlow ? lineCount : 1;
      handlePageAction(deps, index, "insert", offset + 1);
    } }, [
      el("span", { class: "material-symbols-rounded" }, ["arrow_downward"]), t("StitchMenu.insertDown")
    ]),
    el("div", { class: "page-divider" }),
    el("div", { 
      class: "menu-item menu-item-static",
      onclick: (e: MouseEvent) => e.stopPropagation()
    }, [
      el("span", { style: "flex-grow: 1;" }, [`${isColFlow ? "Shift Row" : "Shift Col"} (${offsetUnit})`]),
      // Offsets are stored in pt; shown and stepped in the stitch menu's overlap unit.
      renderStepper(Number((currentOffset / offsetConversion).toFixed(2)), -Infinity, Infinity, (val) => {
        settings.lineOffsets = settings.lineOffsets || {};
        settings.lineOffsets[lineIndex] = val * offsetConversion;
        deps.actions.updateGridLayout(false);
      }, 1)
    ]),
  ]);

  document.body.appendChild(menu);

  // Adjust position to keep menu on screen
  const rect = menu.getBoundingClientRect();
  let left = e.clientX;
  let top = e.clientY;
  
  if (left + rect.width > window.innerWidth) {
    left = Math.max(0, left - rect.width);
  }
  if (top + rect.height > window.innerHeight) {
    top = Math.max(0, top - rect.height);
  }
  
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  const close = () => {
    targetBtn?.classList.remove("active");
    menu.remove();
    document.removeEventListener("click", close);
  };
  setTimeout(() => document.addEventListener("click", close), 10);
}

export function fitToScreen(deps: PrepInteractionDeps, saveToCache: boolean = true) {
  const { preview, pageGrid, vs, updateTransform } = deps;
  const rect = preview.getBoundingClientRect();
  
  const targetElement = pageGrid;
  
  const gridW = targetElement.scrollWidth, gridH = targetElement.scrollHeight;
  if (gridW <= 0 || gridH <= 0 || rect.width <= 0 || rect.height <= 0) {
    requestAnimationFrame(() => fitToScreen(deps, saveToCache));
    return;
  }
  // The rail and toolbar float over the preview, so fit the pattern into the space they leave:
  // just below the toolbar and to the right of the rail.
  const { left: insetLeft, top: insetTop } = getFloatingInsets(preview, rect);
  const gap = 16;
  const availW = rect.width - insetLeft - gap * 2;
  const availH = rect.height - insetTop - gap * 2;
  let scale = Math.min(availW / gridW, availH / gridH);

  const minWidthScale = (availW * 0.33) / gridW;
  vs.zoomScale = Math.max(scale, minWidthScale, 0.05);

  vs.panX = insetLeft + gap;
  vs.panY = insetTop + gap;
  updateTransform(saveToCache);
}

/** How far the floating rail (left) and import toolbar (top) cover the preview, in px. */
export function getFloatingInsets(preview: HTMLElement, rect: DOMRect = preview.getBoundingClientRect()) {
  const overlap = (el: Element | null | undefined, edge: "right" | "bottom") => {
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return 0;
    return Math.max(0, edge === "right" ? r.right - rect.left : r.bottom - rect.top);
  };
  return {
    left: overlap(document.querySelector(".app-rail"), "right"),
    top: overlap(preview.closest(".view-import")?.querySelector(".import-panel-strip"), "bottom"),
  };
}

