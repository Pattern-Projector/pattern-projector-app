import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { pacePenMoves } from "./pen-moves";

describe("pacePenMoves", () => {
  let frames: Map<number, FrameRequestCallback>;
  const frame = () => {
    const due = [...frames.values()];
    frames.clear();
    due.forEach((f) => f(0));
  };
  const at = (x: number, pointerType = "pen") => new PointerEvent("pointermove", { clientX: x, clientY: 0, pointerId: 1, pointerType });
  const setup = () => {
    const seen: number[] = [];
    return { seen, moves: pacePenMoves((e) => seen.push(e.clientX)) };
  };

  beforeEach(() => {
    frames = new Map();
    let id = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => (frames.set(++id, f), id));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((i) => void frames.delete(i));
  });
  afterEach(() => vi.restoreAllMocks());

  it("follows the first move at once, then only the latest each frame", () => {
    const { seen, moves } = setup();
    [1, 2, 3].forEach((x) => moves.move(at(x)));
    expect(seen).toEqual([1]);
    frame();
    expect(seen).toEqual([1, 3]);
    [4, 5].forEach((x) => moves.move(at(x)));
    expect(seen).toEqual([1, 3]);
    frame();
    expect(seen).toEqual([1, 3, 5]);
  });

  it("follows every move of a finger or mouse", () => {
    const { seen, moves } = setup();
    [1, 2].forEach((x) => moves.move(at(x, "touch")));
    [3, 4].forEach((x) => moves.move(at(x, "mouse")));
    expect(seen).toEqual([1, 2, 3, 4]);
  });

  it("passes over a pen that hasn't moved (only its pressure or tilt changed)", () => {
    const { seen, moves } = setup();
    moves.move(at(1));
    moves.move(at(1));
    frame();
    frame();
    moves.move(at(1));
    expect(seen).toEqual([1]);
  });

  it("flush follows a move that's waiting, once; drop forgets it", () => {
    const { seen, moves } = setup();
    [1, 2].forEach((x) => moves.move(at(x)));
    moves.flush();
    frame();
    expect(seen).toEqual([1, 2]);
    [3, 4].forEach((x) => moves.move(at(x)));
    moves.drop();
    frame();
    expect(seen).toEqual([1, 2, 3]);
  });
});
