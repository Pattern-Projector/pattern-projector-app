import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import paper from "paper";
import type { ToolContext } from "../drag";
import { frameDrag } from "./frame-drag";

describe("a drag that works an alteration out again", () => {
  let now = 0;
  let frames: FrameRequestCallback[] = [];
  /** How long each full move takes (ms). */
  let cost = 0;
  const ctx = {
    deps: { renderDrawings: vi.fn(), refreshToolbar: vi.fn() },
    magnifier: { updateMagnifier: vi.fn(), hideMagnifier: vi.fn() },
    redraw: vi.fn(),
  } as unknown as ToolContext;
  const follow = vi.fn(() => void (now += cost));
  const moveMark = vi.fn(() => true);
  const e = {} as PointerEvent;
  const at = (x: number) => new paper.Point(x, 0);
  const runFrame = () => {
    const due = frames;
    frames = [];
    due.forEach((f) => f(now));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    frames = [];
    follow.mockClear();
    moveMark.mockClear();
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal("cancelAnimationFrame", () => (frames = []));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const moves = (drag: ReturnType<typeof frameDrag>, ...xs: number[]) => {
    for (const x of xs) {
      drag.move(e, at(x));
      runFrame();
    }
  };

  it("follows every frame in full while it keeps up", () => {
    cost = 10;
    moves(frameDrag(ctx, follow, { moveMark }), 1, 2, 3, 4);
    expect(follow).toHaveBeenCalledTimes(4);
    expect(moveMark).not.toHaveBeenCalled();
  });

  it("moves just the mark once that's too slow, and works it out when the pointer rests and when it's let go", () => {
    cost = 400;
    const drop = vi.fn();
    const drag = frameDrag(ctx, follow, { moveMark, drop });
    moves(drag, 1, 2, 3, 4);
    expect(follow).toHaveBeenCalledTimes(1);
    expect(moveMark).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(200);
    expect(follow).toHaveBeenLastCalledWith(at(4));
    moves(drag, 5, 6);
    drag.end(e, at(6), false);
    expect(follow).toHaveBeenLastCalledWith(at(6));
    expect(drop).toHaveBeenCalledOnce();
    const calls = follow.mock.calls.length;
    vi.advanceTimersByTime(1000);
    expect(follow).toHaveBeenCalledTimes(calls);
  });

  it("follows in full however slow it is when there's no mark to move", () => {
    cost = 400;
    moves(frameDrag(ctx, follow, { moveMark: () => false }), 1, 2, 3);
    expect(follow).toHaveBeenCalledTimes(3);
  });
});
