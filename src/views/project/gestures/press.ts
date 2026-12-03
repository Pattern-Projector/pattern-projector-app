import * as Engine from "@/views/project/engine";
import { MOVE_THRESHOLD_PX, type GestureEnv } from "./env";

/** What a press can be on: a guideline, or a rectangle, line or text drafted on the pattern. */
type PressKind = "guideline" | "rect" | "draftingLine" | "draftingText";

/**
 * Opens the drafting tool on a shape that's just been selected (not a drawing mode), and puts
 * away what was open before.
 */
export function selectDraftedShape(env: GestureEnv, kind: "rect" | "line" | "text", index: number) {
  const s = Engine.settings;
  s.selectedRectangleIndex = kind === "rect" ? index : -1;
  s.selectedDraftingLineIndex = kind === "line" ? index : -1;
  s.selectedDraftingTextIndex = kind === "text" ? index : -1;
  s.showDraftingToolbar = true;
  s.draftingMode = "none";
  s.isWaitingToDrawNewRectangle = false;
  s.showLayers = false;
  s.isWaitingToDrawNewLine = false;
  s.showGuideline = false;
  env.ctx.callbacks.refreshView();
}

/**
 * A press on a guideline or drafted shape that isn't being edited yet. Letting go without
 * dragging selects it (selection happens on release, so a press never selects by itself).
 * Dragging pans the whole pattern when it isn't selected, and moves just the shape when it is
 * (guidelines; drafted shapes that are selected have their own drags).
 */
export function createPress(env: GestureEnv, startPanAt: (clientX: number, clientY: number) => void) {
  const { callbacks } = env.ctx;

  let pending: {
    kind: PressKind;
    index: number;
    client: { x: number; y: number };
    start: { x: number; y: number };
    orig: any;
    moved: boolean;
    select: () => void;
    /** Not selected: a drag pans the whole pattern (the shape goes with it) instead of moving it. */
    panOnDrag: boolean;
  } | null = null;

  const begin = (e: PointerEvent, kind: PressKind, index: number, select: () => void, panOnDrag = true) => {
    const s = Engine.settings;
    env.prepareDrag();
    const source =
      kind === "guideline" ? s.lines[index]
      : kind === "rect" ? s.rectangles[index]
      : kind === "draftingLine" ? s.draftingLines[index]
      : s.draftingTexts[index];
    pending = {
      kind,
      index,
      client: { x: e.clientX, y: e.clientY },
      start: env.clientToPattern(e.clientX, e.clientY),
      orig: JSON.parse(JSON.stringify(source)),
      moved: false,
      select,
      panOnDrag,
    };
  };

  /** A move during a press. True while it's still a press on a shape (a tap so far, or moving a guideline). */
  const move = (e: PointerEvent): boolean => {
    const m = pending;
    if (!m) return false;
    const s = Engine.settings;
    if (!m.moved) {
      if (Math.hypot(e.clientX - m.client.x, e.clientY - m.client.y) < MOVE_THRESHOLD_PX) return true;
      if (m.panOnDrag) {
        // Hand over to panning, from where the press started.
        pending = null;
        startPanAt(m.client.x, m.client.y);
        return false;
      }
      m.moved = true;
      env.setDragging(true);
    }
    const p = env.clientToPattern(e.clientX, e.clientY);
    const dx = p.x - m.start.x;
    const dy = p.y - m.start.y;
    const o = m.orig;
    if (m.kind === "guideline") {
      const line = s.lines[m.index];
      if (!line) return true;
      // Moving doesn't change the length or angle, so the measurements stay as they are.
      line.points = [
        { x: o.points[0].x + dx, y: o.points[0].y + dy },
        { x: o.points[1].x + dx, y: o.points[1].y + dy },
      ];
    } else if (m.kind === "rect") {
      const r = s.rectangles[m.index];
      if (!r) return true;
      r.x = o.x + dx;
      r.y = o.y + dy;
    } else if (m.kind === "draftingText") {
      const text = s.draftingTexts[m.index];
      if (!text) return true;
      text.x = o.x + dx;
      text.y = o.y + dy;
    }
    env.drawSoon(() => (m.kind === "guideline" ? env.renderGuidelinesNow() : env.updateDraftingView()));
    return true;
  };

  /** Let go. True if there was a press. */
  const end = (clickDistance: number): boolean => {
    const m = pending;
    if (!m) return false;
    pending = null;
    env.cancelDraw();
    env.setDragging(false);
    if (m.moved) {
      Engine.saveSettings();
      callbacks.refreshView();
    } else if (clickDistance !== Infinity) {
      // Infinity: the pointer left the pattern area, which isn't a tap.
      m.select();
    }
    return true;
  };

  /** A second finger landed. True if there was a press to drop. */
  const cancel = (): boolean => {
    if (!pending) return false;
    pending = null;
    env.setDragging(false);
    return true;
  };

  return { begin, move, end, cancel };
}
