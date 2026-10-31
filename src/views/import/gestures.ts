import * as Engine from "@/views/import/engine";
import { setupWorkspaceGestures } from "@/lib/workspace";
import type { PrepInteractionDeps } from "./actions";

export function setupPrepInteractions(deps: PrepInteractionDeps) {
  const { preview, lineStyleList, vs, actions, updateLineStyleList } = deps;
  const { settings } = Engine;

  let initialTapTarget: Element | null = null;

  return setupWorkspaceGestures({
    workspace: preview,
    getState: () => vs,
    updateTransform: deps.updateTransform,
    isCustomDragging: () => Engine.settings.isDraggingOverlap
  }, {
    onPointerDown: (e) => {
      initialTapTarget = e.target as Element;


      if (settings.isDraggingOverlap) {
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


      if (clickDist < 5 && (vs.activeTab === "styles" || (vs.activeTab === "elements" && vs.elementsMode === "style"))) {
        const targetElement = initialTapTarget?.closest("[data-style-group-id]");
        const styleGroupId = targetElement?.getAttribute("data-style-group-id")?.replace("#", "");
        if (styleGroupId) {
          const styles = Engine.cachedPrepData?.lineStyles || [];
          const groupStyles = styles.filter((s: any) => s.id.split(":::")[0].replace("#", "") === styleGroupId);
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
              updateLineStyleList();
              deps.updatePathList?.();
              deps.applyHighlight?.();
            }
          }
        }
      } else if (clickDist < 5 && (vs.activeTab === "paths" || (vs.activeTab === "elements" && vs.elementsMode === "path"))) {
        const targetElement = initialTapTarget?.closest("[data-element-id]");
        const elementId = targetElement?.getAttribute("data-element-id");
        if (elementId) {
          const tagName = targetElement?.tagName.toLowerCase();
          if (tagName !== "image" && tagName !== "use") {
            const deletedSet = new Set(settings.deletedElementIds || []);
            const rawGroup =
              vs.mergeConnectedPaths && tagName === "path"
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
      }

      if (settings.isDraggingOverlap) {
        settings.isDraggingOverlap = false; // Reset mode after release
        const dragBtn = document.querySelector(".stitch-drag-btn") || document.querySelector(".control-group button[title*='Drag']");
        if (dragBtn) {
          dragBtn.classList.remove("active");
          const icon = dragBtn.querySelector(".material-symbols-rounded");
          if (icon) {
            icon.textContent = "open_with";
          }
        }
        actions.updateGridLayout(false);
      }
    }
  });
}
