import * as Engine from "@/views/project/engine";
import { renderGuidelinesOverlay } from "@/components/guideline/overlay";
import { renderDraftingOverlay } from "@/components/drafting/overlay";
import { getLineColour } from "@/lib/theme";
import * as Actions from "../actions";
import type { ProjectInteractionContext } from "../interaction";
import { createMagnifierControls } from "./magnifier";

/** How far (screen px) a press has to travel before it counts as a drag rather than a tap. */
export const MOVE_THRESHOLD_PX = 5;

/** A tap that comes soon after the last one, and close to it, is a double tap. */
export function isDoubleTap(last: { time: number; x: number; y: number } | null, now: number, e: PointerEvent): boolean {
  return !!last && now - last.time < 450 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 24;
}

/** Where the pattern area starts on screen. */
type Origin = { left: number; top: number };

/** The pattern area on screen: where it starts and how big it is. */
export type Area = Origin & { width: number; height: number };

/**
 * What every part of the project view's pointer handling shares: the view's elements and state,
 * turning a screen position into a pattern position, drawing the overlays, and the magnifier.
 * A part that starts a drag keeps what it needs to remember about it to itself.
 */
export interface GestureEnv {
  ctx: ProjectInteractionContext;
  workspace: HTMLElement;
  magnifier: ReturnType<typeof createMagnifierControls>;
  /** A point on screen as a point on the pattern. `origin`: the pattern area, if it's been measured. */
  clientToPattern: (clientX: number, clientY: number, origin?: Origin) => { x: number; y: number };
  /** A point on the pattern as a point on screen. */
  patternToClient: (p: { x: number; y: number }) => { x: number; y: number };
  /** Gets the matrix that turns the screen into the mat ready, before the first point of a drag. */
  prepareDrag: () => void;
  /** Marks the pattern area as having something dragged on it, or not. */
  setDragging: (dragging: boolean) => void;
  /** Runs `draw` on the next frame, unless one's already waiting. */
  drawSoon: (draw: () => void) => void;
  /** Drops a draw that's waiting. */
  cancelDraw: () => void;
  updateDraftingView: () => void;
  renderGuidelinesNow: () => void;
  /** Pen, with a mouse: where the pointer is, for the dashed line from the last point to it. */
  setPenHover: (at: { x: number; y: number } | null) => void;
}

export function createGestureEnv(ctx: ProjectInteractionContext): GestureEnv {
  const { elements, state: vs, callbacks } = ctx;
  const { workspace, guidelinesSvg, draftingSvg } = elements;
  const { getStitchedDimensions } = callbacks;

  const magnifier = createMagnifierControls(ctx);

  const clientToPattern: GestureEnv["clientToPattern"] = (clientX, clientY, origin) => {
    const r = origin ?? workspace.getBoundingClientRect();
    const { totalW, totalH } = getStitchedDimensions();
    const matPt = Engine.transformPoint({ x: clientX - r.left, y: clientY - r.top }, vs.invCal);
    return Engine.transformPoint(matPt, Engine.getMatToPatternMatrix(Engine.settings, totalW, totalH));
  };

  const patternToClient: GestureEnv["patternToClient"] = (p) => {
    const r = workspace.getBoundingClientRect();
    const { totalW, totalH } = getStitchedDimensions();
    const m = Engine.mmul(
      Engine.getPerspectiveMatrix(Engine.settings.points, Engine.settings.width, Engine.settings.height),
      Engine.getPatternToMatMatrix(Engine.settings, totalW, totalH),
    );
    const q = Engine.transformPoint(p, m);
    return { x: q.x + r.left, y: q.y + r.top };
  };

  const prepareDrag = () => {
    const s = Engine.settings;
    vs.invCal = Engine.getPerspectiveMatrix(s.points, s.width, s.height, true);
  };

  const setDragging = (dragging: boolean) => {
    workspace.classList.toggle("dragging-handle", dragging);
    document.documentElement.classList.toggle("dragging-handle-active", dragging);
  };

  const drawSoon = (draw: () => void) => {
    if (vs.drawRequestRef !== null) return;
    vs.drawRequestRef = requestAnimationFrame(() => {
      draw();
      vs.drawRequestRef = null;
    });
  };

  const cancelDraw = () => {
    if (vs.drawRequestRef === null) return;
    cancelAnimationFrame(vs.drawRequestRef);
    vs.drawRequestRef = null;
  };

  let penHover: { x: number; y: number } | null = null;

  /** The dashed line from the pen's last point to the pointer: the next segment, before it's placed. */
  const penPreviewLine = (rect: DOMRect): string => {
    const s = Engine.settings;
    const line = Actions.getPenLine(s);
    if (!penHover || !line || line.nodes.length === 0 || s.draftingMode !== "line" || s.isDrawing) return "";
    const from = patternToClient(line.nodes[line.nodes.length - 1]);
    const x1 = from.x - rect.left, y1 = from.y - rect.top;
    const x2 = penHover.x - rect.left, y2 = penHover.y - rect.top;
    return `<line class="drafting-pen-preview" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--primary-contrast)" stroke-width="1.5" stroke-dasharray="6 4" style="pointer-events: none;"/>`;
  };

  const updateDraftingView = () => {
    const { totalW, totalH, isSVG } = getStitchedDimensions();
    const workspaceRect = workspace.getBoundingClientRect();
    const colour = getLineColour();
    const overlay = renderDraftingOverlay(Engine.settings, {
      isPanning: vs.isPanning,
      workspaceRect,
      totalW,
      totalH,
      isSVG,
      themeFilter: Engine.getThemeFilter(colour === "green" ? "#00ff00" : colour === "dark" ? "#ffffff" : undefined),
    });
    const html = overlay.innerHTML + penPreviewLine(workspaceRect);
    if (draftingSvg.style.display !== overlay.display) draftingSvg.style.display = overlay.display;
    if (draftingSvg.innerHTML !== html) draftingSvg.innerHTML = html;
  };

  const renderGuidelinesNow = () => {
    const { totalW, totalH, isSVG } = getStitchedDimensions();
    const overlay = renderGuidelinesOverlay(Engine.settings, {
      isPanning: vs.isPanning,
      workspaceRect: workspace.getBoundingClientRect(),
      totalW,
      totalH,
      isSVG,
    });
    if (guidelinesSvg.style.display !== overlay.display) guidelinesSvg.style.display = overlay.display;
    if (guidelinesSvg.innerHTML !== overlay.innerHTML) guidelinesSvg.innerHTML = overlay.innerHTML;
  };

  const setPenHover: GestureEnv["setPenHover"] = (at) => {
    if (!at && !penHover) return;
    penHover = at;
    drawSoon(updateDraftingView);
  };

  return { ctx, workspace, magnifier, clientToPattern, patternToClient, prepareDrag, setDragging, drawSoon, cancelDraw, updateDraftingView, renderGuidelinesNow, setPenHover };
}
