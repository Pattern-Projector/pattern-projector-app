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
    settings.draftingLines = [{ x1: 0, y1: 0, x2: 100, y2: 100, unit: "in" }];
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

describe("drafted line length", () => {
  it("is the straight length, or the length along the curve", async () => {
    const { draftingLineLength } = await import("./engine");
    expect(draftingLineLength({ x1: 0, y1: 0, x2: 30, y2: 40, unit: "in" })).toBeCloseTo(50, 6);
    // A control point on the chord is still straight.
    expect(draftingLineLength({ x1: 0, y1: 0, x2: 100, y2: 0, cx: 50, cy: 0, unit: "in" })).toBeCloseTo(100, 4);
    // Quadratic from (0,0) via (50,50) to (100,0): exact length ≈ 114.779.
    expect(draftingLineLength({ x1: 0, y1: 0, x2: 100, y2: 0, cx: 50, cy: 50, unit: "in" })).toBeCloseTo(114.779, 2);
  });

  it("sets the length along the curve, keeping the shape and the start", async () => {
    const { draftingLineLength, setDraftingLineLength } = await import("./engine");
    const line = { x1: 10, y1: 20, x2: 110, y2: 20, cx: 60, cy: 70, unit: "in" as const };
    setDraftingLineLength(line, 300);
    expect(draftingLineLength(line)).toBeCloseTo(300, 4);
    expect([line.x1, line.y1]).toEqual([10, 20]);
    // Same shape: the control point stays in the same place relative to the chord.
    expect((line.cx - 10) / (line.x2 - 10)).toBeCloseTo(0.5, 9);
    expect((line.cy - 20) / (line.x2 - 10)).toBeCloseTo(0.5, 9);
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
