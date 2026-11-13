import { describe, it, expect } from "vitest";
import { mmul, transformPoint, getPerspectiveTransform, Point, Matrix3x3 } from "./engine";

describe("project-engine matrix math", () => {
  it("multiplies 3x3 matrices correctly", () => {
    const a: Matrix3x3 = [
      1, 2, 3,
      4, 5, 6,
      7, 8, 9
    ];
    const b: Matrix3x3 = [
      9, 8, 7,
      6, 5, 4,
      3, 2, 1
    ];
    
    const result = mmul(a, b);
    
    // row 1: 1*9 + 2*6 + 3*3 = 9 + 12 + 9 = 30
    // row 2: 4*9 + 5*6 + 6*3 = 36 + 30 + 18 = 84
    // row 3: 7*9 + 8*6 + 9*3 = 63 + 48 + 27 = 138
    expect(result).toEqual([
      30, 24, 18,
      84, 69, 54,
      138, 114, 90
    ]);
  });

  it("transforms a point correctly with translation", () => {
    // Translation matrix tx=10, ty=20
    const m: Matrix3x3 = [
      1, 0, 10,
      0, 1, 20,
      0, 0, 1
    ];
    const p: Point = { x: 5, y: 5 };
    const result = transformPoint(p, m);
    expect(result).toEqual({ x: 15, y: 25 });
  });

  it("transforms a point correctly with scale", () => {
    // Scale matrix sx=2, sy=3
    const m: Matrix3x3 = [
      2, 0, 0,
      0, 3, 0,
      0, 0, 1
    ];
    const p: Point = { x: 5, y: 5 };
    const result = transformPoint(p, m);
    expect(result).toEqual({ x: 10, y: 15 });
  });

  it("calculates a perspective transform matrix between 4 points", () => {
    const src: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
      { x: 100, y: 100 }
    ];
    // Scale by 2 and translate by 10
    const dst: Point[] = [
      { x: 10, y: 10 },
      { x: 210, y: 10 },
      { x: 10, y: 210 },
      { x: 210, y: 210 }
    ];
    
    const transform = getPerspectiveTransform(src, dst);
    
    // Apply transform to original points to verify
    for (let i = 0; i < 4; i++) {
      const p = transformPoint(src[i], transform);
      expect(p.x).toBeCloseTo(dst[i].x, 3);
      expect(p.y).toBeCloseTo(dst[i].y, 3);
    }
  });

  it("does not leak drafting rectangles, lines, or texts into global PROJECT_SETTINGS and clears them on resetPatternState", async () => {
    const { settings, saveSettings, resetPatternState } = await import("./engine");
    const { STORAGE_KEYS } = await import("@/lib/storage-keys");

    settings.rectangles = [{ x: 10, y: 10, w: 50, h: 50, unit: "in" }];
    settings.draftingLines = [{ nodes: [{ x: 0, y: 0 }, { x: 100, y: 100 }], unit: "in" }];
    settings.draftingTexts = [{ id: "t1", x: 5, y: 5, text: "Test", fontSize: 12, unit: "in" }];

    await saveSettings();

    const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.PROJECT_SETTINGS) || "{}");
    expect(stored.rectangles).toBeUndefined();
    expect(stored.draftingLines).toBeUndefined();
    expect(stored.draftingTexts).toBeUndefined();

    resetPatternState();
    expect(settings.rectangles).toEqual([]);
    expect(settings.draftingLines).toEqual([]);
    expect(settings.draftingTexts).toEqual([]);
  });
});

