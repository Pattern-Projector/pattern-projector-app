import { describe, it, expect } from "vitest";
import {
  NO_MOVE,
  applyMove,
  flipMove,
  invert,
  isNoMove,
  moveToSvg,
  movedQuad,
  multiply,
  pieceAt,
  readPieceMoves,
  shiftMove,
  turnMove,
  type PieceMove,
} from "./piece-moves";

const close = (a: { x: number; y: number }, x: number, y: number) => {
  expect(a.x).toBeCloseTo(x, 6);
  expect(a.y).toBeCloseTo(y, 6);
};

describe("piece moves", () => {
  it("shifts a point", () => {
    close(applyMove(shiftMove(NO_MOVE, 10, -5), { x: 1, y: 1 }), 11, -4);
  });

  it("turns clockwise on the pattern (y runs down) about a centre", () => {
    const m = turnMove(NO_MOVE, { x: 10, y: 10 }, 90);
    // Right of the centre goes to below it.
    close(applyMove(m, { x: 20, y: 10 }), 10, 20);
    close(applyMove(m, { x: 10, y: 10 }), 10, 10);
  });

  it("flips left to right across a vertical line through the centre", () => {
    const m = flipMove(NO_MOVE, { x: 10, y: 10 }, { x: 0, y: 1 });
    close(applyMove(m, { x: 14, y: 3 }), 6, 3);
  });

  it("flips across a slanted line", () => {
    const m = flipMove(NO_MOVE, { x: 0, y: 0 }, { x: 1, y: 1 });
    close(applyMove(m, { x: 2, y: 0 }), 0, 2);
  });

  it("adds each step to the ones before it", () => {
    let m: PieceMove = shiftMove(NO_MOVE, 100, 0);
    m = turnMove(m, { x: 100, y: 0 }, 90);
    close(applyMove(m, { x: 10, y: 0 }), 100, 10);
  });

  it("undoes a move with its inverse", () => {
    const m = turnMove(shiftMove(NO_MOVE, 7, 3), { x: 4, y: 4 }, 37);
    expect(isNoMove(multiply(invert(m), m))).toBe(true);
  });

  it("writes a move as SVG", () => {
    expect(moveToSvg(shiftMove(NO_MOVE, 3, 4))).toBe("matrix(1 0 0 1 3 4)");
  });

  it("moves a piece's box with it", () => {
    const q = movedQuad({ x: 0, y: 0, w: 10, h: 20 }, turnMove(NO_MOVE, { x: 5, y: 10 }, 90));
    close(q[0], 15, 5);
    close(q[2], -5, 15);
  });

  it("finds the smallest piece under a point", () => {
    const box = (name: string, x: number, y: number, w: number, h: number) => ({ name, quad: movedQuad({ x, y, w, h }, NO_MOVE) });
    const boxes = [box("Back", 0, 0, 100, 100), box("Pocket", 20, 20, 10, 10)];
    expect(pieceAt({ x: 25, y: 25 }, boxes)).toBe("Pocket");
    expect(pieceAt({ x: 80, y: 80 }, boxes)).toBe("Back");
    expect(pieceAt({ x: 200, y: 5 }, boxes)).toBeNull();
  });

  it("reads saved moves and leaves out what isn't one", () => {
    expect(
      readPieceMoves({ Front: [1, 0, 0, 1, 5, 5], Bad: [1, 2], Odd: "x", Same: [1, 0, 0, 1, 0, 0], Nan: [1, 0, 0, 1, null, 0] }),
    ).toEqual({ Front: [1, 0, 0, 1, 5, 5] });
    expect(readPieceMoves(null)).toEqual({});
    expect(readPieceMoves([1, 2, 3])).toEqual({});
  });
});
