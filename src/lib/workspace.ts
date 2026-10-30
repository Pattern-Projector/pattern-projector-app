import { setupGestures, type GestureOptions } from "./gestures";

export interface WorkspaceState {
  panX: number;
  panY: number;
  zoomScale: number;
  isPanning: boolean;
}

export interface WorkspaceInteractionDeps {
  workspace: HTMLElement;
  getState: () => WorkspaceState;
  updateTransform: (saveToCache?: boolean) => void;
  minZoom?: number;
  maxZoom?: number;
  disableZoom?: boolean;
  isCustomDragging?: () => boolean | string;
}

export function updateWorkspaceCursor(deps: WorkspaceInteractionDeps) {
  const custom = deps.isCustomDragging ? deps.isCustomDragging() : false;
  if (custom) {
    deps.workspace.style.cursor = typeof custom === 'string' ? custom : "move";
  } else {
    const s = deps.getState();
    deps.workspace.style.cursor = s.isPanning ? "grabbing" : "grab";
  }
}

export function applyWorkspaceZoom(deps: WorkspaceInteractionDeps, zoomDelta: number, originX: number, originY: number) {
  const s = deps.getState();
  const minZ = deps.minZoom || 0.05;
  const maxZ = deps.maxZoom || 20;
  
  const clamped = Math.max(minZ, Math.min(maxZ, s.zoomScale * zoomDelta));
  const ratio = clamped / s.zoomScale;
  s.panX = originX - ratio * (originX - s.panX);
  s.panY = originY - ratio * (originY - s.panY);
  s.zoomScale = clamped;
  deps.updateTransform();
}

export function setupWorkspaceGestures(deps: WorkspaceInteractionDeps, customGestures: Partial<GestureOptions> = {}) {
  updateWorkspaceCursor(deps);
  
  return setupGestures({
    element: deps.workspace,
    onZoom: (zoomDelta, midX, midY) => {
      if (deps.disableZoom) return;
      let preventDefault = false;
      if (customGestures.onZoom) {
        const res = customGestures.onZoom(zoomDelta, midX, midY);
        if (res === false) preventDefault = true;
      }
      if (!preventDefault) {
        applyWorkspaceZoom(deps, zoomDelta, midX, midY);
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
        deps.updateTransform();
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
      deps.getState().isPanning = false;
      updateWorkspaceCursor(deps);
      if (customGestures.onPointerUp) {
        customGestures.onPointerUp(e, clickDist);
      }
    }
  });
}
