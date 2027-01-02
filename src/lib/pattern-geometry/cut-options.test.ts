import fs from "node:fs";
import { describe, it, expect } from "vitest";
import { endsApart, seamEndsOn } from "./cut-match";
import { findCutOptions, groupCutOptions, otherSide, trimOutline, type CutOption } from "./cut-options";
import { pdfPages, readStrokes } from "./corpus-strokes";
import { detectGrainlineForPiece } from "./annotations";
import { detectPieces, guessCutStyles } from "./pieces";
import { polygonArea, selfCrosses } from "./polygon";
import { sizeOutlines } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

const IN = 72;
const pt = ([x, y]: number[]): Point2D => ({ x: x * IN, y: y * IN });
/** Lines drawn in one style, in inches. */
const lines = (...runs: number[][][]): Stroke[] =>
  runs.map((r, i) => ({ id: `${i}`, styleKey: "cut", polylines: [{ points: r.map(pt), closed: false }] }));

/** A piece 10 in wide and 40 in long, waist at the top. */
const LEG = [[0, 0], [10, 0], [10, 40], [0, 40]].map(pt);
const across = (y: number) => [[0, y], [10, y]];
const find = (strokes: Stroke[], outline = LEG, skip?: Set<string>) => findCutOptions(strokes, outline, ["cut"], { unitsPerInch: IN, skip });
const groups = (options: ReturnType<typeof find>, outline = LEG) => groupCutOptions(options, outline, IN);
const inches = (outline: Point2D[]) => polygonArea(outline) / (IN * IN);
/** What's left with one line chosen, in square inches. */
const left = (o: ReturnType<typeof find>[number], outline = LEG) => Math.round(inches(trimOutline(outline, [o])));
const byLine = (options: ReturnType<typeof find>, id: string) => options.find((o) => o.strokeIds.includes(id))!;