describe("drafted lines (the pen)", () => {
  const line = (pts: number[][], closed = false): import("./engine").DraftingLine => ({
    nodes: pts.map(([x, y]) => ({ x, y })),
    ...(closed ? { closed } : {}),
    unit: "in",
  });

  it("measures straight segments, curves, and the way round a closed shape", async () => {
    const { draftingLineLength } = await import("./engine");
    expect(draftingLineLength(line([[0, 0], [30, 40]]))).toBeCloseTo(50, 6);
    // A closed 30×40 right triangle: 30 + 50 + 40.
    expect(draftingLineLength(line([[0, 0], [30, 0], [0, 40]], true))).toBeCloseTo(120, 6);
    // Handles along the chord are still straight.
    const along = line([[0, 0], [90, 0]]);
    along.nodes[0].out = { x: 30, y: 0 };
    along.nodes[1].in = { x: 60, y: 0 };
    expect(draftingLineLength(along)).toBeCloseTo(90, 4);
  });

  it("moves a node's handles with it", async () => {
    const { pullDraftingHandles, moveDraftingNode } = await import("./engine");
    const l = line([[0, 0], [100, 0], [200, 0]]);
    pullDraftingHandles(l, 1, { x: 130, y: 40 });
    expect(l.nodes[1]).toMatchObject({ out: { x: 130, y: 40 }, in: { x: 70, y: -40 }, smooth: true });
    moveDraftingNode(l, 1, { x: 110, y: 5 });
    expect(l.nodes[1].out).toEqual({ x: 140, y: 45 });
  });

  it("switches a node between a corner and a smooth curve", async () => {
    const { toggleDraftingNodeSmooth } = await import("./engine");
    const l = line([[0, 0], [90, 90], [180, 0]]);
    toggleDraftingNodeSmooth(l, 1);
    // Handles run parallel to the line between its neighbours, a third of the way to each.
    expect(l.nodes[1].in!.y).toBeCloseTo(90, 9);
    expect(l.nodes[1].out!.x).toBeCloseTo(90 + Math.hypot(90, 90) / 3, 9);
    expect(l.nodes[1].smooth).toBe(true);
    toggleDraftingNodeSmooth(l, 1);
    expect(l.nodes[1]).toEqual({ x: 90, y: 90 });
  });

  it("bends a segment through waymarks, keeps them with its ends, and takes them away", async () => {
    const { addDraftingWaymark, moveDraftingWaymark, removeDraftingWaymark, draftingWaymarks, nearestOnDraftingLine, moveDraftingNode, draftingSegment, straightenDraftingSegment, normalizeDraftingLines } = await import("./engine");
    const l = line([[0, 0], [90, 0], [90, 90]]);
    expect(addDraftingWaymark(l, 0, { x: 45, y: 30 })).toBe(0);
    // The segment goes through it; the other segment's straight and has none.
    expect(nearestOnDraftingLine(l, { x: 45, y: 30 })!.distance).toBeLessThan(0.5);
    expect(draftingSegment(l, 1).straight).toBe(true);
    expect(draftingWaymarks(l, 1)).toEqual([]);

    // A second one, grabbed nearer the start, goes first.
    expect(addDraftingWaymark(l, 0, { x: 20, y: 20 }, { x: 20, y: 15 })).toBe(0);
    expect(draftingWaymarks(l, 0).map((p) => Math.round(p.x))).toEqual([20, 45]);

    moveDraftingWaymark(l, 0, 1, { x: 60, y: 25 });
    expect(nearestOnDraftingLine(l, { x: 60, y: 25 })!.distance).toBeLessThan(1);

    // Moving the end node takes the waymarks with it, and the segment still goes through them.
    moveDraftingNode(l, 1, { x: 180, y: 0 });
    const [w0, w1] = draftingWaymarks(l, 0);
    expect(w1.x).toBeCloseTo(120, 6);
    expect(nearestOnDraftingLine(l, w0)!.distance).toBeLessThan(1);

    // Kept when saved and loaded.
    expect(normalizeDraftingLines(JSON.parse(JSON.stringify([l])))[0].waymarks).toEqual(l.waymarks);

    removeDraftingWaymark(l, 0, 0);
    expect(draftingWaymarks(l, 0)).toHaveLength(1);
    straightenDraftingSegment(l, 0);
    expect(draftingSegment(l, 0).straight).toBe(true);
    expect(l.waymarks).toBeUndefined();
  });

  it("sets the length by scaling about the first node, keeping the shape", async () => {
    const { draftingLineLength, setDraftingLineLength, pullDraftingHandles } = await import("./engine");
    const l = line([[10, 20], [110, 20]]);
    pullDraftingHandles(l, 1, { x: 140, y: 50 });
    setDraftingLineLength(l, 300);
    expect(draftingLineLength(l)).toBeCloseTo(300, 4);
    expect(l.nodes[0]).toEqual({ x: 10, y: 20 });
  });

  it("reads lines saved by the old line tool and the earlier pen as the same curves", async () => {
    const { normalizeDraftingLines, draftingLinePathD, draftingLineLength } = await import("./engine");
    const [old, curved, earlierPen, bad] = normalizeDraftingLines([
      { x1: 0, y1: 0, x2: 100, y2: 0, unit: "cm", lineWeight: 3 },
      { x1: 0, y1: 0, x2: 100, y2: 0, cx: 50, cy: 50, unit: "in" },
      { points: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 0, y: 40 }], bends: [null, null, null], closed: true, unit: "in" },
      { x1: "nope" },
    ]);
    expect(old).toEqual({ nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }], unit: "cm", lineWeight: 3 });
    // The quadratic through (50,50) from (0,0) to (100,0) is ≈ 114.779 long.
    expect(draftingLineLength(curved)).toBeCloseTo(114.779, 2);
    expect(earlierPen.closed).toBe(true);
    expect(draftingLinePathD(earlierPen)).toBe("M 0 0 L 30 0 L 0 40 L 0 0 Z");
    expect(bad).toBeUndefined();
  });
});

describe("drafted text box", () => {
  it("turns and resizes around the middle of its box", async () => {
    const { draftingTextCenter, transformDraftingTextAboutCenter, draftingTextBox } = await import("./engine");
    const t: import("./engine").DraftingText = { id: "a", x: 100, y: 200, text: "Front\nCut 2", fontSize: 40, unit: "in" };
    const c0 = draftingTextCenter(t);
    transformDraftingTextAboutCenter(t, { rotation: 90 });
    expect(draftingTextCenter(t).x).toBeCloseTo(c0.x, 6);
    expect(draftingTextCenter(t).y).toBeCloseTo(c0.y, 6);
    transformDraftingTextAboutCenter(t, { fontSize: 80 });
    expect(draftingTextCenter(t).x).toBeCloseTo(c0.x, 6);
    expect(draftingTextCenter(t).y).toBeCloseTo(c0.y, 6);
    expect(t.rotation).toBe(90);
    // Two lines: the box reaches one line height below the first.
    const b = draftingTextBox(t);
    expect(b.lines).toEqual(["Front", "Cut 2"]);
    expect(b.y1 - b.y0).toBeCloseTo(2 * 1.2 * 80 + 2 * 0.15 * 80, 6);
    transformDraftingTextAboutCenter(t, { rotation: -30 });
    expect(t.rotation).toBe(330);
  });
});
