import { describe, it, expect } from "vitest";
import { sizeMarks, sizeOutlines } from "./size-outlines";
import type { Point2D, Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const line = (id: string, pts: Point2D[], styleKey: string): Stroke => ({ id, styleKey, polylines: [{ points: pts, closed: false }] });
/** A closed square (in points) with its top left at x, y. */
const square = (id: string, styleKey: string, x: number, y: number, side: number): Stroke =>
  line(id, [P(x, y), P(x + side, y), P(x + side, y + side), P(x, y + side), P(x, y)], styleKey);

const KEYS = ["size 8", "size 10", "size 12"];

describe("sizeOutlines", () => {
  it("finds each size's outline of a piece, largest first", () => {
    const strokes = [square("a", "size 8", 20, 20, 300), square("b", "size 10", 10, 10, 320), square("c", "size 12", 0, 0, 340)];
    const { pieces } = sizeOutlines(strokes, KEYS);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].outlines.map((o) => o.size)).toEqual([2, 1, 0]);
    expect(pieces[0].outlines.every((o) => !o.shared)).toBe(true);
    expect(pieces[0].missing).toEqual([]);
  });

  it("keeps pieces apart, each with its own sizes", () => {
    const strokes = [
      square("a", "size 8", 20, 20, 300),
      square("b", "size 10", 10, 10, 320),
      square("c", "size 8", 820, 20, 200),
      square("d", "size 10", 810, 10, 220),
    ];
    const { pieces } = sizeOutlines(strokes, KEYS.slice(0, 2));
    expect(pieces).toHaveLength(2);
    expect(pieces.map((p) => p.outlines.map((o) => o.size))).toEqual([[1, 0], [1, 0]]);
  });

  it("keeps a piece's sizes together when they get wider as they get shorter, all about as big", () => {
    const box = (id: string, styleKey: string, w: number, h: number) => line(id, [P(700 - w, 1000 - h), P(700, 1000 - h), P(700, 1000), P(700 - w, 1000), P(700 - w, 1000 - h)], styleKey);
    // The largest by area is the middle size, then the narrow one: the wide one is only like the middle one.
    const { pieces } = sizeOutlines([box("a", "size 8", 500, 1000), box("b", "size 10", 600, 850), box("c", "size 12", 680, 720)], KEYS);
    expect(pieces.map((p) => p.outlines.map((o) => o.size))).toEqual([[1, 0, 2]]);
  });

  it("closes a size with a line all the sizes share, and says so", () => {
    // The smaller size is open all down its left edge, which is drawn once in a style of its own.
    const small = line("small", [P(0, 0), P(300, 0), P(300, 400), P(0, 400)], "size 8");
    const edge = line("edge", [P(0, 0), P(0, 400)], "shared");
    const big = line("big", [P(-12, -12), P(312, -12), P(312, 412), P(-12, 412), P(-12, -12)], "size 10");
    const { pieces } = sizeOutlines([small, big, edge], KEYS.slice(0, 2));
    expect(pieces).toHaveLength(1);
    expect(pieces[0].outlines.map((o) => [o.size, o.shared])).toEqual([
      [1, false],
      [0, true],
    ]);
  });

  it("says which sizes a piece has no outline for", () => {
    const strokes = [square("a", "size 8", 20, 20, 300), square("c", "size 12", 0, 0, 340)];
    const { pieces } = sizeOutlines(strokes, KEYS);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].outlines.map((o) => o.size)).toEqual([2, 0]);
    expect(pieces[0].missing).toEqual([1]);
  });

  it("counts an outline found twice once", () => {
    const strokes = [square("a", "size 8", 0, 0, 300), square("a2", "size 8", 0.5, 0.5, 300), square("b", "size 10", -10, -10, 320)];
    const { pieces } = sizeOutlines(strokes, KEYS.slice(0, 2));
    expect(pieces).toHaveLength(1);
    expect(pieces[0].outlines.map((o) => o.size)).toEqual([1, 0]);
  });

  it("gives the lines in the outlines, and not a small mark beside them", () => {
    const mark = line("mark", [P(150, 100), P(150, 110)], "size 8");
    const { outlineStrokeIds } = sizeOutlines([square("a", "size 8", 0, 0, 300), square("b", "size 10", -10, -10, 320), mark], KEYS.slice(0, 2));
    expect([...outlineStrokeIds].sort()).toEqual(["a", "b"]);
  });

  describe("with a lengthen line drawn in each size's style", () => {
    /** Two sizes of a piece 800 long with a lengthen line at 600, each open along the hem but for `hem` of it from the left. */
    const twoSizes = (hem: number) =>
      KEYS.slice(0, 2).flatMap((key, i) => {
        const w = 400 + i * 20;
        const side = line(`side${i}`, [P(0, 800), P(0, -i * 20), P(w, -i * 20), P(w, 800)], key);
        const lengthen = line(`lengthen${i}`, [P(0, 600), P(w, 600)], key);
        return hem > 0 ? [side, lengthen, line(`hem${i}`, [P(0, 800), P(w - hem, 800)], key)] : [side, lengthen];
      });
    const bottoms = (strokes: Stroke[]) => sizeOutlines(strokes, KEYS.slice(0, 2)).pieces.map((p) => p.outlines.map((o) => Math.round(o.loop.bbox.maxY)));

    it("follows the hem as it's drawn, where it bends", () => {
      const strokes = [...twoSizes(0), line("hem", [P(0, 800), P(200, 830), P(420, 800)], "shared")];
      for (const { loop } of sizeOutlines(strokes, KEYS.slice(0, 2)).pieces[0].outlines) expect(loop.bbox.maxY).toBeCloseTo(830);
    });

    it("carries on past it to a hem drawn once for every size", () => {
      const strokes = [...twoSizes(0), line("hem", [P(0, 800), P(420, 800)], "shared")];
      expect(bottoms(strokes)).toEqual([[800, 800]]);
      expect(sizeOutlines(strokes, KEYS.slice(0, 2)).pieces[0].outlines.every((o) => o.shared)).toBe(true);
    });

    it("carries on past it over a wide gap in the hem", () => {
      expect(bottoms(twoSizes(80))).toEqual([[800, 800]]);
    });

    it("stops at a line that ends the piece, with only a short line past it", () => {
      const strokes = KEYS.slice(0, 2).flatMap((key, i) => [square(`piece${i}`, key, -i * 10, -i * 10, 400 + i * 20), line(`tail${i}`, [P(0, 400 + i * 10), P(0, 430)], key)]);
      expect(bottoms(strokes)).toEqual([[410, 400]]);
    });

    it("keeps two pieces apart when a shared line joins them", () => {
      const strokes = KEYS.slice(0, 2).flatMap((key, i) => [
        square(`top${i}`, key, 0, 0, 300 + i * 10),
        square(`bottom${i}`, key, 0, 500, 300 + i * 10),
        line(`left${i}`, [P(0, 300 + i * 10), P(0, 400)], key),
        line(`right${i}`, [P(300 + i * 10, 300 + i * 10), P(300 + i * 10, 400)], key),
      ]);
      expect(sizeOutlines([...strokes, line("edge", [P(0, 300), P(0, 500)], "shared")], KEYS.slice(0, 2)).pieces).toHaveLength(2);
    });
  });
});

