/**
 * Keeps a stylus from swamping the page. An Apple Pencil reports where it is up to 240 times a
 * second (a finger about 60), and again whenever only its pressure or tilt changes. Drawing for
 * each one falls further and further behind, so the pen's moves are followed once a frame, for
 * where it's got to. The browser already does this for a finger or a mouse: theirs go straight on.
 */
export function pacePenMoves(follow: (e: PointerEvent) => void) {
  let waiting: PointerEvent | null = null;
  let followed: PointerEvent | null = null;
  let frame = 0;

  const onFrame = () => {
    frame = 0;
    if (!waiting) return;
    // Asked for before following, so the next move waits even if this one takes a while.
    frame = requestAnimationFrame(onFrame);
    followWaiting();
  };

  const followWaiting = () => {
    const e = waiting;
    waiting = null;
    if (!e) return;
    const stayedPut =
      followed?.pointerId === e.pointerId &&
      followed.clientX === e.clientX &&
      followed.clientY === e.clientY &&
      followed.shiftKey === e.shiftKey;
    if (stayedPut) return;
    followed = e;
    follow(e);
  };

  /** Forgets a move that's waiting. */
  const drop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    waiting = null;
    followed = null;
  };

  /** Follows a move that's waiting now: before the pen's lifted, or anything else is pressed. */
  const flush = () => {
    followWaiting();
    drop();
  };

  const move = (e: PointerEvent) => {
    if (e.pointerType !== "pen") {
      follow(e);
      return;
    }
    waiting = e;
    if (frame) return;
    frame = requestAnimationFrame(onFrame);
    followWaiting();
  };

  return { move, flush, drop };
}
