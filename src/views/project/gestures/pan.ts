import * as Engine from "@/views/project/engine";
import type { Area, GestureEnv } from "./env";

/** Panning the pattern by dragging empty space (or a shape that isn't selected). */
export function createPan(env: GestureEnv) {
  const { ctx, workspace } = env;
  const { state: vs, callbacks } = ctx;

  /** Starts panning as if the press had been on empty space at (clientX, clientY). */
  const startAt = (clientX: number, clientY: number) => {
    const s = Engine.settings;
    vs.isPanning = true;
    workspace.classList.add("is-panning");
    env.prepareDrag();
    const rect = workspace.getBoundingClientRect();
    vs.lastObservedRect = { w: rect.width, h: rect.height };
    vs.workspaceOffset = { left: rect.left, top: rect.top };
    const pt = Engine.transformPoint({ x: clientX - rect.left, y: clientY - rect.top }, vs.invCal);
    vs.startPan = { x: pt.x - s.panX, y: pt.y - s.panY };
  };

  const stopFrame = () => {
    if (vs.panRequestRef !== null) {
      cancelAnimationFrame(vs.panRequestRef);
      vs.panRequestRef = null;
    }
  };

  /** Puts the guideline tool away: panning isn't what it's for. */
  const closeGuidelineTool = () => {
    const s = Engine.settings;
    s.showGuideline = false;
    s.selectedLineIndex = -1;
    s.isWaitingToDrawNewLine = false;
    workspace.classList.remove("guideline-active");
    document.querySelector(".project-toolbar-wrapper .btn-guideline")?.classList.remove("active");
    const overlay = workspace.querySelector(".guidelines-overlay") as SVGElement | null;
    if (overlay) overlay.style.display = "none";
  };

  /** A press on empty space: closes the drawing tools, then starts panning. */
  const down = (e: PointerEvent): boolean => {
    const s = Engine.settings;
    // The Styles panel stays open so a tap on the pattern can select a line (handled when it's let go).
    let needsRefresh = false;

    if (s.showDraftingToolbar) {
      s.showDraftingToolbar = false;
      s.selectedRectangleIndex = -1;
      s.selectedDraftingLineIndex = -1;
      s.selectedDraftingTextIndex = -1;
      s.isWaitingToDrawNewRectangle = false;
      s.draftingMode = "none";
      workspace.classList.remove("drafting-active");
      document.querySelector(".project-toolbar-wrapper .btn-drafting")?.classList.remove("active");
      const overlay = workspace.querySelector(".drafting-overlay") as SVGElement | null;
      if (overlay) overlay.style.display = "none";
      needsRefresh = true;
    }

    if (s.showGuideline) {
      closeGuidelineTool();
      needsRefresh = true;
    }

    if (needsRefresh) callbacks.refreshView();

    startAt(e.clientX, e.clientY);
    return true;
  };

  /** A move while panning. True if the pointer was panning. */
  const move = (e: PointerEvent, rect: Area): boolean => {
    if (!vs.isPanning) return false;
    const s = Engine.settings;
    if (
      e.clientX < rect.left ||
      e.clientX > rect.left + rect.width ||
      e.clientY < rect.top ||
      e.clientY > rect.top + rect.height
    ) {
      workspace.releasePointerCapture(e.pointerId);
      vs.isPanning = false;
      workspace.classList.remove("is-panning");
      stopFrame();
      callbacks.updateTransform();
      Engine.saveSettings();
      workspace.dispatchEvent(new PointerEvent("pointercancel", { pointerId: e.pointerId }));
      return true;
    }

    // Put the guideline tool away without calling refreshView().
    if (s.showGuideline) {
      closeGuidelineTool();
      const toolbar = document.querySelector(".guideline-toolbar") as HTMLElement | null;
      if (toolbar) toolbar.style.display = "none";
    }

    const pt = Engine.transformPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top }, vs.invCal);
    s.panX = pt.x - vs.startPan.x;
    s.panY = pt.y - vs.startPan.y;
    if (vs.panRequestRef === null) {
      vs.panRequestRef = requestAnimationFrame(() => {
        callbacks.updateTransform();
        vs.panRequestRef = null;
      });
    }
    return true;
  };

  /** Let go: nothing else was being dragged, so panning ends. */
  const end = () => {
    vs.isPanning = false;
    workspace.classList.remove("is-panning");
    stopFrame();
    callbacks.updateTransform();
  };

  /** A second finger landed: panning by one finger stops (two fingers pan another way). */
  const cancel = () => {
    if (!vs.isPanning) return;
    vs.isPanning = false;
    workspace.classList.remove("is-panning");
  };

  return { startAt, down, move, end, cancel };
}