describe("an outline with a gap in it filled by another size's line", () => {
  // Size 8 stops partway up its left edge, and size 10's line runs along there and on past both ends.
  const own = line("own", [P(0, 0), P(300, 0), P(300, 400), P(0, 400), P(0, 300)], "size 8");
  const theirs = line("theirs", [P(0, -900), P(0, 900)], "size 10");
  const linesOf = (strokes: Stroke[], keys: string[], size: number) => sizeOutlines(strokes, keys).pieces.flatMap((p) => p.outlines.filter((o) => o.size === size)).map((o) => ({ ids: [...o.loop.strokeIds].sort(), area: Math.round(o.loop.area) }));

  it("keeps its shape, but doesn't say the line is its own: cleaning up would take it from the other size", () => {
    expect(linesOf([own, theirs], KEYS.slice(0, 2), 0)).toEqual([{ ids: ["own"], area: 300 * 400 }]);
    // Nor when the other size closes elsewhere.
    expect(linesOf([own, theirs, square("elsewhere", "size 10", 2000, 0, 300)], KEYS.slice(0, 2), 0)).toEqual([{ ids: ["own"], area: 300 * 400 }]);
  });

  it("has the line when the other size's outline does too, or when it's drawn for every size", () => {
    const rest = line("rest", [P(0, 900), P(-400, 900), P(-400, -900), P(0, -900)], "size 10");
    expect(linesOf([own, theirs, rest], KEYS.slice(0, 2), 0)).toEqual([{ ids: ["own", "theirs"], area: 300 * 400 }]);
    const shared = { ...theirs, styleKey: "other" };
    expect(linesOf([own, shared, square("elsewhere", "size 10", 2000, 0, 300)], KEYS.slice(0, 2), 0)).toEqual([{ ids: ["own", "theirs"], area: 300 * 400 }]);
  });
});

describe("sizeMarks", () => {
  const notch = (id: string, styleKey: string, x: number) => line(id, [P(x, 0), P(x + 6, 12), P(x + 12, 0)], styleKey);
  const sizesOf = (strokes: Stroke[]) => sizeMarks(strokes, { pieces: [], outlineStrokeIds: new Set() }, KEYS).map((m) => m.size);

  it("gives each size the marks in its own line, and every size the rest", () => {
    expect(sizesOf([notch("a", "size 8", 0), notch("b", "size 10", 50), notch("c", "other", 100)])).toEqual([0, 1, -1]);
  });

  it("gives every size the marks in the one solid size's line, when the others are dashed", () => {
    const strokes = [notch("a", "size 8", 0), notch("b", "size 8", 50), square("c", "size 10", 100, 0, 40), square("d", "size 12", 200, 0, 40)];
    expect(sizeMarks(strokes, { pieces: [], outlineStrokeIds: new Set(["c", "d"]) }, KEYS, (s) => s.styleKey === "size 8").map((m) => m.size)).toEqual([-1, -1]);
    // A scrap of the solid size's own line isn't one of theirs.
    expect(sizeMarks([...strokes, line("e", [P(80, 0), P(83, 3)], "size 8")], { pieces: [], outlineStrokeIds: new Set(["c", "d"]) }, KEYS, (s) => s.styleKey === "size 8").map((m) => m.size)).toEqual([-1, -1, 0]);
    // With every size solid, each would have its own.
    expect(sizeMarks(strokes, { pieces: [], outlineStrokeIds: new Set(["c", "d"]) }, KEYS).map((m) => m.size)).toEqual([0, 0]);
  });

  it("leaves out the corners of an outline drawn on their own", () => {
    const strokes = [square("a", "size 8", 0, 0, 300), line("corner", [P(294, 0), P(300, 0), P(300, 6)], "size 8"), line("n", [P(100, 0), P(100, 12)], "size 8")];
    expect(sizeMarks(strokes, sizeOutlines(strokes, KEYS.slice(0, 1)), KEYS).map((m) => m.id)).toEqual(["n"]);
  });
});
