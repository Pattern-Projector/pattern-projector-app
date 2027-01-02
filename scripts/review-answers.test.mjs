import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { gonePicture, nextQuestion, patternsOf, questions, readAnswers, score, withAnswer, withGone, writeAnswers } from "./review-answers.mjs";
import { KINDS, SOURCES } from "./review-kinds.mjs";

const kind = (id) => KINDS.find((k) => k.id === id);
const darts = kind("darts");
const dart = (x, y, low = 99) => ({ at: [x, y], ends: [[x - 9, y + low], [x + 9, y + low]] });
const piece = (items, box = [0, 0, 1000, 1000], more = {}) => ({ box, items, ...more });
const pattern = (...pieces) => [{ file: "a.svg", pieces }];
const say = (k, p, said) => withAnswer({}, k, "a.svg", p, { sure: true, yes: [], no: [], ...said }, "2026-12-29");
const allRight = (p) => say(darts, p, { yes: p.items.map((d) => d.at) });
const whys = (k, answers, ...pieces) => questions(k, answers, pattern(...pieces)).map((q) => q.why);

describe("asking about marks", () => {
  it("asks once, and again only when something new is found", () => {
    const p = piece([dart(200, 200)]);
    expect(whys(darts, {}, p)).toEqual(["found"]);
    expect(whys(darts, allRight(p), p)).toEqual([]);
    // Moved a little: nothing to ask.
    expect(whys(darts, allRight(p), piece([dart(205, 200)], [0, 0, 1010, 1000]))).toEqual([]);
    expect(whys(darts, allRight(p), piece([dart(200, 200), dart(600, 200)]))).toEqual(["changed"]);
  });

  it("doesn't ask again about a false one, or one that wasn't sure", () => {
    const p = piece([dart(200, 200)]);
    expect(whys(darts, say(darts, p, { no: [[200, 200]] }), p)).toEqual([]);
    expect(whys(darts, say(darts, p, { sure: false }), p)).toEqual([]);
  });

  it("asks once more about one that wasn't sure when it's drawn in a clearer way", () => {
    const p = piece([dart(200, 200)]);
    const clearer = { ...darts, look: 2 };
    const unsure = say(darts, p, { sure: false });
    expect(whys(clearer, unsure, p)).toEqual(["found"]);
    expect(whys(clearer, allRight(p), p)).toEqual([]);
    const again = withAnswer(unsure, clearer, "a.svg", p, { sure: false, yes: [], no: [] }, "2026-12-29");
    expect(again.darts["a.svg"]).toHaveLength(1);
    expect(whys(clearer, again, p)).toEqual([]);
  });

  it("asks again when its shape changes, or a missed one is found", () => {
    const p = piece([dart(200, 200)]);
    expect(whys(darts, allRight(p), piece([dart(200, 200, 300)]))).toEqual(["changed"]);
    const missed = say(darts, piece([]), { yes: [[200, 200]] });
    expect(whys(darts, missed, piece([]))).toEqual([]);
    expect(whys(darts, missed, p)).toEqual(["changed"]);
  });

  it("puts pieces with nothing found together, and asks about them every fourth time", () => {
    const at = (i) => [i * 2000, 0, i * 2000 + 1000, 1000];
    const some = [0, 1, 2, 3].map((i) => piece([dart(i * 2000 + 200, 200)], at(i), { unsure: i === 3 }));
    const left = questions(darts, {}, pattern(...some, piece([], at(4)), piece([], at(5))));
    expect(left.map((q) => [q.why, q.pieces.length])).toEqual([["unsure", 1], ["found", 1], ["found", 1], ["found", 1], ["none", 2]]);
    expect([0, 1, 2, 3, 4].map((given) => nextQuestion(left, given).why)).toEqual(["unsure", "unsure", "unsure", "none", "unsure"]);
    expect(nextQuestion([], 3)).toBeNull();
  });

  it("goes to the patterns with the fewest answers first", () => {
    const p = piece([dart(200, 200)]);
    const other = piece([dart(3200, 200)], [3000, 0, 4000, 1000]);
    expect(questions(darts, allRight(p), [{ file: "a.svg", pieces: [p, other] }, { file: "b.svg", pieces: [p] }]).map((q) => q.file)).toEqual(["b.svg", "a.svg"]);
  });
});

