import { focusPopup, isUsingKeys, popupKeys } from "@/lib/focus";
import { t } from "@/lib/i18n";
import { el } from "@/lib/dom";
import * as Engine from "@/views/import/engine";
import { ToolbarActions } from "@/views/import/toolbar";
import { getFlatRangeArray, compressRangeArray } from "@/lib/pagination";
import { onViewportChange, safeArea } from "@/lib/reach";
import type { ImportViewState } from "./view-state";
import { renderStepper } from "@/components/stepper";
import { icon } from "@/lib/icons";

export interface PrepInteractionDeps {
  vs: ImportViewState;
  preview: HTMLElement;
  pageGrid: HTMLElement;
  actions: ToolbarActions;
  updateTransform: (saveToCache?: boolean) => void;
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
    // Whole rows (or columns) taken off: what's set for each of the others goes with it.
    const linesOff = index / Math.max(1, settings.currentLineCount || 1);
    if (Number.isInteger(linesOff)) {
      for (const key of ["lineOffsets", "lineOverlaps"] as const) {
        settings[key] = Object.fromEntries(Object.entries(settings[key] ?? {}).map(([line, pt]) => [Number(line) - linesOff, pt]).filter(([line]) => line >= 0));
      }
    }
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
      flat.splice(index, 0, ">");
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
  const lineCount = Math.max(1, settings.currentLineCount || 1);
  const lineIndex = Math.floor(index / lineCount);
  const currentOffset = settings.lineOffsets?.[lineIndex] || 0;
  const offsetUnit = settings.overlapUnit || "pt";
  const offsetConversion = offsetUnit === "in" ? 72 : offsetUnit === "cm" ? 72 / 2.54 : 1;

  const flat = getFlatRangeArray(settings.currentPageRange, settings.pageCount, settings.currentLineCount);
  let currentFirstIndex = flat.findIndex((val) => val !== "0" && val !== ">");
  if (currentFirstIndex === -1) currentFirstIndex = 0;
  const isCurrentFirst = index === currentFirstIndex;

  const moveText = isColFlow
    ? t("StitchMenu.moveRight")
    : settings.currentVerticalAlignment === "bottom"
      ? t("Common.moveUp")
      : t("Common.moveDown");
  const moveIcon = isColFlow
    ? "arrow_forward"
    : settings.currentVerticalAlignment === "bottom"
      ? "arrow_upward"
      : "arrow_downward";

  const overlapText = !isColFlow
    ? t("StitchMenu.overlapLeft")
    : settings.currentVerticalAlignment === "bottom" ? t("StitchMenu.overlapBelow") : t("StitchMenu.overlapAbove");
  const usualOverlap = (isColFlow ? settings.currentVerticalMargin : settings.currentHorizontalMargin) || 0;
  const shownOverlap = (pt: number) => Number((pt / offsetConversion).toFixed(2));
  const turned = settings.pageRotation === 90 || settings.pageRotation === 270;
  const [pageWidth, pageHeight] = turned ? [settings.pageHeight, settings.pageWidth] : [settings.pageWidth, settings.pageHeight];

  // Opened with the keyboard there's no pointer: it goes by the button.
  const button = targetBtn?.getBoundingClientRect();
  const at = e.detail === 0 && button ? { x: button.left, y: button.bottom } : { x: e.clientX, y: e.clientY };

