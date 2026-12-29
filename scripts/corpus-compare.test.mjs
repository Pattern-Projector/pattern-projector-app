import { describe, expect, it } from "vitest";
import { baselineText, compareCounts, updatedBaseline } from "./corpus-compare.mjs";

const all = () => true;
const run = (n, better) => ({ grade: { "a.svg": { things: { n, better } } } });
const saved = { grade: { "a.svg": { things: 5 } } };

describe("comparing corpus counts with the baseline", () => {
  it("says nothing when nothing changed", () => {
    expect(compareCounts(saved, run(5, "more"), all)).toEqual({ worse: [], better: [], notes: [] });
  });

  it("knows which way is worse, and takes any change as worse when it can't tell", () => {
    const line = (n) => [`grade: a.svg: things went from 5 to ${n}`];
    expect(compareCounts(saved, run(4, "more"), all).worse).toEqual(line(4));
    expect(compareCounts(saved, run(6, "more"), all)).toMatchObject({ worse: [], better: line(6) });
    expect(compareCounts(saved, run(6, "less"), all).worse).toEqual(line(6));
    expect(compareCounts(saved, run(4, "less"), all)).toMatchObject({ worse: [], better: line(4) });
    expect(compareCounts(saved, run(4, "same"), all).worse).toEqual(line(4));
    expect(compareCounts(saved, run(6, "same"), all).worse).toEqual(line(6));
  });

  it("fails for a pattern that stops finishing, but not one that never did", () => {
    expect(compareCounts(saved, { grade: { "a.svg": null } }, all).worse).toEqual(["grade: a.svg: didn't finish"]);
    expect(compareCounts(saved, { grade: {} }, all).worse).toEqual(["grade: a.svg: didn't finish"]);
    expect(compareCounts({ grade: { "a.svg": null } }, { grade: { "a.svg": null } }, all).worse).toEqual([]);
    expect(compareCounts({ grade: { "a.svg": null } }, run(5, "more"), all).better).toEqual(["grade: a.svg: finishes now"]);
  });

  it("only mentions patterns added or taken out", () => {
    expect(compareCounts({}, run(5, "more"), all)).toEqual({ worse: [], better: [], notes: ["grade: not in the baseline yet: a.svg"] });
    expect(compareCounts(saved, { grade: {} }, () => false)).toEqual({ worse: [], better: [], notes: ["grade: a.svg: no longer in the corpus"] });
  });

  it("leaves out a count that moves without anything being wrong", () => {
    const notes = { "cutting notes to ask about": { n: 7, better: "same" } };
    const was = { "review-notes": { "a.svg": { "cutting notes to ask about": 6 } } };
    expect(compareCounts(was, { "review-notes": { "a.svg": notes } }, all)).toEqual({ worse: [], better: [], notes: [] });
    expect(updatedBaseline(was, { "review-notes": { "a.svg": notes } })).toEqual({ "review-notes": { "a.svg": {} } });
  });

  it("updates only the evals that ran, and reads back the same", () => {
    const next = updatedBaseline({ ...saved, dart: { "b.svg": null } }, run(7, "more"));
    expect(next).toEqual({ dart: { "b.svg": null }, grade: { "a.svg": { things: 7 } } });
    expect(JSON.parse(baselineText(next))).toEqual(next);
  });
});
