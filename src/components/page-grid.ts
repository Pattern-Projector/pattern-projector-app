import { el } from "@/lib/dom";
import { getPageNumbers } from "@/lib/pagination";

/** Strokes at least this wide (in the pattern's points) are bands, not lines. */
const WIDE_STROKE_PT = 8;

interface PageGridState {
  settings: {
    pageWidth: number;
    pageHeight: number;
    currentHorizontalMargin: number;
    currentVerticalMargin: number;
    currentLineDirection: "row" | "column";
    currentLineCount: number;
    currentVerticalAlignment: "top" | "center" | "bottom";
    lineOffsets: Record<number, number>;
    lineOverlaps?: Record<number, number>;
    currentPageRange?: string;
    pageCount?: number;
    pageRotation?: number;
  };
  activePrepTab: "stitch" | "layers" | "styles" | "paths";
  svgs: string[];
}

interface PageGridCallbacks {
  onShowPageMenu: (pageIdx: number, e: MouseEvent) => void;
  onHighlightStyle: (styleGroupId: string | null) => void;
  onHighlightElement?: (elementId: string | null) => void;
  onReapplyHighlight: () => void;
  onUpdateTransform: () => void;
}

const IDENTITY_SCALE = 1;

function getTransformScale(transformStr: string | null): number {
  if (!transformStr) return IDENTITY_SCALE;
  let scale = 1;
  const regex = /(matrix|scale)\s*\(([^)]+)\)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(transformStr)) !== null) {
    const fn = match[1].toLowerCase();
    const args = match[2]
      .trim()
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => !isNaN(n));
    if (fn === "matrix" && args.length >= 4) {
      const sx = Math.hypot(args[0], args[1]);
      const sy = Math.hypot(args[2], args[3]);
      scale *= (sx + sy) / 2 || 1;
    } else if (fn === "scale" && args.length >= 1) {
      const sx = Math.abs(args[0]);
      const sy = args.length >= 2 ? Math.abs(args[1]) : sx;
      scale *= (sx + sy) / 2 || 1;
    }
  }
  return scale || 1;
}

function getElementLocalScale(
  el: Element,
  svgRoot: Element,
  scaleCache: WeakMap<Element, number>
): number {
  const cached = scaleCache.get(el);
  if (cached !== undefined) return cached;
  const selfScale = getTransformScale(el.getAttribute("transform"));
  const parent = el.parentElement;
  const parentScale =
    parent && parent !== svgRoot ? getElementLocalScale(parent, svgRoot, scaleCache) : 1;
  const total = selfScale * parentScale;
  scaleCache.set(el, total);
  return total;
}

function getVisiblePageIndices(
  gridElement: HTMLElement,
  itemCount: number
): Set<number> | null {
  const preview = gridElement.closest(".output-preview");
  if (!preview) return null;
  const pr = preview.getBoundingClientRect();
  if (pr.width === 0 || pr.height === 0) return null;

  const bufferX = pr.width * 0.5;
  const bufferY = pr.height * 0.5;
  const vLeft = pr.left - bufferX;
  const vRight = pr.right + bufferX;
  const vTop = pr.top - bufferY;
  const vBottom = pr.bottom + bufferY;

  const visible = new Set<number>();
  const children = Array.from(gridElement.children) as HTMLElement[];
  for (let i = 0; i < Math.min(children.length, itemCount); i++) {
    const r = children[i].getBoundingClientRect();
    if (r.right >= vLeft && r.left <= vRight && r.bottom >= vTop && r.top <= vBottom) {
      visible.add(i);
    }
  }
  return visible;
}

/** The page number chip's full size, in screen pixels (a comfortable touch target). */
export const PAGE_CHIP_PX = 44;
/** At most this share of a page's shorter side on screen, so it stays inside its page. */
const PAGE_CHIP_SHARE = 0.4;
/** Below this the number is too small to read or hit: the whole page takes taps instead. */
const PAGE_CHIP_MIN_PX = 20;

/**
 * How big the page number chip is for pages whose shorter side is `pageSideOnScreen` pixels:
 * full size, shrinking with the pages once they get small, then hidden (the page is tapped
 * instead).
 */
export function pageChipSize(pageSideOnScreen: number): { px: number; hidden: boolean } {
  const px = Math.min(PAGE_CHIP_PX, PAGE_CHIP_SHARE * Math.max(0, pageSideOnScreen));
  return { px, hidden: px < PAGE_CHIP_MIN_PX };
}

