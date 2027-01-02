import { describe, it, expect } from "vitest";
import { assignItemsToPieces, DEFAULT_PIECE_OPTIONS, detectPieces, detectPiecesByLayer, guessCutStyles, joinSizesOfOneLine, scalePieceOptions } from "./pieces";
import {
  detectGrainlineForPiece,
  findGrainlineCandidates,
  isPartOfGrainline,
  findRepeatedWords,
  pickPieceName,
  rankNameStyles,
  type PatternTextItem,
} from "./annotations";
import { parseCutInfo } from "./cut-notes";
import type { Point2D, Stroke } from "./types";

const P = (x: number, y: number): Point2D => ({ x, y });
const open = (id: string, styleKey: string, pts: Point2D[]): Stroke => ({ id, styleKey, polylines: [{ points: pts, closed: false }] });
/** A rectangle drawn as two open halves (as if split by a page join). */
const rect = (id: string, styleKey: string, x: number, y: number, w: number, h: number): Stroke[] => [
  open(`${id}a`, styleKey, [P(x, y), P(x + w, y), P(x + w, y + h)]),
  open(`${id}b`, styleKey, [P(x + w, y + h), P(x, y + h), P(x, y)]),
];

describe("detectPiecesByLayer", () => {
  const NOTHING = { pieces: [], openChains: [] };
  const on = (layer: string, strokes: Stroke[], dashPeriod = 0): Stroke[] => strokes.map((s) => ({ ...s, id: `${layer}-${s.id}`, layer, dashPeriod }));
  /** A band and a cuff in three sizes, all in the same dashes. */
  const sizes = ["s8", "s10", "s12"];
  const pattern = sizes.flatMap((layer, i) => on(layer, [...rect("band", "dashed", 0, 0, 120, 600 + 20 * i), ...rect("cuff", "dashed", 300, 0, 200 + 10 * i, 200)]));

  it("finds each piece with all its sizes, though they're drawn in one style", () => {
    const { pieces } = detectPiecesByLayer(pattern, sizes, NOTHING)!;
    expect(pieces.map((p) => p.outlines.length)).toEqual([3, 3]);
    expect(pieces[0].boundary.styleKeys).toEqual(["dashed"]);
  });

  it("doesn't join a piece to its neighbour across a gap as wide as a long dash", () => {
    const strokes = sizes.flatMap((layer, i) => on(layer, [...rect("a", "dashed", 0, 0, 120, 600 + 20 * i), ...rect("b", "dashed", 160, 0, 120, 600 + 20 * i)], 60));
    const { pieces } = detectPiecesByLayer(strokes, sizes, NOTHING)!;
    expect(pieces.map((p) => p.boundary.bbox.maxX - p.boundary.bbox.minX)).toEqual([120, 120]);
  });

  it("keeps a piece in one size that's on another layer, once", () => {
    const strokes = [...pattern, ...rect("tab", "solid", 300, 400, 150, 150)];
    const byStyle = detectPieces(strokes, ["solid", "dashed"]);
    const { pieces } = detectPiecesByLayer(strokes, sizes, byStyle)!;
    expect(pieces).toHaveLength(3);
    expect(pieces.filter((p) => p.outlines.length === 1).map((p) => p.boundary.bbox.minY)).toEqual([400]);
  });

  it("is for patterns with more than one size layer", () => {
    expect(detectPiecesByLayer(pattern, ["s8"], NOTHING)).toBeNull();
    expect(detectPiecesByLayer(pattern, [], NOTHING)).toBeNull();
  });
});

