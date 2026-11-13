import paper from "paper";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createMagnifierCallout, drawMagnified } from "@/lib/magnifier";
import { createLoupeNudgeButtons, type NudgeDirection } from "@/components/loupe-nudge";
import * as Engine from "@/views/edit/engine";

/** The loupe's size (it fits the arrows round it) and how much it magnifies. */
const SIZE = 180;
const ZOOM = 4;

/**
 * On a touch screen, after the pen drops a point (or the points tool drops or picks a waypoint), a
 * loupe on it with arrows round it to move it a pixel at a time, as photo import has for the
 * corners. It goes when the next point's started, the line's finished, another tool's picked, or
 * the waypoint's let go of.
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

  /** A waypoint's moves while an arrow's held are one step. */
  let movingWaypoint = false;

  /**
   * Moves the last point (or the waypoint picked) a screen pixel (or more) at a time. The last
   * point's part of the line, not its own step.
   */
  const nudge = (direction: NudgeDirection, px: number) => {
    const d = px / (Engine.settings.zoom || 1);
    const [dx, dy] = { up: [0, -d], down: [0, d], left: [-d, 0], right: [d, 0] }[direction];
    const path = Engine.activeTracePath;
    const last = path?.lastSegment;
    if (Engine.settings.activeTool === "node") {
      const waypoint = Engine.getSelectedWaypoint();
      const at = waypoint && Engine.waypointPoint(waypoint);
      if (!waypoint || !at) return;
      if (!movingWaypoint) Engine.pushHistory(t("Edit.historyMovedWaypoint"));
      movingWaypoint = true;
      const owner = waypoint.path;
      Engine.moveWaypoint(waypoint, owner.globalToLocal(owner.localToGlobal(at).add(new paper.Point(dx, dy))));
      Engine.updatePathHandles(owner);
      deps.renderDrawings();
      return;
    }
    if (!path || !last) return;
    last.point = last.point.add(new paper.Point(dx, dy));
    const points = Engine.settings.currentTracePoints;
    if (points.length) points[points.length - 1] = { x: last.point.x, y: last.point.y };
    // The dashed line to the pointer started at the old spot: it's drawn again when the pointer moves.
    Engine.paperScope?.project.getItems({ match: (i: paper.Item) => !!i.data?.isTracePreview }).forEach((i) => i.remove());
    Engine.updateTraceNodeMarkers();
    deps.renderDrawings();
  };
  const { buttons, stop } = createLoupeNudgeButtons(nudge, () => {
    movingWaypoint = false;
    Engine.saveSettings();
  });

  const container = el("div", { class: "loupe-container edit-pen-nudge", style: "display: none;" }, [magnifier, ...buttons]);
  document.body.appendChild(container);
  const callout = createMagnifierCallout();
  callout.element.classList.add("edit-pen-nudge-callout");

  let shown = false;
  let pos: { left: number; top: number } | null = null;

  /** Where the last point (or the waypoint picked) is on screen, or null when there's neither. */
  const targetOnScreen = () => {
    const tool = Engine.settings.activeTool;
    if (!Engine.paperScope) return null;
    const waypoint = tool === "node" ? Engine.getSelectedWaypoint() : null;
    const local = waypoint && Engine.waypointPoint(waypoint);
    const at = tool === "trace" ? Engine.activeTracePath?.lastSegment?.point : local ? waypoint!.path.localToGlobal(local) : null;
    if (!at) return null;
    const v = Engine.paperScope.view.projectToView(at);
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
    const at = targetOnScreen();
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
    /** Shows the loupe on the point just dropped, or the waypoint picked. */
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
