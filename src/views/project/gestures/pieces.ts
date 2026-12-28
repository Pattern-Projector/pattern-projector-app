import * as Engine from "@/views/project/engine";
import { NO_MOVE, flipMove, pieceAt, shiftMove, turnMove, type PieceMove, type PieceMoves } from "@/lib/piece-moves";
import { piecesEditable } from "@/components/pieces/overlay";
import { pieceBoxes, pieceCentre, rememberPieceMoves } from "../piece-moves";
import { getMoveCursor, getRotateCursor } from "@/lib/handle-cursor";
import { MOVE_THRESHOLD_PX, type Area, type GestureEnv } from "./env";

/**
 * Moving pieces by their Move button or by the piece itself, turning them freely by dragging
 * their Turn button, and flipping them with the Flip button.
 */
export function createPieces(env: GestureEnv) {
  const { callbacks } = env.ctx;

  let drag: {
    kind: "move" | "turn";
    name: string;
    client: { x: number; y: number };
    start: { x: number; y: number };
    from: PieceMove;
    moved: boolean;
    /** Every piece's move when the drag started, for undo. */
    before: PieceMoves;
    /** Turning: the piece's middle, and the angle the pointer started at round it. */
    centre?: { x: number; y: number };
    startAngle?: number;
  } | null = null;

  /** The move or turn cursor while a piece is dragged (the usual one for a drag is none, for the magnifier's crosshair). */
  const showDragCursor = (kind: "move" | "turn" | null) => {
    env.workspace.style.cursor = kind === "move" ? getMoveCursor() : kind === "turn" ? getRotateCursor() : "";
  };

  const select = (name: string | null) => {
    const another = name !== null && name !== Engine.settings.selectedPiece;
    Engine.settings.selectedPiece = name;
    env.updateDraftingView();
    if (another) callbacks.piecePicked?.(name);
  };

  /** Picks a piece and starts dragging it; letting go without moving only picks it. */
  const startDrag = (e: PointerEvent, name: string) => {
    env.prepareDrag();
    select(name);
    drag = {
      kind: "move",
      name,
      client: { x: e.clientX, y: e.clientY },
      start: env.clientToPattern(e.clientX, e.clientY),
      from: Engine.settings.pieceMoves[name] ?? NO_MOVE,
      moved: false,
      before: structuredClone(Engine.settings.pieceMoves),
    };
    showDragCursor("move");
  };

  /** A change to a piece's move that's done at once (a turn or a flip), and saved. */
  const change = (name: string, next: PieceMove) => {
    rememberPieceMoves();
    Engine.settings.pieceMoves[name] = next;
    Engine.saveSettings();
    callbacks.piecesChanged?.();
  };

  /** Starts turning a piece: it follows the pointer round its middle. */
  const startTurn = (e: PointerEvent, name: string) => {
    const centre = pieceCentre(name);
    if (!centre) return;
    env.prepareDrag();
    select(name);
    const start = env.clientToPattern(e.clientX, e.clientY);
    drag = {
      kind: "turn",
      name,
      client: { x: e.clientX, y: e.clientY },
      start,
      from: Engine.settings.pieceMoves[name] ?? NO_MOVE,
      moved: false,
      before: structuredClone(Engine.settings.pieceMoves),
      centre,
      startAngle: Math.atan2(start.y - centre.y, start.x - centre.x),
    };
    showDragCursor("turn");
  };

  const flipOver = (name: string, upAndDown = false) => {
    const centre = pieceCentre(name);
    if (!centre) return;
    // Left to right as it lies on the mat: across the line that runs up and down the mat's grid
    // (top to bottom: across the one that runs along it).
    // (Not the screen's up and down: with the projector at an angle, that's slanted on the pattern,
    // and flipping across it would turn the piece as well.)
    const { totalW, totalH } = callbacks.getStitchedDimensions();
    const toPattern = Engine.getMatToPatternMatrix(Engine.settings, totalW, totalH);
    const from = Engine.transformPoint({ x: 0, y: 0 }, toPattern), to = Engine.transformPoint(upAndDown ? { x: 1, y: 0 } : { x: 0, y: 1 }, toPattern);
    change(name, flipMove(Engine.settings.pieceMoves[name] ?? NO_MOVE, centre, { x: to.x - from.x, y: to.y - from.y }));
  };

  /** The grab bar and the buttons by it. */
  const downOnHandle = (e: PointerEvent, target: SVGElement): boolean | undefined => {
    const handle = target.closest?.(".piece-handle") as Element | null;
    if (!handle || !piecesEditable(Engine.settings)) return undefined;
    const name = handle.getAttribute("data-piece");
    if (!name) return undefined;
    const action = handle.getAttribute("data-piece-action");
    if (action === "move") {
      startDrag(e, name);
      return true;
    }
    if (action === "rotate") {
      startTurn(e, name);
      return true;
    }
    if (action !== "flip" && action !== "flip-v") return undefined;
    env.prepareDrag();
    flipOver(name, action === "flip-v");
    return false;
  };

  /**
   * A press on a piece. The picked piece is dragged. Any other is picked, and a drag from it
   * pans the pattern, as it does from a guideline or a shape that isn't picked yet.
   */
  const downOnPiece = (e: PointerEvent): boolean | undefined => {
    if (!piecesEditable(Engine.settings) || (e.button !== 0 && e.pointerType === "mouse")) return undefined;
    env.prepareDrag();
    const name = pieceAt(env.clientToPattern(e.clientX, e.clientY), pieceBoxes());
    if (!name) {
      // A press on empty mat lets go of the piece (a drag from there still pans).
      if (Engine.settings.selectedPiece) select(null);
      return undefined;
    }
    if (name === Engine.settings.selectedPiece) {
      startDrag(e, name);
      return true;
    }
    select(name);
    return undefined;
  };

  /** Dragging or turning a piece. True if one's being dragged. */
  const move = (e: PointerEvent, rect: Area): boolean => {
    if (!drag) return false;
    if (!drag.moved && Math.hypot(e.clientX - drag.client.x, e.clientY - drag.client.y) < MOVE_THRESHOLD_PX) return true;
    drag.moved = true;
    const p = env.clientToPattern(e.clientX, e.clientY, rect);
    if (drag.kind === "turn" && drag.centre && drag.startAngle !== undefined) {
      let deg = ((Math.atan2(p.y - drag.centre.y, p.x - drag.centre.x) - drag.startAngle) * 180) / Math.PI;
      // Snaps to every 15° when close (Shift: always), so square and 45° are easy to hit.
      const snapped = Math.round(deg / 15) * 15;
      if (e.shiftKey || Math.abs(deg - snapped) < 3) deg = snapped;
      Engine.settings.pieceMoves[drag.name] = turnMove(drag.from, drag.centre, deg);
    } else {
      Engine.settings.pieceMoves[drag.name] = shiftMove(drag.from, p.x - drag.start.x, p.y - drag.start.y);
    }
    env.drawSoon(() => callbacks.piecesChanged?.(true));
    return true;
  };

  /** Lets go of a piece. True if one was being dragged. */
  const end = (): boolean => {
    if (!drag) return false;
    env.cancelDraw();
    const { moved, before } = drag;
    drag = null;
    showDragCursor(null);
    if (moved) {
      rememberPieceMoves(before);
      Engine.saveSettings();
      callbacks.piecesChanged?.();
    }
    return true;
  };

  /** A second finger landed: the piece goes back to where it was. */
  const cancel = (): boolean => {
    if (!drag) return false;
    env.cancelDraw();
    if (drag.moved) {
      Engine.settings.pieceMoves[drag.name] = drag.from;
      callbacks.piecesChanged?.();
    }
    drag = null;
    showDragCursor(null);
    return true;
  };

  return { downOnHandle, downOnPiece, move, end, cancel };
}
