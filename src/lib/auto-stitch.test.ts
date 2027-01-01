import { describe, it, expect } from "vitest";
import { bestStitching, detectStitching, type EdgeCut, type PageOutline } from "@/lib/auto-stitch";

const W = 500, H = 700;

/** A repeatable random number, 0 to 1. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

interface Sheet {
  cols: number;
  rows: number;
  /** How far each page overlaps the next. */
  overlap?: number;
  /** How far inside its edges each page stops drawing. */
  inset?: number;
  seed?: number;
  /** The lines on the sheet, in place of lines drawn anywhere. */
  lines?: { x0: number; y0: number; x1: number; y1: number }[];
}

/**
 * The pages of a pattern cut into a grid, in reading order: straight lines drawn across the
 * whole sheet, and where each one runs off each page.
 */
function tiles({ cols, rows, overlap = 0, inset = 0, seed = 1, lines: drawn }: Sheet): PageOutline[] {
  const next = random(seed);
  const stepX = W - overlap, stepY = H - overlap;
  const sheetW = stepX * (cols - 1) + W, sheetH = stepY * (rows - 1) + H;
  const lines = drawn ?? Array.from({ length: 8 * cols * rows }, () => {
    const x = next() * sheetW, y = next() * sheetH, angle = next() * Math.PI, length = 300 + next() * 900;
    return { x0: x, y0: y, x1: x + Math.cos(angle) * length, y1: y + Math.sin(angle) * length };
  });
  const pages: PageOutline[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const left = col * stepX + inset, right = col * stepX + W - inset;
      const top = row * stepY + inset, bottom = row * stepY + H - inset;
      const cuts: EdgeCut[] = [];
      for (const l of lines) {
        const dx = l.x1 - l.x0, dy = l.y1 - l.y0;
        const angle = ((Math.atan2(dy, dx) % Math.PI) + Math.PI) % Math.PI;
        const crossing = (side: EdgeCut["side"], at: number, upright: boolean) => {
          const t = upright ? (at - l.x0) / dx : (at - l.y0) / dy;
          if (!(t > 0 && t < 1)) return;
          const x = l.x0 + dx * t, y = l.y0 + dy * t;
          if (upright ? y <= top || y >= bottom : x <= left || x >= right) return;
          cuts.push({ side, pos: upright ? y - row * stepY : x - col * stepX, inset, angle });
        };
        // Not at the sheet's own edges: nothing is drawn past them.
        if (col > 0) crossing("left", left, true);
        if (col < cols - 1) crossing("right", right, true);
        if (row > 0) crossing("top", top, false);
        if (row < rows - 1) crossing("bottom", bottom, false);
      }
      pages.push({ width: W, height: H, cuts, marks: [], textLength: 10, labels: [] });
    }
  }
  return pages;
}

const blank = (text = 0): PageOutline => ({ width: W, height: H, cuts: [], marks: [], textLength: text, labels: [] });

