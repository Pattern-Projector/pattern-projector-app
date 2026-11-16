import { setupGestures, type GestureOptions } from "./gestures";

interface WorkspaceState {
  panX: number;
  panY: number;
  zoomScale: number;
  isPanning: boolean;
}

interface WorkspaceInteractionDeps {
  workspace: HTMLElement;
  getState: () => WorkspaceState;
  updateTransform: (saveToCache?: boolean) => void;
  minZoom?: number;
  maxZoom?: number;
  disableZoom?: boolean;
  isCustomDragging?: () => boolean | string;
}

function updateWorkspaceCursor(deps: WorkspaceInteractionDeps) {
  const custom = deps.isCustomDragging ? deps.isCustomDragging() : false;
  if (custom) {
    deps.workspace.style.cursor = typeof custom === 'string' ? custom : "move";
  } else {
    const s = deps.getState();
    deps.workspace.style.cursor = s.isPanning ? "grabbing" : "grab";
  }
}

export function applyWorkspaceZoom(deps: WorkspaceInteractionDeps, zoomDelta: number, originX: number, originY: number, saveToCache: boolean = true) {
  const s = deps.getState();
  const minZ = deps.minZoom || 0.05;
  const maxZ = deps.maxZoom || 20;
  
  const clamped = Math.max(minZ, Math.min(maxZ, s.zoomScale * zoomDelta));
  const ratio = clamped / s.zoomScale;
  s.panX = originX - ratio * (originX - s.panX);
  s.panY = originY - ratio * (originY - s.panY);
  s.zoomScale = clamped;
  deps.updateTransform(saveToCache);
}

export function setupWorkspaceGestures(deps: WorkspaceInteractionDeps, customGestures: Partial<GestureOptions> = {}) {
  updateWorkspaceCursor(deps);
  
  return setupGestures({
    element: deps.workspace,
    onWheel: (e) => {
      if (customGestures.onWheel && customGestures.onWheel(e) === false) {
        return false;
      }
      if (e.ctrlKey) {
        return true;
      }
      const rect = deps.workspace.getBoundingClientRect();
      const multiplier = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.height : 1;
      const s = deps.getState();
      s.panX -= e.deltaX * multiplier;
      s.panY -= e.deltaY * multiplier;
      deps.updateTransform(true);
      return false;
    },
    onZoom: (zoomDelta, midX, midY) => {
      if (deps.disableZoom) return;
      let preventDefault = false;
      if (customGestures.onZoom) {
        const res = customGestures.onZoom(zoomDelta, midX, midY);
        if (res === false) preventDefault = true;
      }
      if (!preventDefault) {
        // Remember the new view: switching tabs rebuilds the view from the remembered one, so an
        // unsaved zoom snapped back (or re-fit to the screen) on the next tab change.
        applyWorkspaceZoom(deps, zoomDelta, midX, midY, true);
      }
    },
    onPan: (dx, dy) => {
      let preventDefault = false;
      if (customGestures.onPan) {
        const res = customGestures.onPan(dx, dy);
        if (res === false) preventDefault = true;
      }
      if (!preventDefault) {
        const s = deps.getState();
        s.panX += dx;
        s.panY += dy;
        deps.updateTransform(false);
      }
    },
    onPointerDown: (e) => {
      let preventPan = false;
      if (customGestures.onPointerDown) {
        const res = customGestures.onPointerDown(e);
        if (res === false) preventPan = true;
      }
      if (!preventPan) {
        deps.getState().isPanning = true;
        deps.workspace.classList.add("is-panning");
        updateWorkspaceCursor(deps);
      }
      return !preventPan; // return false to underlying gestures.ts to prevent its default if preventPan is true
    },
    onDrag: (e, dx, dy) => {
      if (customGestures.onDrag) {
        return customGestures.onDrag(e, dx, dy);
      }
    },
    onPointerUp: (e, clickDist) => {
      const wasPanning = deps.getState().isPanning;
      deps.getState().isPanning = false;
      deps.workspace.classList.remove("is-panning");
      updateWorkspaceCursor(deps);
      if (wasPanning && clickDist >= 5) {
        deps.updateTransform(true);
      }
      if (customGestures.onPointerUp) {
        customGestures.onPointerUp(e, clickDist);
      }
    }
  });
}