describe("detectPieces", () => {
  it("finds each piece and puts them in reading order", () => {
    const strokes = [...rect("b", "cut", 400, 0, 200, 300), ...rect("a", "cut", 0, 0, 300, 300), ...rect("c", "cut", 0, 500, 120, 120)];
    const { pieces } = detectPieces(strokes, ["cut"]);
    expect(pieces).toHaveLength(3);
    expect(pieces.map((p) => p.boundary.bbox.minX + "," + p.boundary.bbox.minY)).toEqual(["0,0", "400,0", "0,500"]);
  });

  it("groups the same piece in two sizes into one piece, with the larger as its boundary", () => {
    const strokes = [...rect("m", "sizeM", 0, 0, 300, 400), ...rect("s", "sizeS", 10, 10, 280, 380), ...rect("o", "sizeM", 600, 0, 200, 200)];
    const { pieces } = detectPieces(strokes, ["sizeM", "sizeS"]);
    expect(pieces).toHaveLength(2);
    const big = pieces.find((p) => p.outlines.length === 2)!;
    expect(big.boundary.styleKeys).toEqual(["sizeM"]);
    expect(big.outlines[1].styleKeys).toEqual(["sizeS"]);
  });

  it("leaves no size without its line, when sizes drawn in one style share one", () => {
    // A collar: each size is a line of its own round it, and they all start along the same end and spread apart.
    const collar = (id: string, out: number): Stroke => {
      const edge = (radius: number) =>
        Array.from({ length: 13 }, (_, i) => {
          const angle = (i / 12) * 1.45;
          return P(450 - radius * Math.cos(angle) + 0.3 * out * Math.sin(angle), 450 - (radius + out) * Math.sin(angle));
        });
      return { id, styleKey: "cut", polylines: [{ points: [...edge(450), ...edge(300).reverse()], closed: true }] };
    };
    const { pieces } = detectPieces([collar("s8", 0), collar("s10", 8), collar("s12", 16), ...rect("cuff", "cut", 600, 0, 200, 200)], ["cut"]);
    expect(joinSizesOfOneLine(pieces).map((p) => p.outlines.length)).toEqual([3, 1]);
  });

  it("keeps a small piece drawn inside a larger one separate, and says where it is", () => {
    const strokes = [...rect("front", "cut", 0, 0, 400, 500), ...rect("pocket", "cut", 100, 100, 120, 120)];
    const { pieces } = detectPieces(strokes, ["cut"]);
    expect(pieces).toHaveLength(2);
    const pocket = pieces.find((p) => p.boundary.area < 20000)!;
    const front = pieces.find((p) => p !== pocket)!;
    expect(pocket.parentId).toBe(front.id);
  });

  it("drops outlines too small to be pieces", () => {
    const { pieces } = detectPieces([...rect("notch", "cut", 0, 0, 20, 20)], ["cut"]);
    expect(pieces).toHaveLength(0);
  });

  it("drops two page borders side by side, but keeps two facings alike, whatever the units", () => {
    const IN = 96;
    const options = scalePieceOptions(DEFAULT_PIECE_OPTIONS, IN / 72);
    const pair = (w: number, h: number) =>
      detectPieces([...rect("a", "cut", 0, 0, w * IN, h * IN), ...rect("b", "cut", (w + 1) * IN, 3 * IN, w * IN, h * IN)], ["cut"], options).pieces;
    expect(pair(7.5, 10)).toHaveLength(0);
    expect(pair(5.5, 52)).toHaveLength(2);
    expect(pair(7.5, 50)).toHaveLength(2);
  });

  it("drops tall strips a pattern is printed in, with wider ones at the ends", () => {
    const widths = [7.25, 7, 7, 7, 7.25].map((w) => w * 72);
    let x = 0;
    const strokes = widths.flatMap((w, i) => {
      x += w + 18;
      return rect(`p${i}`, "cut", x - w, 0, w, 86 * 72);
    });
    expect(detectPieces(strokes, ["cut"]).pieces).toHaveLength(0);
  });

  it("keeps a straight band whose sizes are drawn over each other in one style", () => {
    // Five sizes, each a little longer than the last at both ends.
    const strokes = [0, 1, 2, 3, 4].map((k): Stroke => {
      const [x0, x1] = [-12 * k, 1290 + 12 * k];
      return { id: `s${k}`, styleKey: "cut", polylines: [{ points: [P(x0, 0), P(x1, 0), P(x1, 144), P(x0, 144)], closed: true }] };
    });
    expect(detectPieces(strokes, ["cut"]).pieces.length).toBeGreaterThan(0);
  });

  it("drops grid squares and 1 in test squares, but keeps long thin strips", () => {
    const strokes = [
      // A 1 in grid square and a 1 in test square (in points).
      ...rect("grid", "cut", 0, 0, 72, 72),
      ...rect("test", "cut", 200, 0, 72, 72),
      // A 1¼ in wide tie.
      ...rect("tie", "cut", 0, 200, 90, 1000),
    ];
    const { pieces } = detectPieces(strokes, ["cut"]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].boundary.bbox.maxY - pieces[0].boundary.bbox.minY).toBeCloseTo(1000);
  });

  it("closes sizes that share a stretch of line", () => {
    // Two sizes share the left (fold) edge, drawn once in size M's style.
    const strokes = [
      open("m", "sizeM", [P(0, 0), P(300, 0), P(300, 400), P(0, 400)]),
      open("s", "sizeS", [P(0, 20), P(280, 20), P(280, 380), P(0, 380)]),
      open("fold", "sizeM", [P(0, 400), P(0, 0)]),
    ];
    const { pieces, openChains } = detectPieces(strokes, ["sizeM", "sizeS"]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].outlines).toHaveLength(2);
    expect(pieces[0].outlines[1].area).toBeCloseTo(280 * 360);
    expect(openChains).toHaveLength(0);
  });
});