describe("detectStitching", () => {
  it("finds the columns of pages in reading order", () => {
    const guess = detectStitching(tiles({ cols: 3, rows: 2 }));
    expect(guess).toMatchObject({ pageRange: "1-6", lineCount: 3, lineDirection: "column", verticalAlignment: "top", horizontalMargin: 0, verticalMargin: 0 });
    expect(guess!.confidence).toBeGreaterThan(0.9);
  });

  it("leaves out pages of another size, and a cover of the same size", () => {
    const pages = [{ ...blank(2000), width: 612, height: 792 }, blank(800), ...tiles({ cols: 4, rows: 3 })];
    expect(detectStitching(pages)).toMatchObject({ pageRange: "3-14", lineCount: 4 });
  });

  it("keeps a first page with no lines when it fills the first place in the grid", () => {
    const pages = tiles({ cols: 3, rows: 3 });
    pages[0] = blank(600);
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-9", lineCount: 3 });
  });

  it("overlaps pages that stop drawing inside their edges", () => {
    expect(detectStitching(tiles({ cols: 3, rows: 3, overlap: 40, inset: 20 }))).toMatchObject({ lineCount: 3, horizontalMargin: 40, verticalMargin: 40 });
  });

  it("overlaps pages that repeat a strip of the pattern", () => {
    expect(detectStitching(tiles({ cols: 4, rows: 3, overlap: 36 }))).toMatchObject({ pageRange: "1-12", lineCount: 4, horizontalMargin: 36, verticalMargin: 36 });
  });

  it("isn't misled by sizes spaced so that they meet the next size's lines without the overlap", () => {
    const overlap = 57, slope = 0.3;
    // Where the first two pages meet, each size is as far below the last as it drops over the overlap.
    const shoulders = Array.from({ length: 7 }, (_, i) => ({ x0: 300, y0: 200 + i * overlap * slope, x1: 640, y1: 200 + i * overlap * slope + 340 * slope }));
    // A few hems slope gently, and the sides run square to the pages' tops and bottoms.
    const hems = Array.from({ length: 3 }, (_, i) => ({ x0: 520, y0: 900 + i * 40, x1: 1300, y1: 900 + i * 40 + 780 * 0.12 }));
    const sides = Array.from({ length: 6 }, (_, i) => ({ x0: 120 + i * 37, y0: 300, x1: 120 + i * 37, y1: 1200 }));
    const pages = tiles({ cols: 3, rows: 2, overlap, lines: [...shoulders, ...hems, ...sides] });
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-6", lineCount: 3, horizontalMargin: overlap, verticalMargin: overlap });
  });

  it("finds rows that run from the bottom up", () => {
    const pages = tiles({ cols: 3, rows: 3 });
    const bottomUp = [...pages.slice(6), ...pages.slice(3, 6), ...pages.slice(0, 3)];
    expect(detectStitching(bottomUp)).toMatchObject({ pageRange: "1-9", lineCount: 3, verticalAlignment: "bottom" });
  });

  it("finds pages that run down the columns", () => {
    const pages = tiles({ cols: 3, rows: 2 });
    const down = [0, 3, 1, 4, 2, 5].map((i) => pages[i]);
    expect(detectStitching(down)).toMatchObject({ pageRange: "1-6", lineCount: 2, lineDirection: "row" });
  });

  it("makes one column of pages that only run down", () => {
    expect(detectStitching(tiles({ cols: 1, rows: 4, overlap: 30, inset: 15 }))).toMatchObject({ pageRange: "1-4", lineCount: 1, lineDirection: "column", horizontalMargin: 30, verticalMargin: 30 });
  });

  it("adds a blank where the file leaves out an empty page", () => {
    const pages = tiles({ cols: 4, rows: 3, seed: 5 });
    pages.splice(3, 1);
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-3,0,4-11", lineCount: 4 });
  });

  it("adds blanks where several rows are short", () => {
    const pages = tiles({ cols: 5, rows: 3, seed: 3 }).filter((_, i) => ![3, 4, 9].includes(i));
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-3,0,0,4-7,0,8-12", lineCount: 5 });
  });

  it("moves two pages that are in each other's place in the file", () => {
    const pages = tiles({ cols: 4, rows: 3, seed: 3 });
    [pages[7], pages[11]] = [pages[11], pages[7]];
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-7,12,9-11,8", lineCount: 4 });
  });

  it("puts pages crossed by the same straight lines in the order they come", () => {
    // A long band along the last row fits any of its pages beside any other.
    const band = [1500, 1580, 1700, 1850].map((y) => ({ x0: 20, y0: y, x1: 1980, y1: y }));
    const next = random(3);
    const lines = Array.from({ length: 80 }, () => {
      const x = next() * 2000, y = next() * 700, angle = next() * Math.PI, length = 300 + next() * 400;
      return { x0: x, y0: y, x1: x + Math.cos(angle) * length, y1: y + Math.sin(angle) * length };
    });
    const pages = tiles({ cols: 4, rows: 3, lines: [...lines, ...band] });
    [pages[1], pages[6]] = [pages[6], pages[1]];
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1,7,3-6,2,8-12", lineCount: 4 });
  });

  it("fits together pages that are out of order", () => {
    const pages = tiles({ cols: 4, rows: 3, seed: 3 });
    const order = [0, 5, 6, 7, 8, 9, 10, 11, 1, 2, 3, 4];
    const guess = detectStitching(order.map((i) => pages[i]));
    expect(guess).toMatchObject({ pageRange: "1,9-12,2-8", lineCount: 4, lineDirection: "column" });
  });

  it("ignores borders and marks that are the same on every page", () => {
    const pages = tiles({ cols: 3, rows: 3 });
    for (const p of pages) {
      p.cuts.push({ side: "left", pos: 350, inset: 0, angle: 0 }, { side: "right", pos: 350, inset: 0, angle: 0 });
      p.cuts.push({ side: "top", pos: 250, inset: 0, angle: Math.PI / 2 }, { side: "bottom", pos: 250, inset: 0, angle: Math.PI / 2 });
    }
    const guess = detectStitching(pages);
    expect(guess).toMatchObject({ pageRange: "1-9", lineCount: 3 });
    expect(guess!.confidence).toBeGreaterThan(0.9);
  });

  it("goes by the row and column printed on scanned pages, and their registration marks", () => {
    const pages: PageOutline[] = [blank(100)];
    for (let row = 1; row <= 2; row++) {
      for (let col = 1; col <= 3; col++) {
        pages.push({
          ...blank(20),
          // A cross 9 points in from each side.
          marks: [9, 300, 9, 372, 5, 336, 13, 336, 491, 300, 491, 372, 487, 336, 495, 336, 200, 12, 272, 12, 200, 688, 272, 688, 236, 8, 236, 16, 236, 684, 236, 692],
          labels: [
            { text: "row:", x: 5, y: 15, size: 14 }, { text: `${row},`, x: 35, y: 15, size: 14 },
            { text: "col:", x: 51, y: 15, size: 14 }, { text: `${col}`, x: 76, y: 15, size: 14 },
          ],
        });
      }
    }
    expect(detectStitching(pages)).toMatchObject({ pageRange: "2-7", lineCount: 3, horizontalMargin: 18, verticalMargin: 24 });
  });

  it("leaves out many pages of instructions, before and after the pattern", () => {
    const text = (n: number) => Array.from({ length: n }, () => blank(1500));
    // As many pages of instructions as fill two rows, and a number that doesn't.
    expect(detectStitching([...text(8), ...tiles({ cols: 4, rows: 3 })])).toMatchObject({ pageRange: "9-20", lineCount: 4 });
    expect(detectStitching([...text(11), ...tiles({ cols: 4, rows: 3 })])).toMatchObject({ pageRange: "12-23", lineCount: 4 });
    expect(detectStitching([...tiles({ cols: 4, rows: 3 }), ...text(2), blank(50), ...text(2)])).toMatchObject({ pageRange: "1-12", lineCount: 4 });
    expect(detectStitching([...text(5), ...tiles({ cols: 5, rows: 1 })])).toMatchObject({ pageRange: "6-10", lineCount: 5 });
  });

  it("keeps a last page of text that a line of its own runs off, as it could be pattern", () => {
    const last = { ...blank(2000), cuts: [{ side: "bottom" as const, pos: 200, inset: 0, angle: 1.3 }] };
    expect(detectStitching([...tiles({ cols: 4, rows: 3 }), last])).toMatchObject({ pageRange: "1-13", lineCount: 4 });
  });

  it("keeps a page with a lot of text that is part of the pattern", () => {
    const pages = tiles({ cols: 4, rows: 3 });
    pages[11].textLength = 2000;
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-12", lineCount: 4 });
  });

  it("takes pages trimmed a little differently as one size", () => {
    const pages = tiles({ cols: 4, rows: 3 }).map((p, i) => ({ ...p, width: W + (i % 3) * 2, height: H - (i % 2) * 2 }));
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-12", lineCount: 4 });
  });

  it("goes by the places printed on every page when the lines leave doubt", () => {
    // Too few lines to go by: only a place in small text at the top of each page, under a bigger size on some.
    const pages = [blank(1500), ...Array.from({ length: 12 }, (_, i): PageOutline => ({
      ...blank(20),
      labels: [
        { text: `${"ABC"[Math.floor(i / 4)]}${(i % 4) + 1}`, x: 250, y: 10, size: 12 },
        ...(i % 3 === 0 ? [{ text: "51", x: 100, y: 300, size: 27 }] : []),
      ],
    }))];
    expect(detectStitching(pages)).toMatchObject({ pageRange: "2-13", lineCount: 4, lineDirection: "column" });
  });

  it("goes by the places printed at each page's corners, with a page of text among them", () => {
    const pages = Array.from({ length: 9 }, (_, i): PageOutline => {
      const row = Math.floor(i / 3) + 1, col = i % 3;
      const label = (r: number, c: number) => ({ text: `${r}${"ABCD"[c]}`, x: 0, y: 0, size: 10 });
      return { ...blank(i === 4 ? 1500 : 20), labels: [label(row, col), label(row, col + 1), label(row + 1, col), label(row + 1, col + 1)] };
    });
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-9", lineCount: 3 });
  });

  it("offers a guess for dashed lines, though many have a gap where the page ends", () => {
    const next = random(5);
    const pages = tiles({ cols: 4, rows: 4, overlap: 36 }).map((p) => ({ ...p, cuts: p.cuts.filter(() => next() < 0.58) }));
    const guess = detectStitching(pages);
    expect(guess).toMatchObject({ pageRange: "1-16", lineCount: 4 });
    expect(Math.abs(guess!.horizontalMargin - 36)).toBeLessThanOrEqual(1);
    expect(guess!.confidence).toBeLessThan(0.45);
  });

  it("overlaps pages at the lines to trim along, when the pattern's lines fit any overlap", () => {
    // Level and upright lines only, on pages with a line 36 points in from each edge.
    const lines = [100, 250, 420, 800, 1000, 1150].map((y) => ({ x0: 30, y0: y, x1: 1300, y1: y }))
      .concat([120, 300, 610, 700, 1010, 1200].map((x) => ({ x0: x, y0: 30, x1: x, y1: 1300 })));
    const marks = [36, 0, 36, H, W - 36, 0, W - 36, H, 0, 36, W, 36, 0, H - 36, W, H - 36];
    const pages = tiles({ cols: 3, rows: 2, overlap: 72, lines }).map((p) => ({ ...p, marks }));
    expect(detectStitching(pages)).toMatchObject({ pageRange: "1-6", lineCount: 3, horizontalMargin: 72, verticalMargin: 72 });
  });

  it("doesn't take the names of pieces for places in a grid", () => {
    const named = (text: string): PageOutline => ({ ...blank(20), labels: [{ text, x: 100, y: 100, size: 60 }] });
    expect(detectStitching([named("F2"), named("B1")])).toBeNull();
  });

  it("gives up when there is nothing to go on", () => {
    expect(detectStitching([blank()])).toBeNull();
    expect(detectStitching([blank(), blank(), blank(), blank()])).toBeNull();
    expect(detectStitching([])).toBeNull();
  });
});