describe("scoring marks", () => {
  it("sees one lost and a false one found, though the count is the same", () => {
    const { worse, right, missed } = score(darts, allRight(piece([dart(200, 200)])), pattern(piece([dart(700, 700)])));
    expect([right, missed]).toEqual([0, 1]);
    expect(worse).toEqual(["a.svg: a dart you confirmed is lost, at 3,3 in"]);
  });

  it("counts one it never found as missed, not worse, and as better once it's found", () => {
    const answers = say(darts, piece([]), { yes: [[200, 200]] });
    expect(score(darts, answers, pattern(piece([])))).toMatchObject({ missed: 1, worse: [], better: [] });
    const now = score(darts, answers, pattern(piece([dart(200, 200)])));
    expect(now).toMatchObject({ right: 1, worse: [], better: ["a.svg: a missed dart is found, at 3,3 in"] });
    // Once that's saved, losing it again is worse.
    expect(score(darts, now.saved, pattern(piece([]))).worse).toHaveLength(1);
  });

  it("scores one in the wrong shape apart, and notices when a right one changes", () => {
    const p = piece([dart(200, 200)]);
    const wrong = say(darts, p, { yes: [[200, 200]], misshapen: [[200, 200]] });
    expect(score(darts, wrong, pattern(p))).toMatchObject({ right: 0, misshapen: 1, worse: [] });
    expect(score(darts, wrong, pattern(piece([dart(200, 200, 300)])))).toMatchObject({ misshapen: 0, worse: [] });
    expect(score(darts, allRight(p), pattern(piece([dart(200, 200, 300)]))).worse).toEqual(["a.svg: a dart you confirmed has changed shape, at 3,3 in"]);
  });

  it("notices when a piece isn't found at all", () => {
    expect(score(darts, allRight(piece([dart(200, 200)])), pattern()).worse).toEqual(["a.svg: a dart you confirmed is lost, at 3,3 in"]);
  });

  it("matches a missed line or piece to where it was clicked", () => {
    const line = [[100, 100], [100, 900]];
    const grain = kind("grain");
    const found = piece([{ at: [100, 500], ends: line, line }]);
    expect(score(grain, say(grain, piece([]), { yes: [[105, 200]] }), pattern(found))).toMatchObject({ right: 1, better: [expect.any(String)] });
    const pieces = kind("pieces");
    const square = [[0, 0], [900, 0], [900, 900], [0, 900], [0, 0]];
    const whole = piece([{ at: [450, 450], ends: [0, 0, 900, 900, 900, 3600], line: square }]);
    expect(score(pieces, say(pieces, piece([]), { yes: [[100, 800]] }), pattern(whole)).right).toBe(1);
  });
});

describe("whole pictures and lists", () => {
  const sizes = kind("sizes");
  const outline = (key, w) => ({ key, ends: [0, 0, w, 1000, w, 2 * w + 2000] });
  const said = (right) => say(sizes, piece([outline("1", 900), outline("2", 1000)]), { right, places: [] });

  it("asks again only when what's shown changes, and says so if it was right", () => {
    const same = piece([outline("1", 901), outline("2", 1000)]);
    const other = piece([outline("1", 900), outline("2", 1040)]);
    expect(whys(sizes, said(true), same)).toEqual([]);
    expect(whys(sizes, said(true), other)).toEqual(["changed"]);
    expect(whys(sizes, said(true), piece([outline("1", 900)]))).toEqual(["changed"]);
    expect(score(sizes, said(true), pattern(same))).toMatchObject({ right: 1, worse: [] });
    expect(score(sizes, said(true), pattern(other))).toMatchObject({ right: 0, worse: [expect.stringContaining("changed since you said it was right")] });
    expect(score(sizes, said(false), pattern(other))).toMatchObject({ worse: [], better: [expect.any(String)] });
  });

  it("knows a line of a list by its words", () => {
    const notes = kind("notes");
    const note = (key, read) => ({ key, items: [{ key: read }] });
    const answers = say(notes, note("Cut 2", "2 fabric"), { right: true, places: [] });
    expect(whys(notes, answers, note("Cut 2", "2 fabric"), note("Cut 1", "1 fabric"))).toEqual(["found"]);
    expect(score(notes, answers, pattern(note("Cut 2", "not read"))).worse).toEqual(["a.svg: changed since you said it was right “Cut 2”"]);
  });
});

