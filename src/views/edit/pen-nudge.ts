import paper from "paper";
import { el } from "@/lib/dom";
import { createMagnifierCallout, drawMagnified } from "@/lib/magnifier";
import { createLoupeNudgeButtons, type NudgeDirection } from "@/components/loupe-nudge";
import * as Engine from "@/views/edit/engine";

/** The loupe's size (it fits the arrows round it) and how much it magnifies. */
const SIZE = 180;
const ZOOM = 4;

/**
 * Pen, on a touch screen: after a point's dropped, a loupe on it with arrows round it to move it a
 * pixel at a time, as photo import has for the corners. It goes when the next point's started,
 * the line's finished, or the tool changes.
 */
export function createPenNudge(deps: {
  workspace: HTMLElement;
  canvas: HTMLCanvasElement;
  renderDrawings: () => void;
}) {
  const magCanvas = el("canvas") as HTMLCanvasElement;
  const magnifier = el("div", { class: "magnifier" }, [
    el("div", { class: "magnifier-content" }, [magCanvas]),
    el("div", { class: "magnifier-crosshair" }),
  ]);

  /** Moves the last point a screen pixel (or more) at a time. Part of the line, not its own step. */
  const nudge = (direction: NudgeDirection, px: number) => {
    const path = Engine.activeTracePath;
    const last = path?.lastSegment;
    if (!path || !last) return;
    const d = px / (Engine.settings.zoom || 1);
    const [dx, dy] = { up: [0, -d], down: [0, d], left: [-d, 0], right: [d, 0] }[direction];
    last.point = last.point.add(new paper.Point(dx, dy));
    const points = Engine.settings.currentTracePoints;
    if (points.length) points[points.length - 1] = { x: last.point.x, y: last.point.y };
    // The dashed line to the pointer started at the old spot: it's drawn again when the pointer moves.
    Engine.paperScope?.project.getItems({ match: (i: paper.Item) => !!i.data?.isTracePreview }).forEach((i) => i.remove());
    Engine.updateTraceNodeMarkers();
    deps.renderDrawings();
  };
  const { buttons, stop } = createLoupeNudgeButtons(nudge, () => Engine.saveSettings());

  const container = el("div", { class: "loupe-container edit-pen-nudge", style: "display: none;" }, [magnifier, ...buttons]);
  document.body.appendChild(container);
  const callout = createMagnifierCallout();
  callout.element.classList.add("edit-pen-nudge-callout");

  let shown = false;
  let pos: { left: number; top: number } | null = null;

  /** Where the last point is on screen, or null when there's no line being drawn. */
  const lastPointOnScreen = () => {
    const last = Engine.activeTracePath?.lastSegment;
    if (Engine.settings.activeTool !== "trace" || !last || !Engine.paperScope) return null;
    const v = Engine.paperScope.view.projectToView(last.point);
    const rect = deps.workspace.getBoundingClientRect();
    return { x: rect.left + v.x, y: rect.top + v.y };
  };

  const hide = () => {
    if (!shown) return;
    shown = false;
    pos = null;
    stop();
    container.style.display = "none";
    callout.hide();
  };

  /** Draws the loupe again, where it is, unless the point's gone under it or far from it. */
  const sync = () => {
    if (!shown) return;
    const at = lastPointOnScreen();
    if (!at) {
      hide();
      return;
    }
    const d = pos ? Math.hypot(at.x - (pos.left + SIZE / 2), at.y - (pos.top + SIZE / 2)) : 0;
    if (!pos || d < SIZE / 2 + 16 || d > SIZE * 1.5) {
      pos = callout.place(at.x, at.y, SIZE, { pointerType: "touch", margin: 24 });
      container.style.left = `${pos.left}px`;
      container.style.top = `${pos.top}px`;
    }
    container.style.display = "block";
    drawMagnified(deps.canvas, magCanvas, SIZE, at.x, at.y, ZOOM);
    callout.update(at.x, at.y, pos.left, pos.top, SIZE, ZOOM);
  };

  return {
    /** Shows the loupe on the point just dropped. */
    show: () => {
      shown = true;
      pos = null;
      sync();
    },
    hide,
    sync,
    destroy: () => {
      stop();
      container.remove();
      callout.destroy();
    },
  };
}

export type PenNudge = ReturnType<typeof createPenNudge>;
