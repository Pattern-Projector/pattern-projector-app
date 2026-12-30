import { describe, it, expect } from "vitest";
import { savedSvgStrokes, sizedPieces } from "./corpus-strokes";

/** A square in pattern units, `by` in from the edges of one 960 across, as the edit view saves it. */
const square = (by: number, dashes: string, style: string) => {
  const [a, b] = [by, 960 - by];
  const data = JSON.stringify({ styleGroupId: `path__000000__1__${style}__1__1` }).replaceAll('"', "&quot;");
  return `<path data-paper-data="${data}" d="M${a} ${a}L${b} ${a}L${b} ${b}L${a} ${b}Z" fill="none" stroke="#000000" stroke-width="1" stroke-dasharray="${dashes}"/>`;
};

describe("reading a pattern's sizes for the evals", () => {
  /** Far off, so the piece isn't taken for a frame round the drawing. */
  const far = square(0, "", "none").replace("M0 0L960 0L960 960L0 960Z", "M4000 0L4400 0L4400 400L4000 400Z");

  it("tells sizes apart by how long their dashes are, as the edit view does, when they're in one style group", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg">${square(0, "", "none")}${[4, 8, 16].map((dash, i) => square(20 * (i + 1), `${dash} ${dash}`, "ratio_1 1")).join("")}</svg>`;
    const read = savedSvgStrokes(svg);
    expect(read.dashed.size).toBe(2);
    const { sizeKeys, pieces, by } = sizedPieces(read);
    expect(by).toBe("style");
    expect(sizeKeys).toHaveLength(4);
    expect(pieces.map((p) => [p.outlines.length, p.missing.length])).toEqual([[4, 0]]);
    // What reads the lines knows which are dashed.
    expect(sizeKeys.filter((k) => read.dashed.get(k))).toHaveLength(3);
  });

  /** Sizes on a layer each, with a line `by` in from the edge for each of these. */
  const layers = (sizes: number[][]) =>
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">${sizes.map((by, i) => `<g inkscape:groupmode="layer" inkscape:label="Size ${8 + 2 * i}">${by.map((b) => square(b, "", "none")).join("")}</g>`).join("")}</svg>`;

  it("has a cut line and its stitching line as one piece, in every size", () => {
    const { pieces } = sizedPieces(savedSvgStrokes(layers([[40, 80], [20, 60], [0, 40]])));
    expect(pieces.map((p) => p.outlines.map((o) => Math.round(o.loop.bbox.minX / 0.75)))).toEqual([[0, 20, 40]]);
  });

  it("doesn't take the smallest size for a stitching line, when it's drawn like the largest", () => {
    const { pieces } = sizedPieces(savedSvgStrokes(layers([[40], [20], [0, 60]])));
    expect(pieces.map((p) => p.outlines.length)).toEqual([3, 1]);
    // Nor in a pattern with one size, where nothing says which it is.
    expect(sizedPieces(savedSvgStrokes(`<svg xmlns="http://www.w3.org/2000/svg">${square(0, "", "none")}${square(40, "", "none")}${far}</svg>`)).pieces).toHaveLength(3);
  });

  it("takes a line's colour and width from the group it's in, when the line has none of its own", () => {
    const bare = [4, 8, 16].map((dash, i) => square(20 * (i + 1), `${dash} ${dash}`, "ratio_1 1").replace(' stroke="#000000" stroke-width="1"', ""));
    const read = savedSvgStrokes(`<svg xmlns="http://www.w3.org/2000/svg"><g stroke="#ff0000" stroke-width="2">${bare.join("")}</g></svg>`);
    expect([...read.lookOf.values()].map((l) => [l.color, l.width])).toEqual(Array(3).fill(["#ff0000", 2]));
  });

  it("leaves a pattern in one line style as one size", () => {
    const { sizeKeys, pieces } = sizedPieces(savedSvgStrokes(`<svg xmlns="http://www.w3.org/2000/svg">${square(0, "", "none")}${far}</svg>`));
    expect(sizeKeys).toHaveLength(1);
    expect(pieces).toHaveLength(2);
  });
});