export function createPageGrid(callbacks: PageGridCallbacks) {
  const element = el("div", { class: "page-grid" });
  let lastState: PageGridState | null = null;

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

  const DEFINITION_SELECTOR = "defs, mask, clipPath, pattern, marker, symbol";
  const ensureHitTargets = (svgEl: SVGSVGElement, pageIndex: number) => {
    let elIdx = 0;
    svgEl.querySelectorAll("[data-style-group-id]").forEach((el) => {
      if (el.closest(".hit-targets-group")) return;
      if (!el.hasAttribute("data-element-id")) {
        el.setAttribute("data-element-id", `p${pageIndex}_e${elIdx}`);
      }
      elIdx++;
    });

    if (svgEl.querySelector(".hit-targets-group")) {
      return;
    }

    // Not shapes inside definitions (masks, clip paths...): they're positioned relative to what
    // they shape, so a copy at the top level would land somewhere else and catch the wrong taps.
    const interactiveElements = Array.from(svgEl.querySelectorAll("[data-style-group-id]")).filter(
      (el) => !el.closest(".hit-targets-group") && !el.closest(DEFINITION_SELECTOR)
    );
    if (interactiveElements.length > 0) {
      const isConstrainedDevice =
        typeof navigator !== "undefined" &&
        (((navigator as any).deviceMemory && (navigator as any).deviceMemory <= 2) ||
          (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4));
      const maxHitClones = isConstrainedDevice ? 150 : 1500;
      const shouldCloneHitTargets = interactiveElements.length <= maxHitClones;
      // Each wide tap target sits right after its line, in a .hit-targets-group of its own, so it
      // shares the line's transforms, clip paths and masks. (Gathered at the top level of the
      // page, as before, a target lost those and landed somewhere else: with the pdf.js
      // converter's nested groups, often on the next line over, and clipped-away text caught taps
      // on other pages.)
      let added = 0;
      const placeHitTarget = (el: Element, clone: SVGElement) => {
        const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
        group.setAttribute("class", "hit-targets-group");
        group.style.pointerEvents = "auto";
        group.appendChild(clone);
        el.after(group);
        added++;
      };

      interactiveElements.forEach((el) => {
        const tagName = el.tagName.toLowerCase();
        if (tagName === "image" || tagName === "use") return;

        if (tagName === "text") {
          (el as SVGElement).style.pointerEvents = "all";
          el.querySelectorAll("tspan").forEach((t) => {
            (t as SVGElement).style.pointerEvents = "all";
          });
          const clone = el.cloneNode(true) as SVGElement;
          clone.removeAttribute("id");
          clone.style.stroke = "rgba(0, 0, 0, 0)";
          clone.style.strokeWidth = "24px";
          clone.style.fill = "rgba(0, 0, 0, 0)";
          clone.style.pointerEvents = "all";
          clone.querySelectorAll("tspan").forEach((t) => {
            (t as SVGElement).style.stroke = "rgba(0, 0, 0, 0)";
            (t as SVGElement).style.strokeWidth = "24px";
            (t as SVGElement).style.fill = "rgba(0, 0, 0, 0)";
            (t as SVGElement).style.pointerEvents = "all";
          });
          placeHitTarget(el, clone);
          return;
        }

        const rawFill = (
          el.getAttribute("fill") ||
          (el as SVGElement).style?.fill ||
          el.closest("[fill]")?.getAttribute("fill") ||
          ""
        ).trim().toLowerCase();
        const fillOpacity =
          el.getAttribute("fill-opacity") ||
          (el as SVGElement).style?.fillOpacity ||
          el.closest("[fill-opacity]")?.getAttribute("fill-opacity");
        const isClearOrWhiteFill =
          rawFill === "none" ||
          rawFill === "transparent" ||
          rawFill === "#fff" ||
          rawFill === "#ffffff" ||
          rawFill === "white" ||
          rawFill === "rgb(255, 255, 255)" ||
          rawFill === "rgb(255,255,255)" ||
          rawFill === "rgba(0, 0, 0, 0)" ||
          rawFill === "rgba(0,0,0,0)" ||
          rawFill === "rgba(255, 255, 255, 0)" ||
          rawFill === "rgba(255,255,255,0)" ||
          fillOpacity === "0";

        const rawStroke = (
          el.getAttribute("stroke") ||
          (el as SVGElement).style?.stroke ||
          el.closest("[stroke]")?.getAttribute("stroke") ||
          ""
        ).trim().toLowerCase();
        const strokeOpacity =
          el.getAttribute("stroke-opacity") ||
          (el as SVGElement).style?.strokeOpacity ||
          el.closest("[stroke-opacity]")?.getAttribute("stroke-opacity");
        const hasVisibleStroke =
          Boolean(rawStroke) &&
          rawStroke !== "none" &&
          rawStroke !== "transparent" &&
          rawStroke !== "rgba(0, 0, 0, 0)" &&
          rawStroke !== "rgba(0,0,0,0)" &&
          strokeOpacity !== "0";

        if (isClearOrWhiteFill && !hasVisibleStroke && !el.hasAttribute("stroke-width")) {
          (el as SVGElement).style.pointerEvents = "none";
          return;
        }

        if (isClearOrWhiteFill || hasVisibleStroke || !rawFill) {
          (el as SVGElement).style.pointerEvents = "stroke";
        }

        if (shouldCloneHitTargets) {
          const clone = el.cloneNode(true) as SVGElement;
          clone.removeAttribute("id");
          clone.style.stroke = "rgba(0, 0, 0, 0)";
          if (hasVisibleStroke || isClearOrWhiteFill || !rawFill) {
            clone.style.fill = "none";
            clone.style.strokeWidth = "24px";
            clone.style.pointerEvents = "stroke";
          } else {
            clone.style.fill = "rgba(0, 0, 0, 0)";
            clone.style.strokeWidth = "24px";
            clone.style.pointerEvents = "all";
          }
          placeHitTarget(el, clone);
        }
      });
      if (added === 0) {
        // Marks the page as done, so the targets aren't built again.
        const marker = document.createElementNS("http://www.w3.org/2000/svg", "g");
        marker.setAttribute("class", "hit-targets-group");
        svgEl.appendChild(marker);
      }
    }
  };

  function mountPageSvg(
    p: HTMLElement,
    svgWrapper: HTMLElement,
    svg: string,
    pageIndex: number,
    pageWidth: number,
    pageHeight: number
  ) {
    if ((p as any)._mountedMode === "svg" && (p as any)._svgContent === svg) {
      const svgEl = svgWrapper.querySelector("svg");
      if (svgEl) {
        const vbAttr = svgEl.getAttribute("viewBox");
        let svgScale = 1;
        if (vbAttr) {
          const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
          if (parts.length === 4 && parts[2] > 0 && parts[3] > 0 && pageWidth > 0 && pageHeight > 0) {
            svgScale = Math.min(pageWidth / parts[2], pageHeight / parts[3]);
          }
        }
        svgEl.style.setProperty("--svg-scale", String(svgScale));
      }
      return;
    }
    (p as any)._svgContent = svg;
    (p as any)._mountedMode = "svg";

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

      ensureHitTargets(svgEl, pageIndex);

      const scaleCache = new WeakMap<Element, number>();
      const shapeElements = svgEl.querySelectorAll<SVGElement>(
        "path, line, polyline, polygon, rect, circle, ellipse"
      );
      shapeElements.forEach((el) => {
        if (el.closest("defs, clipPath, .hit-targets-group")) return;
        const rawWidthAttr =
          el.getAttribute("stroke-width") ||
          el.closest("[stroke-width]")?.getAttribute("stroke-width");
        const parsedWidth = rawWidthAttr ? parseFloat(rawWidthAttr) : NaN;
        const origWidth = !isNaN(parsedWidth) && parsedWidth > 0 ? parsedWidth : 1;
        el.dataset.origStrokeWidth = String(origWidth);
        // A stroke this wide is a band (a seam allowance drawn as one), not a line: its width is
        // left alone when the line weight is set.
        if (origWidth >= WIDE_STROKE_PT) el.dataset.wideStroke = "true";
        else delete el.dataset.wideStroke;
        el.style.setProperty("--base-stroke-width", `${origWidth}px`);
        const elScale = getElementLocalScale(el, svgEl, scaleCache);
        if (Math.abs(elScale - 1) > 0.001) {
          el.style.setProperty("--el-scale", String(elScale));
        }
      });

      const vbAttr = svgEl.getAttribute("viewBox");
      let svgScale = 1;
      if (vbAttr) {
        const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0 && pageWidth > 0 && pageHeight > 0) {
          svgScale = Math.min(pageWidth / parts[2], pageHeight / parts[3]);
        }
      }
      svgEl.style.setProperty("--svg-scale", String(svgScale));
    }
  }

  function update(state: PageGridState, refreshContent = true) {
    lastState = state;
    const { settings, activePrepTab, svgs } = state;
    let { pageWidth, pageHeight, currentHorizontalMargin, currentVerticalMargin, pageRotation } = settings;
    if (pageRotation === 90 || pageRotation === 270) {
      [pageWidth, pageHeight] = [pageHeight, pageWidth];
    }
    const pageWidthPt = pageWidth * (72 / 96);
    const pageHeightPt = pageHeight * (72 / 96);
    const trackWidth = `${pageWidthPt - currentHorizontalMargin}pt`, trackHeight = `${pageHeightPt - currentVerticalMargin}pt`;
    // Where a row or column has an overlap of its own, each gets a track as long as it shows.
    const lineOverlaps = settings.lineOverlaps ?? {};
    const lineTracks = (size: number, margin: number) =>
      Object.keys(lineOverlaps).length === 0 ? "" : Array.from(
        { length: Math.ceil(svgs.length / Math.max(1, settings.currentLineCount || 1)) },
        (_, line) => `${size - (lineOverlaps[line + 1] ?? margin)}pt`,
      ).join(" ");
    element.style.gridAutoFlow = settings.currentLineDirection === "column" ? "row" : "column";
    element.classList.toggle("active-tab-stitch", activePrepTab === "stitch");
    element.classList.toggle("active-tab-styles", activePrepTab === "styles");
    element.classList.toggle("active-tab-paths", activePrepTab === "paths");
    element.classList.toggle(
      "has-overlap",
      (currentHorizontalMargin || 0) > 0 || (currentVerticalMargin || 0) > 0 || Object.keys(lineOverlaps).length > 0 || Boolean((settings as any).isDraggingOverlap)
    );
    
    if (settings.currentLineDirection === "column") {
      element.style.gridTemplateColumns = `repeat(${settings.currentLineCount}, ${trackWidth})`;
      element.style.gridAutoRows = trackHeight;
      // Not the tracks left from the other order: they'd keep the old overlap.
      element.style.gridTemplateRows = lineTracks(pageHeightPt, currentVerticalMargin);
      element.style.gridAutoColumns = "";
    } else {
      element.style.gridTemplateRows = `repeat(${settings.currentLineCount}, ${trackHeight})`;
      element.style.gridAutoColumns = trackWidth;
      element.style.gridTemplateColumns = lineTracks(pageWidthPt, currentHorizontalMargin) || "none";
      element.style.gridAutoRows = "";
    }
    element.style.transform = settings.currentVerticalAlignment === "bottom" ? "scaleY(-1)" : "";

    const currentItemCount = element.children.length;
    const targetItemCount = svgs.length;
    const pageNumbers = getPageNumbers(
      settings.currentPageRange || "1-",
      settings.pageCount || svgs.length,
      settings.currentLineCount
    );

    const getPageLabel = (idx: number) =>
      pageNumbers[idx] !== undefined && pageNumbers[idx] !== -1 ? String(pageNumbers[idx] + 1) : "0";

    for (let i = currentItemCount; i < targetItemCount; i++) {
      const newPageItem = el("div", { class: "page-item" });
      const svgWrapper = el("div", { class: "page-svg-wrapper" });
      const pageIdx = i;
      const moreBtn = el("button", { 
        class: "page-more-btn",
        // A press or tap with a pointer goes to the pattern's gestures (a drag pans, a tap opens
        // the menu: src/views/import/gestures.ts). Only a key press opens it from here.
        onclick: (e: MouseEvent) => {
          if (e.detail === 0) callbacks.onShowPageMenu(pageIdx, e);
        },
      }, [
        getPageLabel(i)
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
      // Only when it changes: this runs on every step of an overlap drag.
      const label = getPageLabel(i);
      if (moreBtn && moreBtn.textContent !== label) {
        moreBtn.textContent = label;
      }
      p.style.width = `${pageWidth * (72 / 96)}pt`;
      p.style.height = `${pageHeight * (72 / 96)}pt`;

      const svg = svgs[i];
      if (svg) {
        const svgWrapper = p.querySelector(".page-svg-wrapper") as HTMLElement;
        const sizeChanged = (p as any)._mountedPageWidth !== pageWidth || (p as any)._mountedPageHeight !== pageHeight;
        if (svgWrapper && (refreshContent || sizeChanged || (p as any)._svgContent !== svg)) {
          mountPageSvg(p, svgWrapper, svg, i, pageWidth, pageHeight);
          (p as any)._mountedPageWidth = pageWidth;
          (p as any)._mountedPageHeight = pageHeight;
        }
      }
      
      let transformStr = settings.currentVerticalAlignment === "bottom" ? "scaleY(-1)" : "";
      
      const isCol = settings.currentLineDirection === "column";
      const lineCount = Math.max(1, settings.currentLineCount || 1);
      const lineIndex = Math.floor(i / lineCount);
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

  // Pages far outside the viewport keep their SVG in the DOM (path
  // connectivity and highlight state read it) but are not painted. With many
  // pages, painting them all inside the transformed zoom layer makes the
  // browser drop tiles, so chunks of the pattern vanish until the next pan.
  function updateVirtualization(): boolean {
    if (!lastState) return false;
    const children = Array.from(element.children) as HTMLElement[];
    const isStitch = lastState.activePrepTab === "stitch";
    const visible = isStitch || children.length <= 4
      ? null
      : getVisiblePageIndices(element, children.length);
    children.forEach((p, i) => {
      p.classList.toggle("page-offscreen", visible ? !visible.has(i) : false);
    });
    return false;
  }

  return { element, update, updateVirtualization };
}
