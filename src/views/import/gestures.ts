import * as Engine from "@/views/import/engine";
import { setupWorkspaceGestures } from "@/lib/workspace";
import { showPageMenu, type PrepInteractionDeps } from "./actions";
import { setIcon } from "@/lib/icons";
import { computeLinesLike } from "./path-connectivity";

export function setupPrepInteractions(deps: PrepInteractionDeps) {
  const { preview, vs, actions } = deps;
  const { settings } = Engine;

  let initialTapTarget: Element | null = null;

  /** The page under a point on screen, or -1. By position: the pattern may be drawn over it. */
  const pageAt = (x: number, y: number): number => {
    const items = Array.from(deps.pageGrid.querySelectorAll<HTMLElement>(".page-item"));
    return items.findIndex((item) => {
      const r = item.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    });
  };

  return setupWorkspaceGestures({
    workspace: preview,
    getState: () => vs,
    updateTransform: deps.updateTransform,
    isCustomDragging: () => Engine.settings.isDraggingOverlap
  }, {
    onPointerDown: (e) => {
      initialTapTarget = e.target as Element;


      if (settings.isDraggingOverlap) {
        preview.classList.add("is-dragging-overlap");
        vs.overlapDragStart = { 
          x: e.clientX, 
          y: e.clientY, 
          h: Math.round(settings.currentHorizontalMargin), 
          v: Math.round(settings.currentVerticalMargin), 
          o: Math.round(settings.currentOverlap) 
        };
      }
    },
    onDrag: (e, dx, dy) => {
      if (settings.isDraggingOverlap) {
        // Use total displacement relative to start position instead of delta for smoother dragging
        const totalDx = (vs.overlapDragStart.x - e.clientX) / vs.zoomScale;
        const totalDy = (vs.overlapDragStart.y - e.clientY) / vs.zoomScale;
        const delta = Math.abs(totalDx) > Math.abs(totalDy) ? totalDx : totalDy;
        const deltaPt = delta * (72 / 96);
        const newVal = Math.max(0, Math.round(vs.overlapDragStart.o + deltaPt));

        settings.currentHorizontalMargin = newVal;
        settings.currentVerticalMargin = newVal;
        settings.currentOverlap = newVal;

        actions.updateGridLayout(false);

        // Update toolbar inputs directly
        const hInput = document.querySelector(".h-margin-group .stepper-input") as HTMLInputElement;
        const vInput = document.querySelector(".v-margin-group .stepper-input") as HTMLInputElement;
        const oInput = document.querySelector(".overlap-group .stepper-input") as HTMLInputElement;
        
        const conversion = settings.overlapUnit === 'in' ? 72 : settings.overlapUnit === 'cm' ? 72 / 2.54 : 1;
        const displayVal = Number((newVal / conversion).toFixed(2)).toString();
        
        if (hInput) hInput.value = displayVal;
        if (vInput) vInput.value = displayVal;
        if (oInput) oInput.value = displayVal;
        return false; // Prevent panning
      }
    },
    onPointerUp: (e, clickDist) => {
      // A tap on a page's number opens its menu. Zoomed out too far for numbers, a tap anywhere on
      // the page does.
      if (clickDist < 5 && vs.activeTab === "stitch" && !settings.isDraggingOverlap) {
        const tappedChip = initialTapTarget?.closest(".page-more-btn");
        const numbersHidden = preview.classList.contains("page-numbers-hidden");
        const index = tappedChip
          ? Array.from(deps.pageGrid.querySelectorAll(".page-item")).indexOf(tappedChip.closest(".page-item")!)
          : numbersHidden
            ? pageAt(e.clientX, e.clientY)
            : -1;
        if (index >= 0) {
          showPageMenu(deps, index, e as unknown as MouseEvent);
          return;
        }
      }

      if (clickDist < 5 && vs.activeTab === "styles") {
        let hitTarget = initialTapTarget;
        if (!hitTarget || !deps.preview.contains(hitTarget)) {
          hitTarget = document.elementFromPoint(e.clientX, e.clientY);
        }
        const targetElement = hitTarget?.closest("[data-style-group-id], [data-element-id], text");
        // A grainline is picked with the other grainlines, as paths: its style is often a size's too,
        // so picking the whole style would show that size. Alt picks the style as usual.
        const pickedId = targetElement?.getAttribute("data-element-id");
        const grainlines =
          pickedId && targetElement?.tagName.toLowerCase() === "path" && !e.altKey
            ? computeLinesLike(deps.pageGrid, settings as any, pickedId).filter((id) => !(settings.deletedElementIds || []).includes(id))
            : [];
        if (pickedId && grainlines.length > 0) {
          if (grainlines.every((id) => vs.selectedElementIds.has(id))) {
            grainlines.forEach((id) => vs.selectedElementIds.delete(id));
            vs.selectedElementId = Array.from(vs.selectedElementIds).pop() || null;
          } else {
            grainlines.forEach((id) => vs.selectedElementIds.add(id));
            vs.selectedElementId = pickedId;
          }
          if (Engine.cachedPrepData) Engine.cachedPrepData.selectedElementIds = Array.from(vs.selectedElementIds);
          deps.updatePathList?.();
          deps.applyHighlight?.();
        }
        let styleGroupId = targetElement?.getAttribute("data-style-group-id")?.replace("#", "");
        if (!styleGroupId && targetElement) {
          const elementId = targetElement.getAttribute("data-element-id");
          if (elementId) {
            const origEl = deps.preview.querySelector(`[data-element-id="${elementId}"][data-style-group-id]`);
            styleGroupId = origEl?.getAttribute("data-style-group-id")?.replace("#", "");
          }
        }
        if (!styleGroupId) {
          const textEl = targetElement?.closest("text") || hitTarget?.closest("text") || initialTapTarget?.closest("text");
          if (textEl) {
            const fill = textEl.getAttribute("fill") || (textEl as SVGElement).style?.fill || "currentColor";
            const fontFamily = textEl.getAttribute("font-family") || (textEl as SVGElement).style?.fontFamily || "sans-serif";
            const rawSize = textEl.getAttribute("font-size") || (textEl as SVGElement)?.style?.fontSize || "12";
            const cleanFont = (fontFamily.includes("+") ? fontFamily.split("+")[1] : fontFamily).split(",")[0].trim();
            styleGroupId = `text__${fill}__${cleanFont}__${rawSize}__1`.replace(/[^a-zA-Z0-9_-]/g, "_");
            textEl.setAttribute("data-style-group-id", styleGroupId);
          } else {
            const tagName = targetElement?.tagName?.toLowerCase() || hitTarget?.tagName?.toLowerCase() || initialTapTarget?.tagName?.toLowerCase();
            if (tagName === "image" || tagName === "use") {
              styleGroupId = "images";
              targetElement?.setAttribute("data-style-group-id", "images");
            }
          }
        }
        if (styleGroupId && grainlines.length === 0) {
          if (!Engine.cachedPrepData) {
            Engine.setCachedPrepData({
              fileName: "",
              pdfBuffer: null,
              layers: null,
              pageCount: 0,
              lineStyles: [],
              dimensions: null,
              svgs: null,
              viewTransform: null,
            });
          }
          const prepData = Engine.cachedPrepData!;
          if (!prepData.lineStyles) {
            prepData.lineStyles = [];
          }
          const styles = prepData.lineStyles;
          let groupStyles = styles.filter((s: any) => s.id.split(":::")[0].replace("#", "") === styleGroupId);
          if (groupStyles.length === 0) {
            const tagName = targetElement?.tagName?.toLowerCase() || hitTarget?.tagName?.toLowerCase() || initialTapTarget?.tagName?.toLowerCase();
            const textEl = targetElement?.closest("text") || hitTarget?.closest("text") || initialTapTarget?.closest("text") || (tagName === "text" ? (targetElement || hitTarget || initialTapTarget) : null);
            const isText = Boolean(textEl);
            const isImage = tagName === "image" || tagName === "use" || styleGroupId === "images";
            const rawSize = textEl?.getAttribute("font-size") || (textEl as SVGElement)?.style?.fontSize || "12";
            const fontSize = Math.round((parseFloat(rawSize) || 12) * 10) / 10;
            const newStyle: any = {
              id: isImage ? "images" : `${styleGroupId}:::${isText ? `text[font-size="${fontSize}"]` : 'path'}`,
              type: isImage ? "image" : (isText ? "text" : "path"),
              fontSize: isText ? fontSize : undefined,
              visible: true,
              bookmarked: false,
              variants: isImage ? ["image", "use"] : [],
            };
            styles.push(newStyle);
            groupStyles = [newStyle];
          }
          if (groupStyles.length > 0) {
            const anyBookmarked = groupStyles.some((s: any) => s.bookmarked);
            const willBookmark = !anyBookmarked;
            groupStyles.forEach((s: any) => {
               s.bookmarked = willBookmark;
               if (s.bookmarked) s.visible = true; // Bookmarked visible by default
            });
            if (willBookmark) {
              vs.selectedStyleGroupId = styleGroupId;
            } else if (vs.selectedStyleGroupId === styleGroupId) {
              const remainingSelected = styles.find((s: any) => s.bookmarked && s.id.split(":::")[0].replace("#", "") !== styleGroupId);
              vs.selectedStyleGroupId = remainingSelected ? remainingSelected.id.split(":::")[0].replace("#", "") : null;
            }
            if (deps.onStyleChange) {
              deps.onStyleChange();
            } else {
              deps.updatePathList?.();
              deps.applyHighlight?.();
            }
          }
        }
      } else if (clickDist < 5 && vs.activeTab === "paths") {
        let hitTarget = initialTapTarget;
        if (!hitTarget || !deps.preview.contains(hitTarget)) {
          hitTarget = document.elementFromPoint(e.clientX, e.clientY);
        }
        const targetElement = hitTarget?.closest("[data-element-id]");
        const elementId = targetElement?.getAttribute("data-element-id");
        if (elementId) {
          const tagName = targetElement?.tagName.toLowerCase();
          const deletedSet = new Set(settings.deletedElementIds || []);
          const rawGroup =
            vs.mergeConnectedPaths && tagName === "path" && !e.altKey
              ? vs.connectedPathGroups?.get(elementId) || [elementId]
              : [elementId];
          const targetIds = rawGroup.filter((id) => !deletedSet.has(id));
          if (vs.selectedElementIds.has(elementId)) {
            targetIds.forEach((id) => vs.selectedElementIds.delete(id));
            if (vs.selectedElementId && targetIds.includes(vs.selectedElementId)) {
              vs.selectedElementId = Array.from(vs.selectedElementIds).pop() || null;
            }
          } else {
            targetIds.forEach((id) => vs.selectedElementIds.add(id));
            vs.selectedElementId = elementId;
          }
          if (Engine.cachedPrepData) {
            Engine.cachedPrepData.selectedElementIds = Array.from(vs.selectedElementIds);
          }
          deps.updatePathList?.();
          deps.applyHighlight?.();
        }
      }

      if (settings.isDraggingOverlap) {
        settings.isDraggingOverlap = false; // Reset mode after release
        preview.classList.remove("is-dragging-overlap");
        const dragBtn = document.querySelector(".stitch-drag-btn") || document.querySelector(".control-group button[title*='Drag']");
        if (dragBtn) {
          dragBtn.classList.remove("active");
          const icon = dragBtn.querySelector(".icon");
          if (icon) setIcon(icon, "open_with");
        }
        actions.updateGridLayout(true);
      }
    }
  });
}