  const menu = el("div", { 
    class: "page-context-menu",
    role: "menu",
    "aria-label": t("Common.options"),
    style: `left: ${at.x}px; top: ${at.y}px;`
  }, [
    el("button", { class: "menu-item danger", role: "menuitem", onclick: () => handlePageAction(deps, index, "delete") }, [
      icon("delete"), t("StitchMenu.deletePage")
    ]),
    el("button", {
      role: "menuitem",
      class: `menu-item ${isCurrentFirst ? "disabled" : ""}`,
      disabled: isCurrentFirst,
      onclick: () => handlePageAction(deps, index, "setFirstPage"),
    }, [
      icon("first_page"), t("StitchMenu.setAsFirstPage")
    ]),
    el("button", { class: "menu-item", role: "menuitem", onclick: () => handlePageAction(deps, index, "fillLine") }, [
      icon("last_page"),
      isColFlow ? t("StitchMenu.fillLine.row") : t("StitchMenu.fillLine.column")
    ]),
    el("div", { class: "page-divider" }),
    el("button", { class: "menu-item", role: "menuitem", onclick: () => handlePageAction(deps, index, "insert", 0) }, [
      icon(moveIcon), moveText
    ]),
    el("div", { class: "page-divider" }),
    el("div", { 
      class: "menu-item-static",
      onclick: (e: MouseEvent) => e.stopPropagation()
    }, [
      el("span", { style: "flex-grow: 1;" }, [`${isColFlow ? t("Import.shiftRow") : t("Import.shiftCol")} (${offsetUnit})`]),
      // Offsets are stored in pt; shown and stepped in the stitch menu's overlap unit.
      renderStepper(Number((currentOffset / offsetConversion).toFixed(2)), -Infinity, Infinity, (val) => {
        settings.lineOffsets = settings.lineOffsets || {};
        settings.lineOffsets[lineIndex] = val * offsetConversion;
        deps.actions.updateGridLayout(false);
      }, 1)
    ]),
    // The first row has none before it.
    ...(lineIndex > 0 ? [el("div", { class: "menu-item-static", onclick: (e: MouseEvent) => e.stopPropagation() }, [
      el("span", { style: "flex-grow: 1;" }, [`${overlapText} (${offsetUnit})`]),
      renderStepper(shownOverlap(settings.lineOverlaps?.[lineIndex] ?? usualOverlap), 0, shownOverlap((isColFlow ? pageHeight : pageWidth) * (72 / 96) - 1), (val) => {
        const { [lineIndex]: _, ...others } = settings.lineOverlaps ?? {};
        // The usual overlap again: it follows the toolbar's from here on.
        settings.lineOverlaps = val === shownOverlap(usualOverlap) ? others : { ...others, [lineIndex]: val * offsetConversion };
        deps.actions.updateGridLayout(false);
      }, 1),
    ])] : []),
  ]);

  document.body.appendChild(menu);

  // Adjust position to keep menu on screen
  const rect = menu.getBoundingClientRect();
  let left = at.x;
  let top = at.y;
  
  if (left + rect.width > window.innerWidth) {
    left = Math.max(0, left - rect.width);
  }
  if (top + rect.height > window.innerHeight) {
    top = Math.max(0, top - rect.height);
  }
  
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  // While a number's typed, the menu moves up clear of the keyboard and the fraction bar on it.
  const place = () => {
    const area = safeArea();
    menu.style.top = `${Math.max(area.top, Math.min(top, area.bottom - menu.offsetHeight))}px`;
  };
  const placeSoon = () => requestAnimationFrame(place);
  menu.addEventListener("focusin", placeSoon);
  menu.addEventListener("focusout", placeSoon);
  const stopWatching = onViewportChange(placeSoon);

  let pressedInMenu = false;
  const notePress = (e: Event) => { pressedInMenu = menu.contains(e.target as Node); };
  const close = () => {
    targetBtn?.classList.remove("active");
    menu.remove();
    stopWatching();
    document.removeEventListener("pointerdown", notePress, true);
    document.removeEventListener("click", closeOutside);
  };
  const closeOutside = (e: Event) => {
    const target = e.target as Element;
    // The fraction bar belongs to the number being typed. It can also come up under the finger partway through a tap on the number.
    if (!menu.contains(target) && (pressedInMenu || target.closest?.(".fraction-accessory-bar"))) return;
    close();
  };
  document.addEventListener("pointerdown", notePress, true);
  setTimeout(() => document.addEventListener("click", closeOutside), 10);
  popupKeys(menu, { close, opener: () => (targetBtn as HTMLElement | null | undefined) ?? null });
  if (isUsingKeys()) focusPopup(menu);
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