describe("the lines a piece can be cut on", () => {
  it("finds a waist and a leg line as separate choices, and trims to both", () => {
    const found = find(lines(across(2), across(35)));
    expect(found).toHaveLength(2);
    expect(groups(found)).toHaveLength(2);
    const both = trimOutline(LEG, found);
    expect(inches(both)).toBeCloseTo(330, 0);
    expect(selfCrosses(both)).toBe(false);
  });

  it("groups lines that meet at one corner of the outline, without joining them there", () => {
    const found = find(lines([[0, 30], [5, 34], [10, 40]], [[0, 25], [5, 30], [10, 40]], [[0, 20], [5, 26], [10, 40]]));
    expect(found.map((o) => o.strokeIds)).toEqual(expect.arrayContaining([["0"], ["1"], ["2"]]));
    expect(found).toHaveLength(3);
    expect(groups(found)).toHaveLength(1);
  });

  it("joins a line drawn as two that meet at a bend", () => {
    const found = find(lines([[0, 30], [4, 33]], [[10, 34], [4, 33]]));
    expect(found).toHaveLength(1);
    expect(found[0].strokeIds.sort()).toEqual(["0", "1"]);
  });

  it("takes a line drawn another way than the outline, and says so", () => {
    expect(find([...lines(across(20)), { ...lines(across(30))[0], id: "thin", styleKey: "thin" }]).map((o) => o.asOutline).sort()).toEqual([false, true]);
  });

  it("takes a line that runs on a little past the outline, but not a grid's or a page's", () => {
    expect(find(lines([[-1, 30], [11, 30]])).map((o) => left(o))).toEqual([300]);
    expect(find(lines([[-5, 30], [15, 30]]))).toEqual([]);
  });

  it("goes on past a mark that touches the line", () => {
    const [o] = find(lines([[0, 30], [5, 30]], [[5, 30], [5, 31]], [[5, 30], [10, 30]]));
    expect(o.strokeIds.sort()).toEqual(["0", "2"]);
  });

  it("takes a line drawn twice once", () => {
    expect(find(lines(across(30), across(30)))).toHaveLength(1);
  });

  it("finds a line that runs along the outline before going across", () => {
    const [o] = find(lines([[0, 10], [0, 30], [10, 30], [10, 38]]));
    expect(left(o)).toBe(300);
  });

  it("reaches the outline from just short of it, but not from further", () => {
    const [o] = find(lines([[0.1, 30], [9.9, 30]]));
    expect(left(o)).toBe(300);
    expect(find(lines([[1, 30], [10, 30]]))).toEqual([]);
  });

  it("carries a line on to the outline past its last bit, drawn on its own and very short", () => {
    const [option, ...rest] = find(lines([[0.14, 30], [10, 30]], [[0, 30], [0.11, 30]]));
    expect(rest).toHaveLength(0);
    expect(left(option)).toBe(300);
  });

  it("carries a line drawn like the outline on to it from half an inch away, but not one drawn another way", () => {
    const short = lines([[0.5, 30], [10, 30]]);
    expect(find(short).map((o) => left(o))).toEqual([300]);
    expect(find([{ ...short[0], styleKey: "thin" }])).toEqual([]);
  });

  /** A cropped hem in dashes, going up the side round a corner: from the right edge to 6 in in, then up to the left edge. */
  const croppedHem = (gap: number) =>
    lines([[10, 30], [3, 30]], [[3 - gap, 30], [2.9 - gap, 29.98], [2.86 - gap, 29.94]], [[2.84 - gap, 29.92 - gap], [0, 24]]);

  it("joins a line drawn as separate dashes, round a corner", () => {
    for (const gap of [0.03, 0.09, 0.18]) {
      const found = find(croppedHem(gap));
      expect(found.map((o) => o.strokeIds.sort())).toEqual([["0", "1", "2"]]);
      expect(found[0].points.some((p) => Math.abs(p.y - 24 * IN) < 1)).toBe(true);
    }
  });

  it("keeps lines that are whole as they are, with others drawn close beside them", () => {
    const found = find(lines(across(30), across(30.15), [[0, 30.3], [4, 30.3]], [[4.1, 30.3], [10, 30.3]]));
    expect(found.map((o) => o.strokeIds.sort())).toEqual(expect.arrayContaining([["0"], ["1"], ["2", "3"]]));
    expect(found).toHaveLength(3);
  });

  it("doesn't join a dash to one beside it or back the way it came", () => {
    expect(find(lines([[0, 30], [5, 30]], [[4.9, 30.15], [1, 31]]))).toEqual([]);
  });

  it("leaves out a grid drawn page by page", () => {
    expect(find(lines([[-6.8, 30], [0.2, 30]], [[0.2, 30], [7.2, 30]], [[7.2, 30], [14.2, 30]]))).toEqual([]);
    expect(find(lines([[0, 30], [10, 30]], [[-7, 30], [-1, 30]]))).toEqual([]);
  });

  it("leaves out darts, however they're drawn", () => {
    expect(find(lines([[4, 0], [5, 5], [6, 0]]))).toEqual([]);
    expect(find(lines([[4, 0], [5, 5]], [[6, 0], [5, 5]]))).toEqual([]);
  });

  it("leaves out a line along the hem, a notch, a pocket inside and lines to skip", () => {
    expect(find(lines([[0, 39.8], [10, 39.8]]))).toEqual([]);
    expect(find(lines([[0, 20], [0.3, 20.2], [0, 20.4]]))).toEqual([]);
    expect(find([{ id: "p", styleKey: "cut", polylines: [{ points: [[2, 5], [8, 5], [8, 12], [2, 12]].map(pt), closed: true }] }])).toEqual([]);
    expect(find(lines(across(30)), LEG, new Set(["0"]))).toEqual([]);
  });

  it("leaves out a fold bracket, which has both ends on one edge", () => {
    expect(find(lines([[0, 10], [0.6, 10], [0.6, 30], [0, 30]]))).toEqual([]);
  });

  it("cuts off the smaller part of a line on its own, until its side is swapped", () => {
    const [o] = find(lines(across(17)));
    expect(left(o)).toBe(230);
    expect(left(otherSide(o, LEG))).toBe(170);
    expect(left(otherSide(otherSide(o, LEG), LEG))).toBe(230);
  });

  it("cuts shorts off at the leg when they're above the middle, as the capri line beside them does", () => {
    const found = find(lines(across(17), across(29)));
    expect(left(byLine(found, "0"))).toBe(170);
    expect(left(byLine(found, "1"))).toBe(290);
    expect(groups(found)).toHaveLength(1);
  });

  it("keeps a waist line apart from the shorts and capri lines", () => {
    const found = find(lines(across(1), across(17), across(29)));
    expect(left(byLine(found, "0"))).toBe(390);
    expect(left(byLine(found, "1"))).toBe(170);
    expect(groups(found).map((g) => g.length).sort()).toEqual([1, 2]);
  });

  it("works whichever way round the outline goes, and wherever it starts", () => {
    for (const outline of [[...LEG].reverse(), [...LEG.slice(2), ...LEG.slice(0, 2)], [...LEG.slice(1), LEG[0]]]) {
      const found = find(lines(across(2), across(17), across(29)), outline);
      expect(left(byLine(found, "1"), outline)).toBe(170);
      expect(Math.round(inches(trimOutline(outline, [byLine(found, "0"), byLine(found, "1")])))).toBe(150);
    }
  });
});

