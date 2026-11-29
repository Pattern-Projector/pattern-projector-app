/** Marks the pattern's lines as hovered, selected or hidden, in the page grid. */
import * as Engine from "@/views/import/engine";
import type { ImportTab } from "./toolbar";
import type { ImportViewState } from "./view-state";

export function createHighlighter(vs: ImportViewState, pageGrid: HTMLElement, currentTab: () => ImportTab | undefined) {
  const { settings } = Engine;

  // Hover only toggles the highlight class on the elements that actually
  // changed. Restyling every element on every mouseover invalidates the whole
  // composited zoom layer, and WebKit then drops tiles (chunks of the pattern
  // vanish until a pan forces a full re-raster).
  let hoverKey: string | null = null;
  let hoveredEls: Element[] = [];
  const applyHoverHighlight = (mode: "path" | "style", id: string | null) => {
    const key = id ? `${mode}:${id}` : null;
    if (key === hoverKey && hoveredEls.every((el) => el.isConnected)) return;
    hoverKey = key;
    hoveredEls.forEach((el) => el.classList.remove("highlighted-line"));
    hoveredEls = [];
    if (!id) {
      if (pageGrid.querySelector(".hovered-image-rect")) applyHighlightToSVGs();
      return;
    }
    let selector: string;
    if (mode === "path") {
      const ids = vs.mergeConnectedPaths ? vs.connectedPathGroups.get(id) || [id] : [id];
      selector = ids.map((i) => `[data-element-id="${CSS.escape(i)}"]`).join(",");
    } else {
      const g = CSS.escape(id.replace("#", ""));
      selector = `[data-style-group-id="${g}"],[data-style-group-id="#${g}"]`;
    }
    const matches = Array.from(pageGrid.querySelectorAll(selector)).filter(
      (el) => !el.closest(".hit-targets-group")
    );
    if (matches.some((el) => el.tagName.toLowerCase() === "image")) {
      // Images use a separate highlight rect; let the full pass handle them.
      applyHighlightToSVGs();
      hoveredEls = matches;
      return;
    }
    matches.forEach((el) => el.classList.add("highlighted-line"));
    hoveredEls = matches;
  };

  const applyHighlightToSVGs = () => {
    const tab = currentTab();
    const isStylesTab = tab === "Styles";
    const isPathsTab = tab === "Paths";
    if (!isStylesTab) {
      vs.highlightedStyleGroupId = null;
    }
    if (!isPathsTab) {
      vs.highlightedElementId = null;
    }
    const styles = Engine.cachedPrepData?.lineStyles || [];
    const hasHiddenStyles = styles.some((s: any) => s.visible === false);
    const hasDeletedElements = (settings.deletedElementIds?.length || 0) > 0;
    if (!isStylesTab && !isPathsTab && !hasHiddenStyles && !hasDeletedElements) {
      return;
    }
    const allSvgElements = pageGrid.querySelectorAll(".page-item svg");
    // The Styles and Paths selections are shared, so both show while either tab is open.
    const isSelectionTab = isStylesTab || isPathsTab;
    const bookmarkedGroupIds = isSelectionTab
      ? new Set(styles.filter((s: any) => s.bookmarked).map((s: any) => s.id.split(":::")[0].replace("#", "")))
      : new Set();
    const disabledStyleGroupIds = new Set(
      styles.filter((s: any) => s.visible === false).map((s: any) => s.id.split(":::")[0].replace("#", ""))
    );
    const deletedElementIds = new Set(settings.deletedElementIds || []);
    const hoveredElementGroup = new Set(
      isPathsTab && vs.highlightedElementId
        ? vs.mergeConnectedPaths
          ? vs.connectedPathGroups.get(vs.highlightedElementId) || [vs.highlightedElementId]
          : [vs.highlightedElementId]
        : []
    );

    if (isSelectionTab) {
      if (!vs.selectedElementId && vs.selectedElementIds.size > 0) {
        vs.selectedElementId = Array.from(vs.selectedElementIds)[0];
      } else if (vs.selectedElementIds.size === 0) {
        vs.selectedElementId = null;
      }
    }
    if (isSelectionTab) {
      if (!vs.selectedStyleGroupId && bookmarkedGroupIds.size > 0) {
        vs.selectedStyleGroupId = Array.from(bookmarkedGroupIds)[0];
      } else if (bookmarkedGroupIds.size === 0) {
        vs.selectedStyleGroupId = null;
      }
    }

    const selectedElementGroup = new Set(
      isSelectionTab && vs.selectedElementId
        ? vs.mergeConnectedPaths
          ? vs.connectedPathGroups.get(vs.selectedElementId) || [vs.selectedElementId]
          : [vs.selectedElementId]
        : []
    );

    allSvgElements.forEach(svgEl => {
      const elementsToHighlight = svgEl.querySelectorAll("[data-style-group-id], [data-element-id]");
      elementsToHighlight.forEach(el => {
        const elementStyleGroupId = el.getAttribute("data-style-group-id")?.replace("#", "");
        const elementId = el.getAttribute("data-element-id");
        const isStyleHidden = elementStyleGroupId ? disabledStyleGroupIds.has(elementStyleGroupId) : false;
        const isElementDeleted = elementId ? deletedElementIds.has(elementId) : false;
        const isHidden = isStyleHidden || isElementDeleted;
        (el as SVGElement).style.display = isHidden ? "none" : "";
        if (el.closest(".hit-targets-group")) return;

        let isHovered = false;
        let isSelected = false;
        let isCurrentlySelected = false;

        if (isPathsTab) {
          isHovered = Boolean(elementId && hoveredElementGroup.has(elementId));
        } else {
          isHovered = Boolean(vs.highlightedStyleGroupId && elementStyleGroupId === vs.highlightedStyleGroupId);
        }
        const isPathSelected = Boolean(isSelectionTab && elementId && vs.selectedElementIds.has(elementId));
        const isStyleSelected = Boolean(elementStyleGroupId && bookmarkedGroupIds.has(elementStyleGroupId));
        isSelected = isPathSelected || isStyleSelected;
        isCurrentlySelected =
          Boolean(isSelectionTab && elementId && selectedElementGroup.has(elementId)) ||
          Boolean(isSelectionTab && vs.selectedStyleGroupId && elementStyleGroupId === vs.selectedStyleGroupId);
        el.classList.toggle("highlighted-line", isHovered);
        el.classList.toggle("bookmarked-line", isSelected);
        el.classList.toggle("currently-selected-line", isCurrentlySelected);

        if (el.tagName.toLowerCase() === "image") {
          const nextSibling = el.nextElementSibling;
          const isHighlightRect = nextSibling?.classList.contains("image-highlight-rect");
          const shouldHighlight = (isSelected || isCurrentlySelected || isHovered) && !isHidden;
          if (shouldHighlight) {
            let rect = isHighlightRect ? (nextSibling as SVGRectElement) : null;
            if (!rect) {
              rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
              rect.setAttribute("class", "image-highlight-rect");
              rect.setAttribute("pointer-events", "none");
              el.parentNode?.insertBefore(rect, el.nextSibling);
            }
            rect.setAttribute("x", el.getAttribute("x") || "0");
            rect.setAttribute("y", el.getAttribute("y") || "0");
            rect.setAttribute("width", el.getAttribute("width") || "0");
            rect.setAttribute("height", el.getAttribute("height") || "0");
            const transform = el.getAttribute("transform");
            if (transform) rect.setAttribute("transform", transform);
            else rect.removeAttribute("transform");
            rect.classList.toggle("bookmarked-image-rect", isSelected || isCurrentlySelected);
            rect.classList.toggle("hovered-image-rect", isHovered && !isSelected);
          } else if (isHighlightRect) {
            nextSibling?.remove();
          }
        }
      });
    });
  };

  return { applyHighlight: applyHighlightToSVGs, applyHoverHighlight };
}