describe("pieces nearly in the same place", () => {
  const [one, two] = [1000, 990].map((w) => piece([{ key: "outline", ends: [0, 0, w, 1000, 4 * w] }], [0, 0, w, 1000]));
  const both = [one, two];
  const about = (k, answers, p, said) => withAnswer(answers, k, "a.svg", p, { sure: true, ...said }, "2026-12-29", both);

  it("keeps an answer for each", () => {
    const k = kind("clean-up");
    const wrong = about(k, {}, one, { right: false, places: [[5, 5]] });
    expect(questions(k, wrong, pattern(...both)).flatMap((q) => q.pieces.map((p) => p.index))).toEqual([1]);
    const answers = about(k, wrong, two, { right: true, places: [] });
    expect(questions(k, answers, pattern(...both))).toEqual([]);
    expect(score(k, answers, pattern(...both))).toMatchObject({ right: 1, wrong: 1, looked: 2 });
    // Said again, it takes the place of its own.
    expect(score(k, about(k, answers, one, { right: true, places: [] }), pattern(...both))).toMatchObject({ right: 2, wrong: 0, looked: 2 });
  });

  it("takes what was said of the marks on one for the other", () => {
    const marked = both.map((p) => ({ ...p, items: [dart(200, 200)] }));
    expect(whys(darts, allRight(marked[0]), ...marked)).toEqual([]);
  });
});