const RAINE = "corpus/raine-emery.pdf";

describe.runIf(fs.existsSync(RAINE))("the Raine Emery dress", () => {
  it("has the shorter length on its hem extension in every size, though it's drawn once and thinner", async () => {
    const { strokes, dashed } = readStrokes(await pdfPages(RAINE));
    const styles = [...dashed].map(([key, d]) => ({ key, dashed: d }));
    const { styleKeys } = guessCutStyles(strokes, styles, undefined, true);
    expect(styleKeys).toHaveLength(5);
    const extension = sizeOutlines(strokes, styleKeys).pieces.find((p) => p.outlines.length === 5 && Math.round(p.outlines[0].loop.bbox.minX) === 179)!;
    for (const { size, loop } of extension.outlines) {
      const own = strokes.filter((s) => s.styleKey === styleKeys[size] || !styleKeys.includes(s.styleKey));
      const found = findCutOptions(own, loop.points, loop.styleKeys, { unitsPerInch: IN });
      // The other is where it joins the front.
      expect(found.map((o) => Math.round(o.share * 100)).sort((a, b) => a - b)).toEqual([4, 33]);
    }
  }, 60000);
});

const OLIVIA = "corpus/Olivia-Knickers-Panties-Brief-Projector-Compatible-Pattern-A0.pdf";

/** The corpus isn't in the repo: this runs where there is one. */
describe.runIf(fs.existsSync(OLIVIA))("the Olivia knickers", () => {
  it("has a waist line and its leg lines on the front and back, and nothing on the other pieces", async () => {
    const { strokes, dashed } = readStrokes(await pdfPages(OLIVIA));
    const styles = [...dashed].map(([key, d]) => ({ key, dashed: d }));
    const { pieces } = detectPieces(strokes, guessCutStyles(strokes, styles).styleKeys, undefined, styles);
    const sizes: number[][] = [];
    const cutOn: { found: CutOption[]; outline: Point2D[] }[] = [];
    for (const piece of pieces.filter((p) => !p.parentId)) {
      const { boundary } = piece;
      const grainline = detectGrainlineForPiece(piece, strokes, [], new Set(boundary.strokeIds));
      const found = findCutOptions(strokes, boundary.points, boundary.styleKeys, { unitsPerInch: IN, skip: new Set(grainline ? [grainline.strokeId] : []) });
      if (found.length === 0) continue;
      const each = groupCutOptions(found, boundary.points, IN);
      sizes.push(each.map((g) => g.length).sort());
      cutOn.push({ found, outline: boundary.points });
      for (const a of each[0]) {
        for (const b of each[1]) {
          const trimmed = trimOutline(boundary.points, [found[a], found[b]]);
          expect(selfCrosses(trimmed)).toBe(false);
          expect(polygonArea(trimmed) / boundary.area).toBeCloseTo(1 - found[a].share - found[b].share, 2);
        }
      }
    }
    expect(sizes.sort()).toEqual([[1, 3], [1, 5]]);
    // The front's waist and lowest leg match one line on the back. Its other two legs match two each.
    const [front, back] = cutOn.sort((a, b) => a.found.length - b.found.length).map(({ found, outline }) => found.map(seamEndsOn(outline, strokes, IN)));
    expect(front.map((f) => back.filter((b) => endsApart(f, b) !== null).length).sort()).toEqual([1, 1, 2, 2]);
  }, 60000);
});
