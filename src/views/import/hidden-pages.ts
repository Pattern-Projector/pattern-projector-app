import { el } from "@/lib/dom";
import { icon } from "@/lib/icons";
import { t } from "@/lib/i18n";
import { addPageToRange, getHiddenPages } from "@/lib/pagination";
import * as Engine from "@/views/import/engine";

/** A page's picture: the page as an image, so its ids can't clash with the pages in the grid. */
function setPicture(picture: HTMLElement, svg: string) {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  const img = el("img", { src: url, alt: "", draggable: "false" }) as HTMLImageElement;
  img.onload = () => URL.revokeObjectURL(url);
  picture.replaceChildren(img);
}

/**
 * The pages the range leaves out (after auto stitch, say), faded out below the pages in use.
 * Tap one to put it back. It's empty when every page is in use.
 */
export function createUnusedPages(onChange: () => void) {
  const element = el("div", { class: "unused-pages" });
  element.hidden = true;

  const add = (page: number, total: number) => {
    const { settings } = Engine;
    settings.currentPageRange = addPageToRange(settings.currentPageRange, total, settings.currentLineCount, page);
    const rangeInput = document.querySelector(".technical-input") as HTMLInputElement | null;
    if (rangeInput) rangeInput.value = settings.currentPageRange;
    Engine.updateRangeDimensions();
    onChange();
  };

  /** Fills the tray for pages of the given size (in pt). `show` false empties it. */
  const update = (show: boolean, pageWidthPt: number, pageHeightPt: number) => {
    const { settings } = Engine;
    const total = Engine.cachedPrepData?.pageCount || 0;
    const unused = show && total > 1
      ? getHiddenPages(settings.currentPageRange, total, settings.currentLineCount)
      : [];
    element.hidden = unused.length === 0;
    if (unused.length === 0) {
      element.replaceChildren();
      return;
    }
    element.style.setProperty("--unused-page-width", `${pageWidthPt}pt`);
    element.style.setProperty("--unused-page-height", `${pageHeightPt}pt`);
    element.style.setProperty("--unused-columns", String(Math.min(unused.length, 4)));

    const pages = unused.map((page) => {
      const picture = el("span", { class: "unused-page-picture" });
      const cached = Engine.getHiddenPageSvg(page);
      if (cached) setPicture(picture, cached);
      const title = t("StitchMenu.addPage").replace("{n}", String(page));
      const button = el("button", {
        class: "unused-page",
        title,
        "aria-label": title,
        // Tapping a page isn't the start of a pan.
        onpointerdown: (e: PointerEvent) => e.stopPropagation(),
        onpointerup: (e: PointerEvent) => e.stopPropagation(),
        onpointercancel: (e: PointerEvent) => e.stopPropagation(),
        onclick: () => add(page, total),
      }, [
        picture,
        el("span", { class: "unused-page-number" }, [String(page)]),
        icon("add", { class: "unused-page-add" }),
      ]);
      return { page, picture, button };
    });
    element.replaceChildren(...pages.map((p) => p.button));

    const missing = pages.filter((p) => !Engine.getHiddenPageSvg(p.page));
    if (missing.length > 0) {
      Engine.renderHiddenPages(missing.map((p) => p.page)).then(() => {
        for (const p of missing) {
          const svg = Engine.getHiddenPageSvg(p.page);
          if (svg && p.picture.isConnected) setPicture(p.picture, svg);
        }
      });
    }
  };

  return { element, update };
}