describe("pieces drawn over each other", () => {
  it("keeps two pieces drawn overlapping apart", () => {
    const { pieces } = detectPieces(
      [
        open("a", "cut", [P(0, 0), P(300, 0), P(300, 200), P(0, 200), P(0, 0)]),
        open("b", "cut", [P(200, 100), P(500, 100), P(500, 300), P(200, 300), P(200, 100)]),
      ],
      ["cut"],
    );
    expect(pieces.map((p) => Math.round(p.boundary.area)).sort()).toEqual([60000, 60000]);
  });

  describe("with a front drawn on a back it shares its sides and hem with", () => {
    const closed = (id: string, pts: Point2D[]): Stroke => ({ id, styleKey: "cut", polylines: [{ points: pts, closed: true }] });
    const back = closed("back", [P(0, 0), P(400, 0), P(400, 600), P(0, 600)]);

    it("finds both when each is one closed line", () => {
      const front = closed("front", [P(0, 120), P(400, 120), P(400, 600), P(0, 600)]);
      expect(detectPieces([back, front], ["cut"]).pieces.map((p) => p.boundary.strokeIds)).toEqual([["back"], ["front"]]);
    });

    it("finds one when it's nearly the same line drawn again", () => {
      const again = closed("again", [P(0, 0), P(390, 0), P(400, 10), P(400, 600), P(0, 600)]);
      expect(detectPieces([back, again], ["cut"]).pieces).toHaveLength(1);
    });
  });

  it("leaves out a strip between two lines along a bigger piece's edge", () => {
    // Two sizes, the smaller drawn inside the larger, and a third size's outline that runs along
    // the larger's top and the smaller's: a strip between them, not a piece.
    const { pieces } = detectPieces(
      [
        open("big", "sizeL", [P(0, 0), P(400, 0), P(400, 400), P(0, 400), P(0, 0)]),
        open("small", "sizeM", [P(30, 30), P(370, 30), P(370, 370), P(30, 370), P(30, 30)]),
        open("strip", "sizeS", [P(0, 0), P(400, 0), P(400, 2), P(370, 30), P(30, 30), P(0, 2), P(0, 0)]),
      ],
      ["sizeL", "sizeM", "sizeS"],
    );
    expect(pieces).toHaveLength(1);
  });

  it("keeps a narrow piece that shares one edge with a bigger one", () => {
    const { pieces } = detectPieces(
      [
        open("body", "cut", [P(0, 0), P(400, 0), P(400, 400), P(0, 400), P(0, 0)]),
        open("band", "cut", [P(0, 400), P(400, 400), P(400, 440), P(0, 440), P(0, 400)]),
      ],
      ["cut"],
    );
    expect(pieces).toHaveLength(2);
  });
});

describe("pieces whose lines cross instead of meeting", () => {
  // A panel drawn as a solid U, closed by a dashed line that the sides run on past.
  const panel = [
    open("sides", "solid", [P(0, 400), P(0, 0), P(600, 0), P(600, 400)]),
    open("hem", "dashed", [P(-10, 340), P(610, 330)]),
  ];
  // A piece on the fold, drawn in three styles: its top and bottom run past the dashed fold line.
  const folded = [
    open("top", "heavy", [P(1200, 0), P(800, 40)]),
    open("side", "solid", [P(800, 40), P(850, 600)]),
    open("bottom", "solid", [P(850, 600), P(1250, 600)]),
    open("fold", "dashed", [P(1150, 620), P(1140, 0)]),
  ];

  it("closes them where the lines cross, leaving off the bits past the corners", () => {
    const { pieces, openChains } = detectPieces([...panel, ...folded], ["solid", "dashed", "heavy"]);
    expect(pieces).toHaveLength(2);
    const [a, b] = pieces;
    expect(a.boundary.strokeIds.sort()).toEqual(["hem", "sides"]);
    expect(a.boundary.bbox.maxY).toBeLessThan(345);
    expect(b.boundary.strokeIds.sort()).toEqual(["bottom", "fold", "side", "top"]);
    expect(b.boundary.bbox.maxX).toBeLessThan(1155);
    expect(openChains).toHaveLength(0);
  });

  it("takes all the styles they're drawn in as cut lines", () => {
    const guess = guessCutStyles(
      [...panel, ...folded, ...rect("other", "solid", 0, 800, 300, 300)],
      [
        { key: "solid", dashed: false },
        { key: "dashed", dashed: true },
        { key: "heavy", dashed: false },
      ],
    );
    expect(guess.styleKeys.sort()).toEqual(["dashed", "heavy", "solid"]);
  });

  it("finds them when no style closes on its own", () => {
    const guess = guessCutStyles([...panel, ...folded], [
      { key: "solid", dashed: false },
      { key: "dashed", dashed: true },
      { key: "heavy", dashed: false },
    ]);
    expect(guess.styleKeys.sort()).toEqual(["dashed", "heavy", "solid"]);
    expect(guess.confidence).toBeGreaterThan(0.5);
  });

  it("doesn't take dashed lines crossing each other as a piece", () => {
    const guess = guessCutStyles(
      [
        ...rect("a", "cut", 0, 0, 300, 300),
        open("d1", "stitch", [P(400, 0), P(400, 400)]),
        open("d2", "stitch", [P(700, 0), P(700, 400)]),
        open("d3", "stitch", [P(350, 50), P(750, 50)]),
        open("d4", "stitch", [P(350, 350), P(750, 350)]),
      ],
      [
        { key: "cut", dashed: false },
        { key: "stitch", dashed: true },
      ],
    );
    expect(guess.styleKeys).toEqual(["cut"]);
  });

  it("doesn't split a piece with a line drawn across it", () => {
    const strokes = [...rect("a", "cut", 0, 0, 400, 400), open("x", "cut", [P(-20, 200), P(420, 200)])];
    const { pieces } = detectPieces(strokes, ["cut"]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].boundary.area).toBeCloseTo(160000);
  });
});

