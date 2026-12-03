import * as Engine from "@/views/project/engine";
import { draftingWaymarkState } from "@/components/drafting/overlay";
import * as Actions from "../actions";
import { isDoubleTap, MOVE_THRESHOLD_PX, type GestureEnv } from "./env";
import type { createPenNudge } from "./pen-nudge";
import { selectDraftedShape, type createPress } from "./press";

/**
 * Dragging part of a selected drafted line: a node (moves it), or a waymark on segment `i`,
 * which the segment bends through. `k` is which waymark; -1 when the segment itself was
 * pressed, and one's added where it was grabbed once the pointer moves (as in the edit view).
 */
type LinePart =
  | { kind: "point"; i: number }
  | { kind: "waymark"; i: number; k: number; grabbed: { x: number; y: number } };

/** Screen distance (px) that counts as "on" a point when placing one with the pen. */
const PEN_SNAP_PX = 20;

/** The last tap on a selected line's segment, to spot a double tap (adds a point). */
let lastSegmentTap: { line: number; segment: number; time: number; x: number; y: number } | null = null;

/** Moving a drafted line's points and bends, and placing its points with the pen. */
export function createDraftedLine(env: GestureEnv, press: ReturnType<typeof createPress>, penNudge: ReturnType<typeof createPenNudge>) {
  const { ctx } = env;
  const { state: vs, callbacks } = ctx;

  let drag: { index: number; part: LinePart; client: { x: number; y: number }; moved: boolean } | null = null;
  /**
   * The pen's node being placed: it goes down where the press starts and follows the pointer
   * (with the magnifier) until it's let go. `closes`: the press started on the first node of a
   * line of 3+.
   */
  let penPress: { index: number; closes: boolean } | null = null;

  /** Starts dragging part of a drafted line. */
  const startDrag = (e: PointerEvent, index: number, part: LinePart) => {
    const s = Engine.settings;
    env.prepareDrag();
    drag = { index, part, client: { x: e.clientX, y: e.clientY }, moved: false };
    vs.dragDraftingLineIndex = index;
    vs.dragDraftingLineHandleIndex = 0;
    s.selectedDraftingLineIndex = index;
    s.isDrawing = true;
    s.showDraftingToolbar = true;
    s.showGuideline = false;
    vs.isDrawingNewLine = true; // "something is being dragged"
    env.setDragging(true);
    env.updateDraftingView();
  };

  /** A selected line's node (drag to move it) or waymark (tap to pick it, drag to move it). */
  const downOnHandle = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const lineHandle = target.closest?.(".drafting-line-handle") as Element | null;
    if (!lineHandle) return undefined;
    const s = Engine.settings;
    const index = parseInt(lineHandle.getAttribute("data-drafting-line-index") || "-1");
    const [kind, iStr, kStr] = (lineHandle.getAttribute("data-drafting-line-part") || "").split(":");
    const i = parseInt(iStr);
    if (s.draftingLines[index] && kind === "point") {
      startDrag(e, index, { kind, i });
      return true;
    }
    if (s.draftingLines[index] && kind === "waymark") {
      const k = parseInt(kStr);
      Object.assign(draftingWaymarkState, { line: index, segment: i, index: k });
      startDrag(e, index, { kind, i, k, grabbed: { x: 0, y: 0 } });
      return true;
    }
    return undefined;
  };

  /** A press on a line: if it's selected, a double tap adds a point and a drag bends it; otherwise a tap selects it. */
  const downOnLine = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const indexAttr = target.getAttribute("data-drafting-line-index");
    if (indexAttr === null || !target.classList || !target.classList.contains("drafting-line-hit-target")) return undefined;
    const lineIndex = parseInt(indexAttr);
    if (lineIndex < 0) return undefined;
    const s = Engine.settings;
    if (!(s.showDraftingToolbar && s.selectedDraftingLineIndex === lineIndex)) {
      press.begin(e, "draftingLine", lineIndex, () => selectDraftedShape(env, "line", lineIndex));
      return true;
    }
    env.prepareDrag();
    const line = s.draftingLines[lineIndex];
    const near = Engine.nearestOnDraftingLine(line, env.clientToPattern(e.clientX, e.clientY));
    if (!near) return undefined;
    const now = performance.now();
    const last = lastSegmentTap;
    lastSegmentTap = { line: lineIndex, segment: near.segment, time: now, x: e.clientX, y: e.clientY };
    Object.assign(draftingWaymarkState, { line: -1, segment: -1, index: -1 });
    if (last && last.line === lineIndex && last.segment === near.segment && isDoubleTap(last, now, e)) {
      lastSegmentTap = null;
      Engine.addDraftingNodeAt(line, near.segment, near.t);
      Engine.saveSettings();
      callbacks.refreshView();
      return false;
    }
    startDrag(e, lineIndex, { kind: "waymark", i: near.segment, k: -1, grabbed: near.point });
    return true;
  };

  /**
   * Pen: a press drops a node, which follows the pointer (with the magnifier) until it's let
   * go. Pressing on the first node of a line of 3+ closes the shape; see `end`.
   */
  const downPen = (e: PointerEvent): boolean | undefined => {
    const s = Engine.settings;
    if (!(s.showDraftingToolbar && s.draftingMode === "line" && (e.button === 0 || e.pointerType !== "mouse"))) return undefined;
    env.prepareDrag();
    const p = env.clientToPattern(e.clientX, e.clientY);
    const pen = Actions.getPenLine(s);
    const first = pen && pen.nodes.length >= 3 ? env.patternToClient(pen.nodes[0]) : null;
    const closes = !!first && Math.hypot(first.x - e.clientX, first.y - e.clientY) <= PEN_SNAP_PX;
    const placed = Actions.penAddPoint(ctx, closes && pen ? pen.nodes[0] : p);
    env.magnifier.showLoupeAt(e);
    penPress = { index: placed.line, closes };
    startDrag(e, placed.line, { kind: "point", i: placed.point });
    return true;
  };

  /** Moving a point or bend, or the pen's new point. True if one's being dragged. */
  const move = (e: PointerEvent): boolean => {
    const s = Engine.settings;
    if (!(drag && s.isDrawing)) return false;
    const d = drag;
    const line = s.draftingLines[d.index];
    if (!line) return true;
    if (!d.moved && Math.hypot(e.clientX - d.client.x, e.clientY - d.client.y) < MOVE_THRESHOLD_PX && !penPress) return true;
    d.moved = true;
    const p = env.clientToPattern(e.clientX, e.clientY);
    if (d.part.kind === "waymark") {
      // A waymark follows the pointer; on the segment itself, one's added there first.
      const part = d.part;
      if (part.k < 0) part.k = Engine.addDraftingWaymark(line, part.i, p, part.grabbed);
      else Engine.moveDraftingWaymark(line, part.i, part.k, p);
      Object.assign(draftingWaymarkState, { line: d.index, segment: part.i, index: part.k });
    } else {
      // Moving a node, or placing the pen's new one.
      Engine.moveDraftingNode(line, d.part.i, p);
    }
    // With the magnifier, for precision.
    env.drawSoon(() => {
      env.updateDraftingView();
      env.magnifier.showLoupeAt(e);
    });
    return true;
  };

  /** Let go. The pen's point that's let go on the first or last one finishes the line. True if a point was being dragged. */
  const end = (e: PointerEvent): boolean => {
    if (!drag) return false;
    const s = Engine.settings;
    env.cancelDraw();
    const d = drag;
    const pen = penPress;
    drag = null;
    penPress = null;
    s.isDrawing = false;
    vs.isDrawingNewLine = false;
    vs.dragDraftingLineIndex = -1;
    vs.dragDraftingLineHandleIndex = -1;
    env.magnifier.hide();
    env.setDragging(false);

    const line = s.draftingLines[d.index];
    if (pen && line && d.part.kind === "point") {
      const placed = line.nodes[d.part.i];
      const at = placed ? env.patternToClient(placed) : null;
      const first = env.patternToClient(line.nodes[0]);
      if (pen.closes && at && Math.hypot(at.x - first.x, at.y - first.y) <= PEN_SNAP_PX) {
        // Pressed (and let go) on the first node: close the shape. The press isn't a node.
        line.nodes.pop();
        Actions.finishPen(ctx, { close: true });
        return true;
      }
      const before = line.nodes.length >= 2 ? line.nodes[line.nodes.length - 2] : null;
      if (before && at) {
        const prev = env.patternToClient(before);
        if (Math.hypot(at.x - prev.x, at.y - prev.y) <= PEN_SNAP_PX) {
          // Let go on the last point: the line's done there. The press isn't a node.
          line.nodes.pop();
          Actions.finishPen(ctx);
          return true;
        }
      }
    }
    Engine.saveSettings();
    callbacks.refreshView();
    // On a touch screen, the point just placed can be nudged a pixel at a time.
    if (pen && e.pointerType !== "mouse") penNudge.offer();
    return true;
  };

  /** A second finger landed while the pen was placing a point: the point's taken back. */
  const cancelPen = (): boolean => {
    if (!penPress) return false;
    const s = Engine.settings;
    const pen = Actions.getPenLine(s);
    if (pen && pen.nodes.length > 0) {
      pen.nodes.pop();
      if (pen.nodes.length === 0) {
        const idx = s.draftingLines.indexOf(pen);
        if (idx >= 0) s.draftingLines.splice(idx, 1);
        s.selectedDraftingLineIndex = -1;
      }
    }
    penPress = null;
    drag = null;
    s.isDrawing = false;
    vs.isDrawingNewLine = false;
    env.magnifier.hide();
    env.setDragging(false);
    env.updateDraftingView();
    return true;
  };

  /** A second finger landed while a point or bend was being dragged. */
  const cancelDrag = (): boolean => {
    if (!drag) return false;
    drag = null;
    Engine.settings.isDrawing = false;
    env.magnifier.hide();
    env.setDragging(false);
    env.updateDraftingView();
    return true;
  };

  return { downOnHandle, downOnLine, downPen, move, end, cancelPen, cancelDrag };
}
