import { el } from "@/lib/dom";
import { getPageNumbers } from "@/lib/pagination";

export interface PageGridState {
  settings: {
    pageWidth: number;
    pageHeight: number;
    currentHorizontalMargin: number;
    currentVerticalMargin: number;
    currentLineDirection: "row" | "column";
    currentLineCount: number;
    currentVerticalAlignment: "top" | "center" | "bottom";
    lineOffsets: Record<number, number>;
    currentPageRange?: string;
    pageCount?: number;
  };
  activePrepTab: "stitch" | "layers" | "styles" | "paths";
  svgs: string[];
}

export interface PageGridCallbacks {
  onShowPageMenu: (pageIdx: number, e: MouseEvent) => void;
  onHighlightStyle: (styleGroupId: string | null) => void;
  onHighlightElement?: (elementId: string | null) => void;
  onReapplyHighlight: () => void;
  onUpdateTransform: () => void;
}


export function createPageGrid(callbacks: PageGridCallbacks) {
  const element = el("div", { class: "page-grid" });

  const attachSvgListeners = (svgWrapper: HTMLElement, pageIndex: number) => {
    if (svgWrapper.dataset.listenersAttached) return;
    svgWrapper.dataset.listenersAttached = "true";

    svgWrapper.addEventListener("mouseover", (e) => {
      const target = e.target as HTMLElement;
      const elementId = target.closest("[data-element-id]")?.getAttribute("data-element-id") || null;
      if (callbacks.onHighlightElement) {
        callbacks.onHighlightElement(elementId);
      }
      const styleGroupId = target.closest("[data-style-group-id]")?.getAttribute("data-style-group-id");
      if (styleGroupId) {
        callbacks.onHighlightStyle(styleGroupId);
      }
    });
    svgWrapper.addEventListener("mouseout", (e) => {
      const target = e.target as HTMLElement;
      const relatedTarget = e.relatedTarget as HTMLElement;
      if (target.closest("[data-element-id]") && (!relatedTarget || !relatedTarget.closest("[data-element-id]"))) {
        if (callbacks.onHighlightElement) callbacks.onHighlightElement(null);
      }
      if (target.closest("[data-style-group-id]") && (!relatedTarget || !relatedTarget.closest("[data-style-group-id]"))) {
         callbacks.onHighlightStyle(null);
      }
    });
  };

  function update(state: PageGridState, refreshContent = true) {
    const { settings, activePrepTab, svgs } = state;
    const { pageWidth, pageHeight, currentHorizontalMargin, currentVerticalMargin } = settings;
    const pageWidthPt = pageWidth * (72 / 96);
    const pageHeightPt = pageHeight * (72 / 96);
    const trackWidth = `${pageWidthPt - currentHorizontalMargin}pt`, trackHeight = `${pageHeightPt - currentVerticalMargin}pt`;
    element.style.gridAutoFlow = settings.currentLineDirection === "column" ? "row" : "column";
    element.classList.toggle("active-tab-stitch", activePrepTab === "stitch");
    element.classList.toggle("active-tab-styles", activePrepTab === "styles");
    element.classList.toggle("active-tab-paths", activePrepTab === "paths");
    
    if (settings.currentLineDirection === "column") {
      element.style.gridTemplateColumns = `repeat(${settings.currentLineCount}, ${trackWidth})`;
      element.style.gridAutoRows = trackHeight;
    } else {
      element.style.gridTemplateRows = `repeat(${settings.currentLineCount}, ${trackHeight})`;
      element.style.gridAutoColumns = trackWidth;
    }
    element.style.transform = settings.currentVerticalAlignment === "bottom" ? "scaleY(-1)" : "";

    const currentItemCount = element.children.length;
    const targetItemCount = svgs.length;
    const pageNumbers = getPageNumbers(
      settings.currentPageRange || "1-",
      settings.pageCount || svgs.length,
      settings.currentLineCount
    );

    for (let i = currentItemCount; i < targetItemCount; i++) {
      const newPageItem = el("div", { class: "page-item" });
      const svgWrapper = el("div", { class: "page-svg-wrapper" });
      const pageIdx = i;
      const moreBtn = el("button", { 
        class: "page-more-btn",
        onclick: (e: MouseEvent) => callbacks.onShowPageMenu(pageIdx, e),
        onpointerdown: (e: PointerEvent) => e.stopPropagation(),
        onpointerup: (e: PointerEvent) => e.stopPropagation(),
        onpointercancel: (e: PointerEvent) => e.stopPropagation()
      }, [
        String(pageNumbers[i] !== undefined ? pageNumbers[i] + 1 : i + 1)
      ]);

      attachSvgListeners(svgWrapper, i);
      newPageItem.append(svgWrapper, moreBtn);
      element.appendChild(newPageItem);
    }

    while (element.children.length > targetItemCount) {
      element.lastChild?.remove();
    }

    Array.from(element.children).forEach((child, i) => {
      const p = child as HTMLElement;
      const moreBtn = p.querySelector(".page-more-btn");
      if (moreBtn) {
        moreBtn.textContent = String(pageNumbers[i] !== undefined ? pageNumbers[i] + 1 : i + 1);
      }
      const svg = svgs[i];
      if (!svg) return;
      const svgWrapper = p.querySelector(".page-svg-wrapper") as HTMLElement;

      if (refreshContent && (p as any)._svgContent !== svg) {
        (p as any)._svgContent = svg;
        if (svg.trim().startsWith("%PDF") || (!svg.includes("<svg") && svg.trim() !== "")) {
          svgWrapper.innerHTML = `<svg viewBox="0 0 1000 1000"><text x="500" y="500" text-anchor="middle" fill="red">Error: Rendered raw file data instead of SVG</text></svg>`;
          console.error("[PrepView] Attempted to render non-SVG content:", svg.substring(0, 100));
        } else {
          svgWrapper.innerHTML = svg;
        }

        const svgEl = svgWrapper.querySelector("svg");
        if (svgEl) {
          svgEl.style.width = "100%";
          svgEl.style.height = "100%";

          const interactiveElements = svgEl.querySelectorAll("[data-style-group-id]");
          interactiveElements.forEach((el, elIdx) => {
            if (!el.hasAttribute("data-element-id")) {
              el.setAttribute("data-element-id", `p${i}_e${elIdx}`);
            }
          });
          if (interactiveElements.length < 10000) {
            const hitTargetsGroup = document.createElementNS("http://www.w3.org/2000/svg", "g");
            hitTargetsGroup.setAttribute("class", "hit-targets-group");
            hitTargetsGroup.style.pointerEvents = "auto";

            interactiveElements.forEach((el) => {
              const tagName = el.tagName.toLowerCase();
              if (tagName === "image" || tagName === "use") return;
              
              const clone = el.cloneNode(true) as SVGElement;
              clone.removeAttribute("id");
              clone.style.stroke = "rgba(0, 0, 0, 0)";
              clone.style.fill = "rgba(0, 0, 0, 0)";
              const hasStroke = el.getAttribute("stroke") && el.getAttribute("stroke") !== "none";
              const isPath = el.tagName.toLowerCase() === "path";
              if (hasStroke || isPath) {
                clone.style.strokeWidth = "24px";
              }
              clone.style.pointerEvents = "all";
              hitTargetsGroup.appendChild(clone);
            });
            svgEl.appendChild(hitTargetsGroup);
          }
        }
      } else {
        const svgEl = svgWrapper.querySelector("svg");
        if (svgEl && svgEl.querySelector("[data-style-group-id]:not([data-element-id])")) {
          let elIdx = 0;
          svgEl.querySelectorAll("[data-style-group-id]").forEach((el) => {
            if (el.closest(".hit-targets-group")) return;
            if (!el.hasAttribute("data-element-id")) {
              el.setAttribute("data-element-id", `p${i}_e${elIdx}`);
            }
            elIdx++;
          });
          const originals = Array.from(svgEl.querySelectorAll("[data-style-group-id]")).filter(
            (el) => !el.closest(".hit-targets-group") && el.tagName.toLowerCase() !== "image" && el.tagName.toLowerCase() !== "use"
          );
          const clones = svgEl.querySelectorAll(".hit-targets-group [data-style-group-id]");
          clones.forEach((clone, cIdx) => {
            const origId = originals[cIdx]?.getAttribute("data-element-id");
            if (origId && !clone.hasAttribute("data-element-id")) {
              clone.setAttribute("data-element-id", origId);
            }
          });
        }
      }

      p.style.width = `${pageWidth * (72 / 96)}pt`;
      p.style.height = `${pageHeight * (72 / 96)}pt`;
      
      let transformStr = settings.currentVerticalAlignment === "bottom" ? "scaleY(-1)" : "";
      
      const isCol = settings.currentLineDirection === "column";
      const lineIndex = isCol ? Math.floor(i / settings.currentLineCount) : i % settings.currentLineCount;
      const offset = settings.lineOffsets?.[lineIndex] || 0;
      if (offset !== 0) {
        if (isCol) {
          transformStr += ` translateX(${offset}pt)`;
        } else {
          transformStr += ` translateY(${offset}pt)`;
        }
      }
      p.style.transform = transformStr.trim();
    });

    callbacks.onReapplyHighlight();
    callbacks.onUpdateTransform();
  }

  return { element, update };
}