describe("things that are gone", () => {
  const sizes = kind("sizes");
  const sized = (w, box = [0, 0, w, 1000]) => piece([{ key: "1", ends: [0, 0, w, 1000, w, 2 * w + 2000] }], box);
  const right = { right: true, places: [] };
  const goneNow = (k, answers, ...pieces) => questions(k, answers, pattern(...pieces)).find((q) => q.why === "gone")?.gone;

  it("asks once about a dart that's lost, and forgets it if that's right", () => {
    const answers = allRight(piece([dart(200, 200), dart(600, 200)]));
    const left = piece([dart(200, 200)]);
    const gone = goneNow(darts, answers, left);
    expect(gone).toMatchObject([{ answer: 0, thing: 1, at: [600, 200] }]);
    const said = (should, sure = true) => withGone(answers, darts, "a.svg", [{ ...gone[0], should }], sure);
    for (const now of [said(false), said(true), said(false, false)]) {
      expect(whys(darts, now, left)).toEqual([]);
      expect(score(darts, now, pattern(left)).worse).toEqual([]);
    }
    expect(score(darts, said(false), pattern(left))).toMatchObject({ right: 1, missed: 0 });
    expect(score(darts, said(true), pattern(left))).toMatchObject({ right: 1, missed: 1 });
    expect(score(darts, said(false, false), pattern(left))).toMatchObject({ right: 1, missed: 0 });
    // Found again after all, it's asked about if it was forgotten, and better if it was missed.
    expect(whys(darts, said(false), piece([dart(200, 200), dart(600, 200)]))).toEqual(["changed"]);
    expect(score(darts, said(true), pattern(piece([dart(200, 200), dart(600, 200)]))).better).toHaveLength(1);
  });

  it("asks once about a whole piece", () => {
    const answers = say(sizes, sized(900), right);
    const other = sized(500, [5000, 0, 5500, 1000]);
    const now = withAnswer(answers, sizes, "a.svg", other, { sure: true, ...right }, "2026-12-30", [other]);
    expect(goneNow(sizes, now, other)).toMatchObject([{ answer: 0, thing: null, box: [0, 0, 900, 1000] }]);
    expect(score(sizes, now, pattern(other)).worse).toEqual(["a.svg: gone, and you said it was right"]);
    const said = (should, sure = true) => withGone(now, sizes, "a.svg", [{ answer: 0, thing: null, should }], sure);
    for (const then of [said(false), said(true), said(false, false)]) {
      expect(whys(sizes, then, other)).toEqual([]);
      expect(score(sizes, then, pattern(other)).worse).toEqual([]);
    }
    expect([said(false), said(true), said(false, false)].map((a) => score(sizes, a, pattern(other)).wrong)).toEqual([0, 1, 0]);
  });

  it("doesn't count or ask about something wrong that's gone", () => {
    const answers = say(sizes, sized(900), { right: false, places: [] });
    expect(questions(sizes, answers, pattern())).toEqual([]);
    expect(score(sizes, answers, pattern())).toMatchObject({ looked: 0, wrong: 0, worse: [] });
  });

  it("asks about a changed piece in its place instead, and puts that answer in place of the old one", () => {
    const answers = say(sizes, sized(900), right);
    const bigger = sized(1300);
    expect(whys(sizes, answers, bigger)).toEqual(["found"]);
    const now = withAnswer(answers, sizes, "a.svg", bigger, { sure: true, ...right }, "2026-12-30", [bigger]);
    expect(now.sizes["a.svg"]).toHaveLength(1);
    expect(score(sizes, now, pattern(bigger))).toMatchObject({ right: 1, wrong: 0, worse: [] });
  });

  it("says when what's in its place has been answered since", () => {
    // From before a new answer took the place of the old one.
    const [old, bigger] = [sized(900), sized(1300)];
    const list = [old, bigger].flatMap((p) => say(sizes, p, right).sizes["a.svg"]);
    expect(goneNow(sizes, { sizes: { "a.svg": list } }, bigger)).toMatchObject([{ answer: 0, again: true }]);
    expect(goneNow(sizes, { sizes: { "a.svg": list } }, sized(500, [5000, 0, 5500, 1000]))).toMatchObject([{ answer: 0, again: false }, { answer: 1, again: false }]);
  });

  it("draws each where it was", () => {
    const { ends } = dart(200, 200);
    const from = { pieces: [], kinds: { pieces: [{ box: [0, 0, 500, 500], lines: "M0 0L500 500", items: [] }] } };
    expect(gonePicture([{ box: [100, 100, 900, 400] }, { box: [0, 0, 500, 500], at: [200, 200], ends }], from)).toEqual({
      box: [0, 0, 900, 500],
      lines: "M0 0L500 500",
      items: [{ at: [500, 250], d: "M100 100H900V400H100Z" }, { at: [200, 200], d: "M191 299L200 200L209 299" }],
    });
  });
});

describe("the answers file", () => {
  it("reads the first answers, which were only about darts, and what it writes", () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "answers-")), "answers.json");
    expect(readAnswers(file)).toEqual({});
    const p = piece([dart(200, 200)]);
    const first = { box: p.box, sure: true, darts: [{ at: [200, 200], found: true, legs: dart(200, 200).ends, shape: "right" }], notDarts: [{ at: [500, 500], found: true }], date: "2026-12-29" };
    fs.writeFileSync(file, JSON.stringify({ darts: { "a.svg": [first] } }));
    const answers = readAnswers(file);
    expect(whys(darts, answers, p)).toEqual([]);
    expect(score(darts, answers, pattern(p))).toMatchObject({ right: 1, wrong: 0 });
    writeAnswers(file, answers);
    expect(readAnswers(file)).toEqual(answers);
  });

  it("puts what's drawn under each piece with what was found on it", () => {
    const source = [{ file: "a.svg", pieces: [{ box: [0, 0, 1, 1], lines: "M0 0" }], kinds: { darts: [{ piece: 0, items: [] }] } }];
    expect(patternsOf(darts, source)).toEqual([{ file: "a.svg", pieces: [{ box: [0, 0, 1, 1], lines: "M0 0", piece: 0, items: [] }] }]);
    expect(patternsOf(kind("sizes"), source)[0].pieces).toEqual([]);
  });

  it("has a source for each kind", () => {
    expect(KINDS.filter((k) => !SOURCES[k.source])).toEqual([]);
  });
});
