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
  itemCount: number,
  maxMountedSvgs = 6
): Set<number> {
  const visible = new Set<number>();
  if (itemCount <= 4) {
    for (let i = 0; i < itemCount; i++) visible.add(i);
    return visible;
  }

  const preview =
    gridElement.closest(".output-preview") ||
    gridElement.parentElement?.parentElement ||
    gridElement.parentElement;
  if (!preview) {
    for (let i = 0; i < Math.min(itemCount, 4); i++) visible.add(i);
    return visible;
  }

  const pr = preview.getBoundingClientRect();
  if (pr.width === 0 || pr.height === 0) {
    for (let i = 0; i < itemCount; i++) visible.add(i);
    return visible;
  }

  const bufferX = pr.width * 0.5;
  const bufferY = pr.height * 0.5;
  const vLeft = pr.left - bufferX;
  const vRight = pr.right + bufferX;
  const vTop = pr.top - bufferY;
  const vBottom = pr.bottom + bufferY;

  const children = Array.from(gridElement.children) as HTMLElement[];
  const candidates: { index: number; distSq: number }[] = [];
  const centerX = (pr.left + pr.right) / 2;
  const centerY = (pr.top + pr.bottom) / 2;

  children.forEach((child, i) => {
    const r = child.getBoundingClientRect();
    if (r.right >= vLeft && r.left <= vRight && r.bottom >= vTop && r.top <= vBottom) {
      const childCenterX = (r.left + r.right) / 2;
      const childCenterY = (r.top + r.bottom) / 2;
      const distSq = (childCenterX - centerX) ** 2 + (childCenterY - centerY) ** 2;
      candidates.push({ index: i, distSq });
    }
  });

  if (candidates.length === 0) {
    for (let i = 0; i < Math.min(itemCount, 4); i++) visible.add(i);
    return visible;
  }

  candidates.sort((a, b) => a.distSq - b.distSq);
  const count = Math.min(candidates.length, maxMountedSvgs);
  for (let i = 0; i < count; i++) {
    visible.add(candidates[i].index);
  }

  return visible;
}

const canvasCache = new Map<number, { svg: string; canvas: HTMLCanvasElement }>();

