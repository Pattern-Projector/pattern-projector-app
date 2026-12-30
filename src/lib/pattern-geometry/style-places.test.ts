import { describe, it, expect } from "vitest";
import { stylesByPlace, type PlacedLine } from "./style-places";

const SOLID = /^(grey|black)/;
/** The outlines of a square piece in these styles, smallest first, each a little bigger than the last. Their ids are the piece's and their place in it. */
const piece = (name: string, styles: string[], x = 0): PlacedLine[] =>
  styles.map((style, i) => {
    const [from, to] = [-15 * i, 900 + 15 * i];
    return {
      id: `${name}${i}`,
      style,
      paint: "black 1",
      dashed: !SOLID.test(style),
      points: [{ x: x + from, y: from }, { x: x + to, y: from }, { x: x + to, y: to }, { x: x + from, y: to }],
      closed: true,
    };
  });
/** The styles of a piece's outlines, smallest first, by where they are. */
const stylesOf = (lines: PlacedLine[], name: string) => {
  const { lines: found } = stylesByPlace(lines);
  return lines.filter((l) => l.id.startsWith(name)).map((l) => found.get(l.id) ?? l.style);
};

describe("two sizes in one style", () => {
  it("are told apart by the sizes beside them, and called the same in every piece", () => {
    const lines = [...piece("a", ["x", "s", "m", "l", "x", "xl"]), ...piece("b", ["x", "s", "m", "l", "x", "xl"], 3000)];
    const styles = ["x@1", "s", "m", "l", "x@2", "xl"];
    expect(stylesOf(lines, "a")).toEqual(styles);
    expect(stylesOf(lines, "b")).toEqual(styles);
    expect(stylesByPlace(lines).split).toEqual(new Map([["x", ["x@1", "x@2"]]]));
  });

  it("are left as one when they're the two sides of a narrow piece", () => {
    const strip = (style: string, i: number): PlacedLine[] =>
      [-1, 1].map((side) => ({ id: `${style}${side}`, style, paint: "black 1", dashed: true, closed: false, points: [{ x: 0, y: side * (20 + 15 * i) }, { x: 2000, y: side * (20 + 15 * i) }] }));
    expect(stylesByPlace(["s", "m", "l"].flatMap(strip)).lines).toEqual(new Map());
  });
});

describe("two sizes in one solid line", () => {
  /** A piece as `piece` draws it, with its left edge shared, so its sizes aren't as far apart all round. */
  const onFold = (name: string, styles: string[], x = 0) =>
    piece(name, styles, x).map((l, i) => ({ ...l, points: l.points.map((p) => ({ x: Math.max(p.x, x), y: p.y < 0 ? p.y : p.y + 25 * i })) }));

  it("are told apart when they're the smallest and the largest, and the first keeps its name", () => {
    const lines = [...onFold("a", ["black", "s", "m", "l", "black"]), ...onFold("b", ["black", "s", "m", "l", "black"], 3000), ...piece("once", ["black"], 6000)];
    expect(stylesOf(lines, "a")).toEqual(["black", "s", "m", "l", "black@2"]);
    expect(stylesOf(lines, "b")).toEqual(["black", "s", "m", "l", "black@2"]);
    // A piece drawn once stays in it.
    expect(stylesOf(lines, "once")).toEqual(["black"]);
  });

  it("are left as one when a line is always as far from the other, as a stitching line is", () => {
    expect(stylesByPlace(piece("a", ["black", "s", "m", "l", "black"])).split).toEqual(new Map());
  });

  it("are left as one when there are sizes on both sides of one", () => {
    expect(stylesByPlace(onFold("a", ["s", "black", "m", "l", "xl", "black"])).split).toEqual(new Map());
  });
});

describe("one size in two styles", () => {
  it("is found by having the same sizes beside it, in pieces of its own", () => {
    const lines = [...piece("a", ["s", "m", "l", "xl"]), ...piece("b", ["s", "m", "l", "xl"], 3000), ...piece("c", ["s", "other", "l", "xl"], 6000)];
    expect(stylesOf(lines, "c")).toEqual(["s", "m", "l", "xl"]);
  });

  it("isn't taken from sizes that are beside each other, or in another colour", () => {
    expect(stylesByPlace(piece("a", ["s", "m", "l", "xl", "xxl"])).lines).toEqual(new Map());
    const red = piece("c", ["s", "other", "l", "xl"], 6000).map((l) => (l.style === "other" ? { ...l, paint: "red 1" } : l));
    expect(stylesOf([...piece("a", ["s", "m", "l", "xl"]), ...red], "c")).toEqual(["s", "other", "l", "xl"]);
  });

  it("is found line by line when it's solid, as frames can be drawn like it", () => {
    const lines = [...piece("a", ["s", "m", "black"]), ...piece("b", ["s", "m", "black"], 3000), ...piece("c", ["s", "m", "black too"], 6000), ...piece("frame", ["black too"], 9000)];
    expect(stylesOf(lines, "c")).toEqual(["s", "m", "black"]);
    expect(stylesOf(lines, "frame")).toEqual(["black too"]);
  });
});
