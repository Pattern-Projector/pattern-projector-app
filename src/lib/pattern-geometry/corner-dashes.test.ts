import { describe, it, expect } from "vitest";
import { dashedStyles, type DashedLine } from "./corner-dashes";

const PAINT = "black 1";
/** Gives each line's style, or the ones it could be when none is likelier. */
const cornerStyles = (lines: DashedLine[]) => {
  const styleOf = dashedStyles(lines);
  return (l: DashedLine) => {
    const { style, couldBe, isLikely } = styleOf(l);
    return couldBe && !isLikely ? couldBe : style;
  };
};
/** A line with its dashes this many times over. */
const line = (style: string, dashes: number[], times: number, paint = PAINT): DashedLine => ({
  style,
  paint,
  dashes,
  length: dashes.reduce((sum, n) => sum + n, 0) * (dashes.length % 2 ? 2 : 1) * times,
});
const stretched = (dashes: number[], by: number) => dashes.map((n) => n * by);

describe("the line a corner piece is part of", () => {
  const xl = line("xl", [2, 8, 8, 2, 8, 8], 40);
  const l = line("l", [2, 6, 6, 2], 40);
  const x1 = line("1x", [15, 5], 40);
  const styleOf = cornerStyles([xl, l, x1]);

  it("is the one whose dashes it has some of, in order", () => {
    expect(styleOf(line("corner", [8, 2, 8, 8], 1.2))).toBe("xl");
    expect(styleOf(line("corner", stretched([8, 2, 8, 8], 0.93), 1.2))).toBe("xl");
    // The same lengths, but dashes for gaps.
    expect(styleOf(line("corner", [2, 8, 2, 8], 1.2))).toBe("corner");
  });

  it("is told by how long the dashes are when another size's are in the same proportion", () => {
    // Its own style is 1X's, whose dashes are far longer.
    expect(styleOf(line("1x", [6, 2], 1.2))).toBe("l");
    expect(styleOf(line("1x", [14.5, 4.8], 1.2))).toBe("1x");
  });

  it("can have its dashes shrunk to fit a short edge, or stretched a lot less, when only one line fits", () => {
    expect(styleOf(line("corner", stretched([8, 2, 8, 8], 0.15), 1.2))).toBe("xl");
    expect(styleOf(line("corner", stretched([8, 2, 8, 8], 3), 1.2))).toBe("corner");
  });

  it("isn't found for a longer line, or one in another colour or width", () => {
    expect(styleOf(line("other", [8, 2, 8, 8], 3))).toBe("other");
    expect(styleOf(line("other", [8, 2, 8, 8], 1.2, "red 1"))).toBe("other");
  });

  it("isn't guessed when it fits two lines, or a size of its own", () => {
    const m = line("m", [4, 3], 40);
    const x4 = line("4x", [4, 8, 4, 3], 40);
    expect(cornerStyles([m, x4])(line("m", [4, 3], 1.2))).toBe("m");
    expect(cornerStyles([x4, line("5x", [4, 3, 9, 3], 40)])(line("corner", [4, 3], 1.2))).toEqual(["4x", "5x"]);
  });

  it("goes by dots, an odd list of dashes, and one padded with nothing", () => {
    const styleOfDots = cornerStyles([line("dots", [10, 4, 0, 4], 40), line("odd", [14, 4, 22], 40), line("padded", [30, 6, 1, 6, 0, 0], 40)]);
    expect(styleOfDots(line("corner", [0, 4], 1.2))).toBe("dots");
    expect(styleOfDots(line("corner", [22, 14, 4, 22], 1.1))).toBe("odd");
    expect(styleOfDots(line("corner", [1, 6], 1.2))).toBe("padded");
  });
});

describe("lines drawn in one style", () => {
  it("are of two sizes when one's dashes are clearly longer", () => {
    const lines = [line("a", [2, 2], 40), line("a", [5, 5], 40), line("a", [2, 2], 60)];
    const styleOf = dashedStyles(lines);
    const [first, second, third] = lines.map((l) => styleOf(l).style);
    expect(first).toBe(third);
    expect(second).not.toBe(first);
    // Its name is the same however the lines are listed.
    expect(dashedStyles([...lines].reverse())(lines[1]).style).toBe(second);
  });

  it("are of one size when their dashes are stretched a little to fit", () => {
    const styleOf = dashedStyles([line("a", [10, 5], 40), line("b", stretched([10, 5], 1.01), 40)]);
    expect(styleOf(line("b", stretched([10, 5], 1.01), 40)).style).toBe(styleOf(line("a", [10, 5], 40)).style);
  });

  it("have the same dashes when a list says them twice", () => {
    const styleOf = dashedStyles([line("once", [10, 5], 60), line("twice", [10, 5, 10, 5], 20)]);
    expect(styleOf(line("twice", [10, 5, 10, 5], 20)).style).toBe("once");
  });
});

it("says which styles a corner piece could be when it fits several", () => {
  const styleOf = dashedStyles([line("s", [4, 8, 4, 3], 40), line("m", [4, 3, 9, 3], 40)]);
  expect(styleOf(line("corner", [4, 3], 1.2)).couldBe?.toSorted()).toEqual(["m", "s"]);
});
