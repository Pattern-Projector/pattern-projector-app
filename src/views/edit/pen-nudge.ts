import paper from "paper";
import { el } from "@/lib/dom";
import { t } from "@/lib/i18n";
import { createMagnifierCallout, drawMagnified, TOUCH_LOUPE_SIZE } from "@/lib/magnifier";
import { createLoupeNudgeButtons, type NudgeDirection } from "@/components/loupe-nudge";
import * as Engine from "@/views/edit/engine";

/** The loupe's size (it fits the arrows round it) and how much it magnifies. */
const SIZE = TOUCH_LOUPE_SIZE;
const ZOOM = 4;

/** What the arrows move: where it is (pattern units), and moving it by a step. */
interface NudgeTarget {
  at: paper.Point;
  /** Moves it; `first` is the first move while an arrow's held (when a step starts). */
  move: (delta: paper.Point, first: boolean) => void;
}

/**
 * What the loupe's on: the last point of the line being drawn (Pen); the waypoint picked, or the
 * one point picked, of the line whose points are shown (Lines); the end of the measurement
 * picked (Measure). The arrow keys move it too.
 */
export function nudgeTarget(): NudgeTarget | null {
  const tool = Engine.settings.activeTool;
  const trace = Engine.activeTracePath;
  if (tool === "trace" && trace?.lastSegment) {
    const last = trace.lastSegment;
    return {
      at: trace.localToGlobal(last.point),
      // The last point's part of the line, not a step of its own.
      move: (d) => {
        last.point = last.point.add(d);
        const points = Engine.settings.currentTracePoints;
        if (points.length) points[points.length - 1] = { x: last.point.x, y: last.point.y };
        // The dashed line to the pointer started at the old spot: it's drawn again when the pointer moves.
        Engine.paperScope?.project.getItems({ match: (i: paper.Item) => !!i.data?.isTracePreview }).forEach((i) => i.remove());
        Engine.updateTraceNodeMarkers();
      },
    };
  }
  if (Engine.isLinesTool(tool) && !trace) {
    const waypoint = Engine.getSelectedWaypoint();
    const local = waypoint && Engine.waypointPoint(waypoint);
    if (waypoint && local) {
      const owner = waypoint.path;
      return {
        at: owner.localToGlobal(local),
        move: (d, first) => {
          if (first) Engine.pushHistory(t("Edit.historyMovedWaypoint"));
          const now = Engine.waypointPoint(waypoint);
          if (now) Engine.moveWaypoint(waypoint, owner.globalToLocal(owner.localToGlobal(now).add(d)));
          Engine.updatePathHandles(owner);
        },
      };
    }
    const path = Engine.selectedPathForHandles;
    const picked = Engine.getSelectedSegmentsForHandles();
    if (path && picked.length === 1) {
      const seg = picked[0];
      return {
        at: path.localToGlobal(seg.point),
        move: (d, first) => {
          if (first) Engine.pushHistory(t("Edit.historyMovedPoints"));
          const held = Engine.holdWaypoints(path);
          seg.point = path.globalToLocal(path.localToGlobal(seg.point).add(d));
          held.refit();
          Engine.updatePathHandles(path);
        },
      };
    }
  }
  const measure = Engine.getSelectedMeasureEnd();
  if (measure) {
    return {
      at: measure.at,
      move: (d, first) => {
        if (first) Engine.pushHistory();
        const now = Engine.getSelectedMeasureEnd();
        if (now) Engine.moveMeasureEnd(now.end, now.at.add(d));
      },
    };
  }
  return null;
}

/**
 * On a touch screen, after the pen drops a point, a point or waypoint's picked, or a measurement's
 * drawn or its end picked: a loupe on it with arrows round it to move it a pixel at a time, as
 * photo import has for the corners. It goes when the next point's started, the line's finished,
 * another tool's picked, or what it's on is let go of.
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

  /** Moves while an arrow's held are one step. */
  let moving = false;

  /** Moves what the loupe's on a screen pixel (or more) at a time. */
  const nudge = (direction: NudgeDirection, px: number) => {
    const target = nudgeTarget();
    if (!target) return;
    const d = px / (Engine.settings.zoom || 1);
    const [dx, dy] = { up: [0, -d], down: [0, d], left: [-d, 0], right: [d, 0] }[direction];
    target.move(new paper.Point(dx, dy), !moving);
    moving = true;
    deps.renderDrawings();
  };
  const { buttons, stop } = createLoupeNudgeButtons(nudge, () => {
    moving = false;
    Engine.saveSettings();
    Engine.commitHistory();
  });

  const container = el("div", { class: "loupe-container edit-pen-nudge", style: "display: none;" }, [magnifier, ...buttons]);
  document.body.appendChild(container);
  const callout = createMagnifierCallout();
  callout.element.classList.add("edit-pen-nudge-callout");

  let shown = false;
  let pos: { left: number; top: number } | null = null;

  /** Where what the loupe's on is on screen, or null when there's nothing. */
  const targetOnScreen = () => {
    const at = nudgeTarget()?.at;
    if (!at || !Engine.paperScope) return null;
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
      pos = callout.place(at.x, at.y, SIZE, { pointerType: "touch", margin: 24, zoom: ZOOM });
      container.style.left = `${pos.left}px`;
      container.style.top = `${pos.top}px`;
    }
    container.style.display = "block";
    Engine.drawWithoutPointMarkers(() => drawMagnified(deps.canvas, magCanvas, SIZE, at.x, at.y, ZOOM));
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