function getOrCreateCanvasTile(
  pageIndex: number,
  svg: string,
  widthPt: number,
  heightPt: number
): HTMLCanvasElement {
  const existing = canvasCache.get(pageIndex);
  if (existing && existing.svg === svg) {
    return existing.canvas;
  }
  const canvas = document.createElement("canvas");
  canvas.className = "page-tile-canvas";
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, 2) : 1;
  const widthPx = Math.max(1, Math.round(widthPt * (96 / 72) * dpr));
  const heightPx = Math.max(1, Math.round(heightPt * (96 / 72) * dpr));
  canvas.width = widthPx;
  canvas.height = heightPx;
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  canvas.style.pointerEvents = "none";

  if (typeof Image !== "undefined" && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
    try {
      const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(img, 0, 0, widthPx, heightPx);
        }
        URL.revokeObjectURL(url);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
      };
      img.src = url;
    } catch {
      // In constrained environments
    }
  }

  canvasCache.set(pageIndex, { svg, canvas });
  return canvas;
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

    const interactiveElements = Array.from(svgEl.querySelectorAll("[data-style-group-id]")).filter(
      (el) => !el.closest(".hit-targets-group")
    );
    if (interactiveElements.length > 0) {
      const isConstrainedDevice =
        typeof navigator !== "undefined" &&
        (((navigator as any).deviceMemory && (navigator as any).deviceMemory <= 2) ||
          (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4));
      const maxHitClones = isConstrainedDevice ? 150 : 1500;
      const shouldCloneHitTargets = interactiveElements.length <= maxHitClones;
      const hitTargetsGroup = shouldCloneHitTargets
        ? document.createElementNS("http://www.w3.org/2000/svg", "g")
        : null;
      if (hitTargetsGroup) {
        hitTargetsGroup.setAttribute("class", "hit-targets-group");
        hitTargetsGroup.style.pointerEvents = "auto";
      }

      interactiveElements.forEach((el) => {
        const tagName = el.tagName.toLowerCase();
        if (tagName === "image" || tagName === "use") return;

        if (tagName === "text") {
          if (hitTargetsGroup) {
            const clone = el.cloneNode(true) as SVGElement;
            clone.removeAttribute("id");
            clone.style.stroke = "rgba(0, 0, 0, 0)";
            clone.style.fill = "rgba(0, 0, 0, 0)";
            clone.style.pointerEvents = "all";
            hitTargetsGroup.appendChild(clone);
          }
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

        if (hitTargetsGroup) {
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
          hitTargetsGroup.appendChild(clone);
        }
      });
      if (hitTargetsGroup) {
        svgEl.appendChild(hitTargetsGroup);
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

  function mountPageCanvas(
    p: HTMLElement,
    svgWrapper: HTMLElement,
    svg: string,
    pageIndex: number,
    pageWidthPt: number,
    pageHeightPt: number
  ) {
    if ((p as any)._mountedMode === "canvas" && (p as any)._svgContent === svg) {
      return;
    }
    (p as any)._svgContent = svg;
    (p as any)._mountedMode = "canvas";

    if (svg.includes("Loading...")) {
      svgWrapper.innerHTML = svg;
      return;
    }

    const canvas = getOrCreateCanvasTile(pageIndex, svg, pageWidthPt, pageHeightPt);
    if (svgWrapper.firstElementChild !== canvas) {
      svgWrapper.replaceChildren(canvas);
    }
  }

  function updateVirtualization(): boolean {
    if (!lastState) return false;
    const { settings, activePrepTab, svgs } = lastState;
    const { pageWidth, pageHeight } = settings;
    const pageWidthPt = pageWidth * (72 / 96);
    const pageHeightPt = pageHeight * (72 / 96);
    const isStitch = activePrepTab === "stitch";
    const totalPages = svgs.length;

    let hasNewlyMountedSvg = false;
    const visibleIndices = (!isStitch && totalPages > 1)
      ? getVisiblePageIndices(element, totalPages)
      : null;

    Array.from(element.children).forEach((child, i) => {
      const p = child as HTMLElement;
      const svg = svgs[i];
      if (!svg) return;
      const svgWrapper = p.querySelector(".page-svg-wrapper") as HTMLElement;
      if (!svgWrapper) return;

      if (isStitch) {
        if (totalPages <= 1) {
          if ((p as any)._mountedMode !== "svg") {
            mountPageSvg(p, svgWrapper, svg, i, pageWidth, pageHeight);
            hasNewlyMountedSvg = true;
          }
        } else {
          mountPageCanvas(p, svgWrapper, svg, i, pageWidthPt, pageHeightPt);
        }
      } else {
        const isVisible = visibleIndices ? visibleIndices.has(i) : true;
        if (isVisible) {
          if ((p as any)._mountedMode !== "svg" || (p as any)._svgContent !== svg) {
            mountPageSvg(p, svgWrapper, svg, i, pageWidth, pageHeight);
            hasNewlyMountedSvg = true;
          }
        } else {
          mountPageCanvas(p, svgWrapper, svg, i, pageWidthPt, pageHeightPt);
        }
      }
    });

    return hasNewlyMountedSvg;
  }

  function update(state: PageGridState, refreshContent = true) {
    lastState = state;
    const { settings, activePrepTab, svgs } = state;
    const { pageWidth, pageHeight, currentHorizontalMargin, currentVerticalMargin } = settings;
    const pageWidthPt = pageWidth * (72 / 96);
    const pageHeightPt = pageHeight * (72 / 96);
    const trackWidth = `${pageWidthPt - currentHorizontalMargin}pt`, trackHeight = `${pageHeightPt - currentVerticalMargin}pt`;
    element.style.gridAutoFlow = settings.currentLineDirection === "column" ? "row" : "column";
    element.classList.toggle("active-tab-stitch", activePrepTab === "stitch");
    element.classList.toggle("active-tab-styles", activePrepTab === "styles");
    element.classList.toggle("active-tab-paths", activePrepTab === "paths");
    element.classList.toggle(
      "has-overlap",
      (currentHorizontalMargin || 0) > 0 || (currentVerticalMargin || 0) > 0 || Boolean((settings as any).isDraggingOverlap)
    );
    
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

    if (refreshContent) {
      updateVirtualization();
    }

    callbacks.onReapplyHighlight();
    callbacks.onUpdateTransform();
  }

  return { element, update, updateVirtualization };
}