describe("pieces drawn in long dashes", () => {
  /** A square with every side stopping `gap` short of its corners, as dashes do. */
  const dashedSquare = (size: number, gap: number, w = size, x = 0): Stroke[] => [
    open(`t${x}`, "cut", [P(x, 0), P(x + w - gap, 0)]),
    open(`r${x}`, "cut", [P(x + w, gap), P(x + w, size - gap)]),
    open(`b${x}`, "cut", [P(x + w - gap, size), P(x + gap, size)]),
    open(`l${x}`, "cut", [P(x, size - gap), P(x, gap)]),
  ];

  it("closes across gaps as long as the dashes, at corners", () => {
    const strokes = dashedSquare(300, 14);
    expect(detectPieces(strokes, ["cut"]).pieces).toHaveLength(0);
    const styles = [{ key: "cut", dashed: true, dashPeriod: 30 }];
    expect(detectPieces(strokes, ["cut"], undefined, styles).pieces).toHaveLength(1);
    expect(guessCutStyles([...strokes, ...dashedSquare(300, 14, 300, 500)], styles).styleKeys).toEqual(["cut"]);
  });

  it("leaves a solid line's gaps as they were", () => {
    const styles = [{ key: "cut", dashed: false, dashPeriod: 30 }];
    expect(detectPieces(dashedSquare(300, 14), ["cut"], undefined, styles).pieces).toHaveLength(0);
  });

  it("doesn't join lines into a thin sliver across the wide gaps", () => {
    // Two sizes drawn close together would otherwise join up into a strip between them.
    const styles = [{ key: "cut", dashed: true, dashPeriod: 30 }];
    expect(detectPieces(dashedSquare(30, 14, 300), ["cut"], undefined, styles).pieces).toHaveLength(0);
  });
});

