import { describe, it, expect } from "vitest";
import { sizeOutlines } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

const KEYS = ["size 8", "size 10"];
type Shape = [number, number][];
/** A front with a slanted shoulder, and a sleeve. */
const FRONT: Shape = [[0, 0], [1200, 300], [1400, 2400], [0, 2400]];
const SLEEVE: Shape = [[0, 900], [600, 0], [1300, 900], [1000, 1800], [200, 1800]];
const BAND: Shape = [[0, 0], [2000, 0], [2000, 400], [0, 400]];
const BLOCK: Shape = [[0, 0], [1500, 0], [1500, 900], [0, 900]];

/** A shape drawn in both sizes with its corner at x, y: the larger size is a little bigger all round. */
const drawn = (id: string, shape: Shape, x: number, y: number, scale = 1): Stroke[] =>
  KEYS.map((styleKey, i) => {
    const points: Point2D[] = shape.map(([px, py]) => ({ x: x + px * scale * (1 + 0.05 * i), y: y + py * scale * (1 + 0.05 * i) }));
    return { id: `${id} ${styleKey}`, styleKey, polylines: [{ points, closed: true }] };
  });
/** Which shapes come out as pieces. */
const found = (strokes: Stroke[]) => sizeOutlines(strokes, KEYS).pieces.map((p) => p.outlines[0].loop.strokeIds[0].split(" ")[0]).sort();

describe("a small picture of the pattern printed beside it", () => {
  const pattern = [...drawn("front", FRONT, 0, 1000), ...drawn("sleeve", SLEEVE, 2000, 1000)];

  it("isn't taken for pieces", () => {
    const picture = [...drawn("tinyFront", FRONT, 0, 0, 0.12), ...drawn("tinySleeve", SLEEVE, 250, 0, 0.12)];
    expect(found([...pattern, ...picture])).toEqual(["front", "sleeve"]);
  });

  it("isn't seen in one small piece that's the shape of a bigger one", () => {
    expect(found([...pattern, ...drawn("tab", FRONT, 0, 0, 0.12)])).toEqual(["front", "sleeve", "tab"]);
  });

  it("isn't taken for pieces at half size, laid out as they are", () => {
    const picture = [...drawn("halfFront", FRONT, 0, -2000, 0.5), ...drawn("halfSleeve", SLEEVE, 1000, -2000, 0.5)];
    expect(found([...pattern, ...picture])).toEqual(["front", "sleeve"]);
  });

  it("isn't seen in half-size pieces laid out another way, like a doll's", () => {
    const doll = [...drawn("dollFront", FRONT, 1000, -2000, 0.5), ...drawn("dollSleeve", SLEEVE, 0, -2000, 0.5)];
    expect(found([...pattern, ...doll])).toEqual(["dollFront", "dollSleeve", "front", "sleeve"]);
  });

  it("isn't seen in small pieces that are copies at different scales", () => {
    const small = [...drawn("tab", FRONT, 0, 0, 0.12), ...drawn("loop", SLEEVE, 400, 0, 0.2)];
    expect(found([...pattern, ...small])).toEqual(["front", "loop", "sleeve", "tab"]);
  });

  it("isn't seen in small rectangles, which can match bigger ones by chance", () => {
    const strokes = [...drawn("band", BAND, 0, 1000), ...drawn("block", BLOCK, 0, 2000), ...drawn("tab", BAND, 0, 0, 0.12), ...drawn("patch", BLOCK, 400, 0, 0.12)];
    expect(found(strokes)).toEqual(["band", "block", "patch", "tab"]);
  });
});
