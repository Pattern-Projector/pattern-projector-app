import { el } from "@/lib/dom";
import { icon } from "@/lib/icons";
import { t, tCount } from "@/lib/i18n";
import { addPageToRange, getHiddenPages } from "@/lib/pagination";
import * as Engine from "@/views/import/engine";
import type { ToolbarActions } from "@/views/import/toolbar";

/** A thumbnail's picture: the page as an image, so its ids can't clash with the pages in the grid. */
function pageImageUrl(svg: string): string {
  return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
}

/**
 * The pages the range leaves out (after auto stitch, say), as thumbnails to put back.
 * Null when every page is in use.
 */
export function renderHiddenPages(actions: ToolbarActions): HTMLElement | null {
  const { settings } = Engine;
  const total = Engine.cachedPrepData?.pageCount || 0;
  if (total < 2) return null;
  const hidden = getHiddenPages(settings.currentPageRange, total, settings.currentLineCount);
  if (hidden.length === 0) return null;

  const thumbs = hidden.map((page) => {
    const picture = el("span", { class: "hidden-page-picture" });
    const show = (svg: string) => {
      const url = pageImageUrl(svg);
      const img = el("img", { src: url, alt: "", draggable: "false" }) as HTMLImageElement;
      img.onload = () => URL.revokeObjectURL(url);
      picture.replaceChildren(img);
    };
    const cached = Engine.getHiddenPageSvg(page);
    if (cached) show(cached);
    const title = t("StitchMenu.addPage").replace("{n}", String(page));
    return {
      page,
      picture,
      show,
      button: el("button", {
        class: "btn-ghost hidden-page",
        title,
        "aria-label": title,
        onclick: () => {
          settings.currentPageRange = addPageToRange(settings.currentPageRange, total, settings.currentLineCount, page);
          const rangeInput = document.querySelector(".technical-input") as HTMLInputElement | null;
          if (rangeInput) rangeInput.value = settings.currentPageRange;
          Engine.updateRangeDimensions();
          actions.triggerRender();
          actions.refreshView();
        },
      }, [
        picture,
        el("span", { class: "hidden-page-number" }, [String(page)]),
        icon("add", { class: "hidden-page-add" }),
      ]),
    };
  });

  const missing = thumbs.filter((th) => !Engine.getHiddenPageSvg(th.page));
  if (missing.length > 0) {
    Engine.renderHiddenPages(missing.map((th) => th.page)).then(() => {
      for (const th of missing) {
        const svg = Engine.getHiddenPageSvg(th.page);
        if (svg && th.picture.isConnected) th.show(svg);
      }
    });
  }

  return el("div", { class: "control-group hidden-pages" }, [
    el("label", {}, [tCount("StitchMenu.hiddenPages", hidden.length)]),
    el("div", { class: "hidden-pages-row" }, thumbs.map((th) => th.button)),
  ]);
}