describe("guessCutStyles", () => {
  it("picks the style that closes into pieces over loose markings", () => {
    const strokes = [
      ...rect("a", "cut", 0, 0, 300, 300),
      ...rect("b", "cut", 400, 0, 300, 300),
      open("g1", "marks", [P(150, 50), P(150, 250)]),
      open("g2", "marks", [P(550, 50), P(550, 250)]),
    ];
    const guess = guessCutStyles(strokes, [
      { key: "cut", dashed: false },
      { key: "marks", dashed: false },
    ]);
    expect(guess.styleKeys).toEqual(["cut"]);
    expect(guess.confidence).toBeCloseTo(1);
  });

  it("adds other sizes but not a dashed stitching line", () => {
    const strokes = [
      ...rect("a", "sizeL", 0, 0, 300, 300),
      ...rect("b", "sizeL", 400, 0, 300, 300),
      ...rect("a2", "sizeM", 10, 10, 280, 280),
      ...rect("b2", "sizeM", 410, 10, 280, 280),
      ...rect("a3", "stitch", 20, 20, 260, 260),
      ...rect("b3", "stitch", 420, 20, 260, 260),
    ];
    const guess = guessCutStyles(strokes, [
      { key: "sizeL", dashed: false },
      { key: "sizeM", dashed: false },
      { key: "stitch", dashed: true },
    ]);
    expect(guess.styleKeys).toEqual(["sizeL", "sizeM"]);
  });

  it("takes the dashed styles that match each other for sizes, when the solid lines draw only other pieces", () => {
    const sizes = ["dots", "short", "long"];
    const strokes = [
      ...rect("pocket", "solid", 900, 0, 500, 500),
      ...rect("band", "solid", 900, 600, 500, 200),
      ...sizes.flatMap((key, i) => rect(key, key, 10 * i, 10 * i, 300 - 20 * i, 300 - 20 * i)),
      // A small picture of the pattern, with its sizes in thinner lines.
      ...sizes.flatMap((key, i) => rect(`${key}-small`, `${key}-thin`, 1500 + 4 * i, 4 * i, 130 - 8 * i, 130 - 8 * i)),
    ];
    const styles = [{ key: "solid", dashed: false }, ...sizes.flatMap((key) => [{ key, dashed: true }, { key: `${key}-thin`, dashed: true }])];
    expect(guessCutStyles(strokes, styles, undefined, true).styleKeys.sort()).toEqual([...sizes].sort());
    // A style with dashes of different lengths can still be one size's.
    const mixed = styles.map((s) => (s.key === "dots" ? { ...s, mixedDashes: true } : s)).filter((s) => !s.key.endsWith("-thin"));
    const big = strokes.filter((s) => !s.styleKey.endsWith("-thin"));
    expect(guessCutStyles(big, mixed, undefined, true).styleKeys.sort()).toEqual([...sizes].sort());
    // Not when it draws several sizes: then they can't be told apart.
    expect(guessCutStyles([...big, ...rect("dots2", "dots", 30, 30, 240, 240)], mixed, undefined, true).styleKeys).toEqual(["solid"]);
    // Not when it's one cut line that's wanted, nor for two styles: those can be stitching lines.
    expect(guessCutStyles(strokes, styles).styleKeys).toEqual(["solid"]);
    expect(guessCutStyles(strokes.filter((s) => !s.styleKey.startsWith("long")), styles, undefined, true).styleKeys).toEqual(["solid"]);
  });

  it("takes the pattern's sizes, not those of a small picture of it that also draws the page's frame", () => {
    const sizes = ["dots", "short", "long"];
    const strokes = [
      ...rect("frame", "dots-thin", 2000, 0, 1300, 1900),
      ...sizes.flatMap((key, i) => rect(key, key, 1000 + 10 * i, 1000 + 10 * i, 900 - 20 * i, 1300 - 20 * i)),
      ...sizes.flatMap((key, i) => rect(`${key}-small`, `${key}-thin`, 100 + 5 * i, 100 + 5 * i, 450 - 10 * i, 650 - 10 * i)),
    ];
    const styles = sizes.flatMap((key) => [{ key, dashed: true }, { key: `${key}-thin`, dashed: true }]);
    expect(guessCutStyles(strokes, styles, undefined, true).styleKeys.sort()).toEqual([...sizes].sort());
  });

  it("takes the dashed styles that match each other for sizes, not the pages' edges in a solid and a dashed line", () => {
    const sizes = ["dots", "short", "long"];
    const strokes = [
      ...rect("edges", "page", 0, 0, 3000, 3000),
      ...rect("grid", "page-dashes", 5, 5, 2990, 2990),
      ...sizes.flatMap((key, i) => rect(key, key, 100 + 10 * i, 100 + 10 * i, 600 - 20 * i, 600 - 20 * i)),
      // Something far off, which keeps the pages from being a frame round the whole drawing.
      open("far", "far", [P(9000, 0), P(9000, 9000)]),
    ];
    const styles = ["page", "page-dashes", ...sizes, "far"].map((key) => ({ key, dashed: key !== "page" && key !== "far" }));
    expect(guessCutStyles(strokes, styles, undefined, true).styleKeys.sort()).toEqual([...sizes].sort());
  });

  it("ignores a frame round the whole drawing", () => {
    const strokes = [...rect("frame", "border", -10, -10, 820, 420), ...rect("a", "cut", 0, 0, 300, 300), ...rect("b", "cut", 400, 0, 300, 300)];
    const guess = guessCutStyles(strokes, [
      { key: "border", dashed: false },
      { key: "cut", dashed: false },
    ]);
    expect(guess.styleKeys[0]).toBe("cut");
  });

  it("returns nothing when no lines close", () => {
    expect(guessCutStyles([open("l", "x", [P(0, 0), P(100, 0)])], [{ key: "x", dashed: false }]).styleKeys).toEqual([]);
  });
});

