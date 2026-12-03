import { describe, it, expect } from "vitest";
import { findLinesLike } from "./similar-lines";
import type { Point2D, Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, pts: Point2D[], styleKey = "grain"): Stroke => ({ id, styleKey, polylines: [{ points: pts, closed: false }] });

const grainA = line("a", [P(0, 0), P(0, 200)]);
const grainB = line("b", [P(100, 0), P(130, 200)]);
const copyOfB = line("b2", [P(100, 0), P(130, 200)]);
const short = line("short", [P(300, 0), P(300, 20)]);
const bent = line("bent", [P(400, 0), P(450, 100), P(400, 200)]);
const joined = line("joined", [P(500, 0), P(500, 200)]);
const meetsJoined = line("x", [P(500, 200), P(560, 200)]);
const strokes = [grainA, grainB, copyOfB, short, bent, joined, meetsJoined];

describe("lines like the one picked", () => {
  it("picks it and the other straight lines that touch nothing, copies included", () => {
    expect(findLinesLike(strokes, "a")).toEqual(["a", "b", "b2"]);
  });

  it("picks nothing when the picked line isn't straight and alone", () => {
    expect(findLinesLike(strokes, "bent")).toEqual([]);
    expect(findLinesLike(strokes, "joined")).toEqual([]);
  });

  it("picks nothing for a line that isn't there", () => {
    expect(findLinesLike(strokes, "nope")).toEqual([]);
  });
});