describe("bestStitching", () => {
  const next = random(5);
  /** A pattern with so many lines that lead nowhere that it's hard to tell how its pages go. */
  const vague = tiles({ cols: 4, rows: 4, overlap: 36 }).map((p) => ({ ...p, cuts: p.cuts.filter(() => next() < 0.5) }));

  it("gives its best guess when it isn't sure, marked as doubtful", () => {
    const guess = bestStitching(vague);
    expect(guess).toMatchObject({ pageRange: "1-16", lineCount: 4, doubtful: true });
    expect(guess!.confidence).toBeLessThan(0.45);
  });

  it("keeps a doubtful guess from anything that doesn't ask for it", () => {
    expect(detectStitching(vague)).toBeNull();
  });

  it("gives a sure guess as it is, without a mark", () => {
    const pages = tiles({ cols: 3, rows: 2 });
    expect(bestStitching(pages)).toEqual(detectStitching(pages));
    expect(bestStitching(pages)).not.toHaveProperty("doubtful");
  });

  /** Three small patterns in one file, each a page above the second of two side by side. `insets` is where each one's top page stops drawing. */
  const small = (insets: number[]) => insets.flatMap((inset, i) => {
    const at = (side: EdgeCut["side"], places: number[], angle: number, from = 30): EdgeCut[] => places.map((pos) => ({ side, pos: pos + i * 23, inset: from, angle }));
    const across = [60, 95, 140, 170, 210, 330, 390, 420, 480, 530, 560, 600], down = [70, 160, 310, 420];
    return [
      { ...blank(), cuts: [...at("bottom", down.slice(0, 2), 2, inset), ...at("bottom", down.slice(2), Math.PI / 2, inset)] },
      { ...blank(), cuts: at("right", across, 0.2) },
      { ...blank(), cuts: [...at("left", across, 0.2), ...at("top", down.slice(0, 2), 2), ...at("top", down.slice(2), Math.PI / 2)] },
    ];
  });

  it("keeps small patterns in one file apart, though most lines join up with them in one grid", () => {
    const guess = bestStitching(small([30, 30, 30]));
    expect(guess).toMatchObject({ pageRange: "0,1-3,0,4-6,0,7-9", lineCount: 2, horizontalMargin: 60, verticalMargin: 60 });
    expect(guess).not.toHaveProperty("doubtful");
  });

  it("gives a row an overlap of its own when its page stops drawing further in, or not as far in", () => {
    const layout = { pageRange: "0,1-3,0,4-6,0,7-9", lineCount: 2 };
    const further = bestStitching(small([100, 30, 30]));
    expect(further).toMatchObject({ ...layout, verticalMargin: 60, lineOverlaps: { 1: 130 } });
    expect(further).not.toHaveProperty("doubtful");
    expect(bestStitching(small([100, 100, 30]))).toMatchObject({ ...layout, verticalMargin: 130, lineOverlaps: { 5: 60 } });
    expect(bestStitching(small([30, 30, 30]))).not.toHaveProperty("lineOverlaps");
  });

  it("is doubtful when pages in the same row need different overlaps", () => {
    const pages = tiles({ cols: 3, rows: 4, overlap: 60, inset: 30 });
    // One page of the second row stops drawing much further from the one above.
    pages[1].cuts = pages[1].cuts.map((c) => (c.side === "bottom" ? { ...c, inset: 100 } : c));
    const guess = bestStitching(pages);
    expect(guess).toMatchObject({ pageRange: "1-12", lineCount: 3, doubtful: true });
    expect(guess).not.toHaveProperty("lineOverlaps");
  });

  it("stays sure when lines between two pages side by side are just too far off to count", () => {
    // Steep lines, which land far off when the overlap is a few points more than where the pages stop drawing.
    const pages = tiles({ cols: 3, rows: 5, overlap: 75, inset: 36 });
    const steep = (side: EdgeCut["side"], low: number): EdgeCut[] => [100, 440, 600].map((pos) => ({ side, pos: pos + low, inset: 36, angle: 1.33 }));
    pages[4].cuts = [...pages[4].cuts.filter((c) => c.side !== "right"), ...steep("right", 0)];
    pages[5].cuts = [...pages[5].cuts.filter((c) => c.side !== "left"), ...steep("left", 1.6)];
    const guess = bestStitching(pages);
    expect(guess).toMatchObject({ pageRange: "1-15", lineCount: 3, horizontalMargin: 75 });
    expect(guess).not.toHaveProperty("doubtful");
  });

  it("leaves out the instructions in a doubtful guess", () => {
    expect(bestStitching([blank(4000), blank(4000), ...vague])).toMatchObject({ pageRange: "3-18", lineCount: 4, doubtful: true });
  });

  it("gives up on pages whose lines mostly don't meet", () => {
    // One page from each of 9 different patterns.
    const pages = Array.from({ length: 9 }, (_, i) => tiles({ cols: 3, rows: 3, seed: i + 1 })[4]);
    expect(bestStitching(pages)).toBeNull();
  });

  it("gives up on pages of grid paper, where any page fits beside any other", () => {
    const at = (side: EdgeCut["side"], length: number, angle: number): EdgeCut[] =>
      Array.from({ length: Math.ceil(length / 100) - 1 }, (_, i) => ({ side, pos: (i + 1) * 100, inset: 0, angle }));
    const grid = { ...blank(), cuts: [...at("left", H, 0), ...at("right", H, 0), ...at("top", W, Math.PI / 2), ...at("bottom", W, Math.PI / 2)] };
    expect(bestStitching([grid, grid])).toBeNull();
    expect(bestStitching([grid, grid, blank()])).toBeNull();
    // Nor when a page's neighbour happens to fit a little better than the others do.
    const without = (side: EdgeCut["side"], pos: number) => ({ ...grid, cuts: grid.cuts.filter((c) => c.side !== side || c.pos !== pos) });
    expect(bestStitching([without("left", 100), without("right", 300)])).toBeNull();
  });

  it("gives up when there is nothing to go on", () => {
    expect(bestStitching([])).toBeNull();
    expect(bestStitching([blank()])).toBeNull();
    expect(bestStitching([blank(), blank(), blank(), blank()])).toBeNull();
  });
});