describe("assignItemsToPieces", () => {
  const { pieces } = detectPieces([...rect("front", "cut", 0, 0, 400, 500), ...rect("pocket", "cut", 100, 100, 120, 120), ...rect("back", "cut", 600, 0, 300, 300)], ["cut"]);
  const id = (minX: number, minY: number) => pieces.find((p) => p.boundary.bbox.minX === minX && p.boundary.bbox.minY === minY)!.id;

  it("puts items in the smallest piece holding them, and the rest nowhere", () => {
    const result = assignItemsToPieces(
      [
        { id: "label", points: [P(300, 400)] },
        { id: "pocketLabel", points: [P(150, 150)] },
        { id: "backGrain", points: [P(750, 50), P(750, 150), P(750, 250)] },
        { id: "title", points: [P(2000, 2000)] },
      ],
      pieces,
    );
    expect(result.get("label")).toBe(id(0, 0));
    expect(result.get("pocketLabel")).toBe(id(100, 100));
    expect(result.get("backGrain")).toBe(id(600, 0));
    expect(result.get("title")).toBeNull();
  });

  it("counts a notch across the cut line as inside", () => {
    const result = assignItemsToPieces([{ id: "notch", points: [P(605, 150), P(610, 150), P(595, 150)] }], pieces);
    expect(result.get("notch")).toBe(id(600, 0));
  });
});

