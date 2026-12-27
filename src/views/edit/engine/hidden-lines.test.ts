import { describe, it, expect } from "vitest";
import { prepareSvgForPaperImport } from "./io";

/** A drawing with a clip showing only its left half, and another round a box at its top left. */
const drawing = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400" viewBox="0 0 800 400"><defs>
    <clipPath id="left"><path d="M0 0H400V400H0Z"/></clipPath>
    <clipPath id="corner"><rect x="0" y="0" width="100" height="100"/></clipPath>
    <clipPath id="round"><circle cx="50" cy="50" r="50"/></clipPath>
    <clipPath id="moved" transform="translate(400 0)"><rect x="0" y="0" width="100" height="100"/></clipPath>
  </defs>${body}</svg>`;
const linesLeft = (body: string, cleanUp = true) => {
  const doc = new DOMParser().parseFromString(prepareSvgForPaperImport(drawing(body), [], { cleanUp }).svg, "image/svg+xml");
  return Array.from(doc.querySelectorAll("path"), (p) => p.id);
};
const line = (id: string, d: string, more = "") => `<path id="${id}" d="${d}" fill="none" stroke="#a0e" stroke-width="2" ${more}/>`;
const clipped = (clip: string, body: string, more = "") => `<g clip-path="url(#${clip})" ${more}>${body}</g>`;

describe("lines a pattern's clips hide", () => {
  it("leaves out a hidden copy of a line, and keeps the one that shows", () => {
    expect(linesLeft(clipped("left", line("shows", "M50 50V300") + line("hidden", "M500 50V300")))).toEqual(["shows"]);
  });

  it("keeps the whole of a line that's partly hidden", () => {
    expect(linesLeft(clipped("left", line("across", "M300 50H600")))).toEqual(["across"]);
  });

  it("draws a line once when it shows on one page and is hidden on the next", () => {
    expect(linesLeft(clipped("left", line("shows", "M10 10H90")) + clipped("corner", line("hidden", "M10 200H90")) + clipped("left", line("again", "M10 200H90")))).toEqual(["shows", "again"]);
  });

  it("keeps lines with no clip, wherever they are", () => {
    expect(linesLeft(line("off", "M900 50H950"))).toEqual(["off"]);
  });

  it("goes by every clip a line's in", () => {
    const inner = clipped("corner", line("shows", "M10 10H90") + line("hidden", "M10 200H90"));
    expect(linesLeft(clipped("left", inner))).toEqual(["shows"]);
  });

  it("goes by where the line and its clip end up", () => {
    // Moved with its clip, a line shows; moved inside it, it's off the edge.
    expect(linesLeft(clipped("left", line("shows", "M50 50H90"), `transform="translate(400 0)"`))).toEqual(["shows"]);
    expect(linesLeft(clipped("left", line("hidden", "M50 50H90", `transform="translate(400 0)"`)))).toEqual([]);
  });

  it("keeps a line beside the edge that's wide enough to show", () => {
    expect(linesLeft(clipped("left", line("edge", "M401 50V300")))).toEqual(["edge"]);
  });

  it("keeps lines it can't be sure of", () => {
    // An arc can reach past its ends, and these clips aren't measured.
    expect(linesLeft(clipped("left", line("arc", "M410 50A100 100 0 0 0 410 250")))).toEqual(["arc"]);
    expect(linesLeft(clipped("round", line("round", "M500 50V300")))).toEqual(["round"]);
    expect(linesLeft(clipped("moved", line("moved", "M420 10V90")))).toEqual(["moved"]);
    expect(linesLeft(clipped("missing", line("missing", "M500 50V300")))).toEqual(["missing"]);
  });

  it("leaves everything as it is when the drawing isn't being tidied", () => {
    expect(linesLeft(clipped("left", line("hidden", "M500 50V300")), false)).toEqual(["hidden"]);
  });
});
