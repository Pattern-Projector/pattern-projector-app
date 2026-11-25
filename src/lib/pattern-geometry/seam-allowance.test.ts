import { describe, it, expect } from "vitest";
import { detectPieces } from "./pieces";
import { DEFAULT_SEAM_ALLOWANCE_OPTIONS, joinStitchLines } from "./seam-allowance";
import type { Point2D, Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const shape = (id: string, pts: Point2D[], styleKey = "cut"): Stroke => ({ id, styleKey, polylines: [{ points: pts, closed: true }] });
const box = (id: string, x: number, y: number, w: number, h: number, styleKey = "cut"): Stroke =>
  shape(id, [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)], styleKey);

/** 5/8 in, in points. */
const SA = 45;

function found(strokes: Stroke[]) {
  return joinStitchLines(detectPieces(strokes, ["cut"]).pieces, DEFAULT_SEAM_ALLOWANCE_OPTIONS);
}

describe("joinStitchLines", () => {
  it("joins a stitching line to the cut line around it, with no allowance on the fold", () => {
    // Cut on the fold along the left: the two lines run together there.
    const pieces = found([box("cut", 0, 0, 300 + SA, 400 + 2 * SA), box("stitch", 0, SA, 300, 400)]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].boundary.strokeIds).toEqual(["cut"]);
    expect(pieces[0].stitchLine?.strokeIds).toEqual(["stitch"]);
    expect(pieces[0].outlines).toHaveLength(2);
  });

  it("joins them when a dart is drawn only on the stitching line", () => {
    const stitch = shape("stitch", [P(SA, SA), P(150, SA), P(170, 200), P(190, SA), P(300 + SA, SA), P(300 + SA, 400 + SA), P(SA, 400 + SA)]);
    const pieces = found([box("cut", 0, 0, 300 + 2 * SA, 400 + 2 * SA), stitch]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].stitchLine?.strokeIds).toEqual(["stitch"]);
  });

  it("joins them on a narrow piece, where the allowance is much of it (a cuff)", () => {
    const pieces = found([box("cut", 0, 0, 144, 576), box("stitch", SA, SA, 144 - 2 * SA, 576 - 2 * SA)]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].stitchLine?.strokeIds).toEqual(["stitch"]);
  });

  it("leaves a pocket drawn inside a piece as its own piece", () => {
    const pieces = found([box("front", 0, 0, 400, 500), box("pocket", 100, 100, 150, 150)]);
    expect(pieces).toHaveLength(2);
    expect(pieces.every((p) => !p.stitchLine)).toBe(true);
    expect(pieces.find((p) => p.boundary.strokeIds[0] === "pocket")?.parentId).toBeDefined();
  });

  it("leaves sizes drawn in one line style as they are", () => {
    const pieces = found([box("l", 0, 0, 400, 500), box("m", 20, 20, 360, 460), box("s", 40, 40, 320, 420)]);
    expect(pieces).toHaveLength(3);
    expect(pieces.every((p) => !p.stitchLine)).toBe(true);
  });

  it("leaves two outlines drawn on top of each other as they are", () => {
    const pieces = found([box("a", 0, 0, 400, 500), box("b", 2, 2, 396, 496)]);
    expect(pieces.every((p) => !p.stitchLine)).toBe(true);
  });

  it("keeps what was inside the stitching line inside the joined piece", () => {
    const pieces = found([box("cut", 0, 0, 400 + 2 * SA, 500 + 2 * SA), box("stitch", SA, SA, 400, 500), box("pocket", 120, 120, 150, 150)]);
    expect(pieces).toHaveLength(2);
    const joined = pieces.find((p) => p.stitchLine)!;
    expect(pieces.find((p) => p !== joined)?.parentId).toBe(joined.id);
  });
});

describe("detectPieces nesting", () => {
  it("finds an outline inside another when its middle falls in a dart", () => {
    // A deep waist dart in both: the centre of either shape is in the dart.
    const outer = shape("outer", [P(0, 0), P(400, 0), P(400, 500), P(250, 500), P(200, 110), P(150, 500), P(0, 500)]);
    const inner = shape("inner", [P(40, 40), P(360, 40), P(360, 460), P(270, 460), P(200, 70), P(130, 460), P(40, 460)]);
    const { pieces } = detectPieces([outer, inner], ["cut"]);
    expect(pieces.find((p) => p.boundary.strokeIds[0] === "inner")?.parentId).toBe(pieces.find((p) => p.boundary.strokeIds[0] === "outer")!.id);
  });
});