describe("naming and grainline detection", () => {
  const { pieces } = detectPieces(
    [...rect("front", "cut", 0, 0, 300, 400), ...rect("back", "cut", 500, 0, 300, 400)],
    ["cut"],
  );

  it("guesses the piece-name text style over size numbers and cutting notes", () => {
    const texts: PatternTextItem[] = [
      { id: "t1", text: "Front Bodice", styleKey: "title", point: P(150, 120), fontSize: 18 },
      { id: "t2", text: "Cut 1 on fold", styleKey: "note", point: P(150, 150), fontSize: 12 },
      { id: "t3", text: "38", styleKey: "size", point: P(20, 40), fontSize: 10 },
      { id: "t4", text: "40", styleKey: "size", point: P(20, 60), fontSize: 10 },
      { id: "t5", text: "Back Bodice", styleKey: "title", point: P(650, 120), fontSize: 18 },
      { id: "t6", text: "Cut 2", styleKey: "note", point: P(650, 150), fontSize: 12 },
      { id: "t7", text: "38", styleKey: "size", point: P(520, 40), fontSize: 10 },
    ];
    const [style] = rankNameStyles([texts.slice(0, 4), texts.slice(4)]);
    expect(style).toBe("title");
    expect(pickPieceName(texts.slice(0, 4), styled(style), 0)).toBe("Front Bodice");
    expect(pickPieceName(texts.slice(4), styled(style), 1)).toBe("Back Bodice");
    expect(parseCutInfo(texts.slice(0, 4))).toEqual({
      rows: [{ fabric: "main", count: 1, onFold: true }],
      raw: "Cut 1 on fold",
    });
  });

  const styled = (key: string, fontSize = 16) => ({ key, fontFamily: "Arial", fontSize });

  /** Text at a height on a piece, in a style. */
  const text = (words: string, styleKey: string, fontSize: number, y: number): PatternTextItem => ({ id: `${words}${y}`, text: words, styleKey, point: P(100, y), fontSize });

  it("names pieces by what's different on each, not the pattern's title in larger text", () => {
    const printed = ["Front", "Back", "Sleeve", "Collar"].map((name) => [text("The Linden Shirt", "title", 40, 50), text(name, "name", 16, 120)]);
    expect(rankNameStyles(printed)).toEqual(["name", "title"]);
  });

  it("leaves the title out of a name when both are in the same style", () => {
    const printed = ["Front", "Back", "Sleeve"].map((name) => [text("Linden", "name", 16, 100), text(name, "name", 16, 118)]);
    const repeated = findRepeatedWords(printed);
    expect(printed.map((texts, i) => pickPieceName(texts, styled("name"), i, "Piece", repeated))).toEqual(["Front", "Back", "Sleeve"]);
  });

  it("keeps names that two pieces share, and doesn't offer text that's on one piece of several", () => {
    const printed = [[text("Front", "name", 16, 100), text("Size key", "key", 30, 160)], [text("Front", "name", 16, 100)], [text("Back", "name", 16, 100)], [text("Back", "name", 16, 100)]];
    expect(rankNameStyles(printed)).toEqual(["name"]);
  });

  it("names a piece from the same font at a close size when it has none in the style", () => {
    const small = { ...text("Collar", "small", 11, 100), fontFamily: "Arial" };
    const maker = { ...text("Linden Patterns", "maker", 40, 50), fontFamily: "Arial" };
    const note = { ...text("Mark both dots", "note", 16, 140), fontFamily: "Times" };
    expect(pickPieceName([maker, note, small], styled("name"), 0)).toBe("Collar");
    // The style itself comes first, even beside a closer match.
    expect(pickPieceName([small, text("Back", "name", 16, 200)], styled("name"), 0)).toBe("Back");
    // Too different in size to be the same kind of text: the largest text, as before.
    expect(pickPieceName([maker, { ...small, fontSize: 6 }], styled("name"), 0)).toBe("Linden Patterns");
  });

  it("numbers the pieces when no style is chosen", () => {
    expect(pickPieceName([text("Front", "name", 16, 100)], null, 1)).toBe("Piece 2");
  });

  it("names a piece once when its label is repeated where stitched pages overlap", () => {
    const texts: PatternTextItem[] = [
      { id: "t1", text: "Front bodice", styleKey: "title", point: P(150, 120), fontSize: 14 },
      { id: "t2", text: "Front bodice", styleKey: "title", point: P(150.2, 120.1), fontSize: 14 },
      { id: "t3", text: "Cut 1 on fold", styleKey: "note", point: P(150, 140), fontSize: 11 },
    ];
    expect(pickPieceName(texts, styled("title"), 0)).toBe("Front bodice");
  });

  it("scores an arrowed grainline above darts and paired lengthen/shorten lines", () => {
    const piece = pieces[0];
    const strokes: Stroke[] = [
      // Dart legs touching the boundary at x=0
      open("dart1", "mark", [P(0, 180), P(90, 200)]),
      open("dart2", "mark", [P(0, 220), P(90, 200)]),
      // Paired lengthen/shorten lines inside
      open("len1", "mark", [P(30, 260), P(270, 260)]),
      open("len2", "mark", [P(30, 268), P(270, 268)]),
      // Grainline shaft + separate arrowheads at both ends
      open("grain", "mark", [P(150, 70), P(150, 330)]),
      open("arrTop", "mark", [P(144, 80), P(150, 70), P(156, 80)]),
      open("arrBot", "mark", [P(144, 320), P(150, 330), P(156, 320)]),
    ];
    const gl = detectGrainlineForPiece(piece, strokes);
    expect(gl).not.toBeNull();
    expect(gl!.strokeId).toBe("grain");
    expect(gl!.arrows).toBe("both");
    expect(gl!.arrowStrokeIds.sort()).toEqual(["arrBot", "arrTop"]);
  });

  it("takes a line drawn once over a longer one drawn for each size, such as the lengths to cut at", () => {
    const piece = pieces[0]; // 300x400
    const arrowed = (id: string, a: Point2D, b: Point2D): Stroke[] => {
      const along = Math.hypot(b.x - a.x, b.y - a.y);
      const [ux, uy] = [(b.x - a.x) / along, (b.y - a.y) / along];
      const head = (tip: Point2D, way: number) => [P(tip.x + way * 10 * ux - 6 * uy, tip.y + way * 10 * uy + 6 * ux), tip, P(tip.x + way * 10 * ux + 6 * uy, tip.y + way * 10 * uy - 6 * ux)];
      return [open(id, "mark", [a, b]), open(`${id}-a`, "mark", head(a, 1)), open(`${id}-b`, "mark", head(b, -1))];
    };
    const grain = arrowed("grain", P(60, 80), P(60, 240));
    const lengths = [270, 250, 230].flatMap((x, i) => arrowed(`size${i}`, P(30, 300), P(x, 300)));
    expect(detectGrainlineForPiece(piece, [...lengths, ...grain])!.strokeId).toBe("grain");
    // With nothing else to choose, it's still the best there is.
    expect(detectGrainlineForPiece(piece, lengths)!.strokeId).toBe("size0");
    // The same line drawn twice is one line, not two sizes.
    expect(detectGrainlineForPiece(piece, [...arrowed("across", P(30, 300), P(270, 300)), ...arrowed("again", P(30, 300), P(270, 300)), ...grain])!.strokeId).toBe("across");
  });

  it("finds a sole interior line as the grainline even without arrowheads", () => {
    const piece = pieces[1];
    const strokes: Stroke[] = [open("solo", "mark", [P(650, 80), P(650, 320)])];
    const gl = detectGrainlineForPiece(piece, strokes);
    expect(gl).not.toBeNull();
    expect(gl!.strokeId).toBe("solo");
    expect(gl!.arrows).toBe("none");
  });

  it("finds a short grainline (< 10% of piece diagonal) and a grainline split by a center gap", () => {
    const piece = pieces[0]; // 300x400, diag = 500
    // Short 30px grainline (6% of diag) with separate arrowhead strokes
    const shortStrokes: Stroke[] = [
      open("shortShaft", "mark", [P(150, 185), P(150, 215)]),
      open("shortTop", "mark", [P(145, 192), P(150, 185), P(155, 192)]),
      open("shortBot", "mark", [P(145, 208), P(150, 215), P(155, 208)]),
    ];
    const shortGl = detectGrainlineForPiece(piece, shortStrokes);
    expect(shortGl).not.toBeNull();
    expect(shortGl!.strokeId).toBe("shortShaft");
    expect(shortGl!.arrows).toBe("both");

    // Split colinear grainline with a 40px gap in the middle for text
    const splitStrokes: Stroke[] = [
      open("half1", "mark", [P(150, 90), P(150, 180)]),
      open("half2", "mark", [P(150, 220), P(150, 310)]),
      open("arr1", "mark", [P(144, 100), P(150, 90), P(156, 100)]),
      open("arr2", "mark", [P(144, 300), P(150, 310), P(156, 300)]),
    ];
    const splitGl = detectGrainlineForPiece(piece, splitStrokes);
    expect(splitGl).not.toBeNull();
    expect(splitGl!.arrows).toBe("both");
    expect(splitGl!.start).toEqual(P(150, 90));
    expect(splitGl!.end).toEqual(P(150, 310));
    expect(splitGl!.arrowStrokeIds).toContain("half2");
  });

  it("lists every straight interior line as a candidate, best first", () => {
    const piece = pieces[0];
    const strokes: Stroke[] = [
      open("grain", "mark", [P(150, 70), P(150, 330)]),
      open("arrTop", "mark", [P(144, 80), P(150, 70), P(156, 80)]),
      open("other", "mark", [P(60, 120), P(240, 120)]),
    ];
    const candidates = findGrainlineCandidates(piece, strokes);
    expect(candidates[0].strokeId).toBe("grain");
    expect(candidates.map((c) => c.strokeId)).toContain("other");
  });

  it("uses a chosen line as the grainline, and never a removed one", () => {
    const piece = pieces[0];
    const strokes: Stroke[] = [
      open("grain", "mark", [P(150, 70), P(150, 330)]),
      open("arrTop", "mark", [P(144, 80), P(150, 70), P(156, 80)]),
      open("arrBot", "mark", [P(144, 320), P(150, 330), P(156, 320)]),
      open("other", "mark", [P(60, 120), P(240, 120)]),
    ];
    expect(detectGrainlineForPiece(piece, strokes)!.strokeId).toBe("grain");
    // Chosen wins over a better-scoring line
    expect(detectGrainlineForPiece(piece, strokes, [], new Set(), { chosen: ["other"], removed: [] })!.strokeId).toBe("other");
    // Removed: the next best line takes over if it scores well enough
    const next = detectGrainlineForPiece(piece, strokes, [], new Set(), { chosen: [], removed: ["grain"] });
    expect(next?.strokeId).not.toBe("grain");
    // Removing every line leaves the piece without a grainline
    expect(detectGrainlineForPiece(piece, strokes, [], new Set(), { chosen: [], removed: ["grain", "other"] })).toBeNull();
  });

  it("treats each half of a split grainline as part of it", () => {
    const piece = pieces[0];
    const splitStrokes: Stroke[] = [
      open("half1", "mark", [P(150, 90), P(150, 180)]),
      open("half2", "mark", [P(150, 220), P(150, 310)]),
    ];
    const candidates = findGrainlineCandidates(piece, splitStrokes);
    const joined = candidates.find((c) => c.extraStrokeIds?.length)!;
    const half2 = candidates.find((c) => c.strokeId === "half2")!;
    expect(isPartOfGrainline(half2, joined)).toBe(true);
    expect(isPartOfGrainline(joined, half2)).toBe(false);
    // Removing the joined line removes both halves
    expect(detectGrainlineForPiece(piece, splitStrokes, [], new Set(), { chosen: [], removed: ["half1", "half2"] })).toBeNull();
  });
});

describe("a pattern with a very large number of lines", () => {
  // More lines than a function call can take arguments, which used to overflow the stack.
  const count = 130_000;
  const dashes: Stroke[] = Array.from({ length: count }, (_, i) => {
    const x = (i % 500) * 40;
    const y = Math.floor(i / 500) * 40;
    return { id: `dash${i}`, styleKey: "cut", polylines: [{ points: [{ x, y }, { x: x + 10, y: y + 3 }], closed: false }] };
  });

  it("is searched for pieces without an error", () => {
    const { pieces, openChains } = detectPieces(dashes, ["cut"]);
    expect(pieces).toHaveLength(0);
    expect(openChains).toHaveLength(count);
  }, 60_000);
});
