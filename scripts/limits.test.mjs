import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { compareFound, compareItems, judge } from "./limits-compare.mjs";
import { LIMITS, limitsPlugin, moved } from "./limits.mjs";

const limit = (id) => LIMITS.find((l) => l.id === id);

describe("the list of limits", () => {
  it("has the options, single numbers and pairs, with what each is for", () => {
    expect(limit("pieces:DEFAULT_PIECE_OPTIONS.minPieceArea")).toMatchObject({ value: 5184, kind: "plain" });
    expect(limit("piece-darts:DASH_GAP[1]").value).toBe(40);
    expect(limit("auto-stitch:POS_TOLERANCE").about).toContain("How far off a line can land");
    expect(limit("seam-allowance:SAMPLES")).toBeUndefined();
  });

  it("moves a limit by a share of itself, one near 1 by its distance from 1, and a count by one", () => {
    expect(moved({ value: 10, kind: "plain" }, 0.25)).toBe(12.5);
    expect(moved({ value: 10, kind: "plain" }, -0.1)).toBe(9);
    expect(moved({ value: 0.9, kind: "from one" }, 0.1)).toBeCloseTo(0.91);
    expect(moved({ value: 0.9, kind: "from one" }, -0.1)).toBeCloseTo(0.89);
    expect(moved({ value: 1.2, kind: "from one" }, 0.25)).toBeCloseTo(1.25);
    expect(moved({ value: 3, kind: "count" }, -0.25)).toBe(2);
  });

  it("asks for each limit's value as its file is loaded, and leaves the number there when there's nothing to ask", () => {
    const file = "src/lib/pattern-geometry/short-sizes.ts";
    const code = limitsPlugin().transform(fs.readFileSync(file, "utf8"), `${process.cwd()}/${file}`);
    expect(code).toContain('const NEXT_SIZE = (globalThis.limitValue ? globalThis.limitValue("short-sizes:NEXT_SIZE", 72) : 72);');
    expect(code).toContain("const STEP = 8;");
  });
});

describe("comparing what's found", () => {
  const piece = (x, wide = 100) => ({ ends: [x, 0, x + wide, 100, 2 * wide + 200, Math.sqrt(100 * wide)] });
  it("tells what's lost, found and in another shape", () => {
    expect(compareItems("pieces", [piece(0), piece(200)], [piece(0), piece(200)])).toEqual({ lost: 0, found: 0, reshaped: 0, renamed: 0 });
    expect(compareItems("pieces", [piece(0), piece(200)], [piece(0, 90), piece(600)])).toEqual({ lost: 1, found: 1, reshaped: 1, renamed: 0 });
    expect(compareFound({ pieces: [{ items: [piece(0)] }] }, { pieces: [{ items: [] }] })).toEqual({ pieces: { lost: 1 } });
  });

  it("says a confirmed dart that's lost is worse, one that was missed and is found better, and a new one nobody saw worse", () => {
    const found = (...places) => ({ pieces: [{ box: [0, 0, 500, 500] }], kinds: { darts: [{ piece: 0, items: places.map((at) => ({ at, ends: [[at[0], 0], [at[0] + 20, 0]] })) }] } });
    const answers = { darts: { a: [{ box: [0, 0, 500, 500], sure: true, yes: [{ at: [100, 100], found: true, ends: [[100, 0], [120, 0]], shape: "right" }, { at: [300, 100], found: false, ends: null, shape: null }], no: [] }] } };
    expect(judge(answers, "a", found([100, 100]), found([100, 100]))).toEqual({});
    expect(judge(answers, "a", found([100, 100]), found())).toEqual({ darts: { better: 0, worse: 1, unclear: 0 } });
    expect(judge(answers, "a", found([100, 100]), found([100, 100], [300, 100]))).toEqual({ darts: { better: 1, worse: 0, unclear: 0 } });
    expect(judge(answers, "a", found([100, 100]), found([100, 100], [200, 400]))).toEqual({ darts: { better: 0, worse: 1, unclear: 0 } });
  });
});
