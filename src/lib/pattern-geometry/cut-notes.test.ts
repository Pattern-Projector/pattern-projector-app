import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { cutInfoRows, isCutNote, isFoldLabel, parseCutInfo } from "./cut-notes";
import { CUT_WORDS, type CutWordTable } from "./cut-words";

const read = (...texts: string[]) => parseCutInfo(texts.map((text) => ({ text })));
const main = (count: number, onFold = false) => ({ fabric: "main" as const, count, onFold });

describe("reading cutting notes", () => {
  it("reads the usual forms of a count", () => {
    expect(read("Cut 2")?.rows).toEqual([main(2)]);
    expect(read("CUT TWO")?.rows).toEqual([main(2)]);
    expect(read("Cut 1 on fold")?.rows).toEqual([main(1, true)]);
    expect(read("FABRIC: CUT 1 ON THE FOLD")?.rows).toEqual([main(1, true)]);
    expect(read("2x")?.rows).toEqual([main(2)]);
    expect(read("x2")?.rows).toEqual([main(2)]);
    expect(read("×2")?.rows).toEqual([main(2)]);
    expect(read("Cut a pair")).toBeNull();
    expect(read("Cut pair")?.rows).toEqual([main(2)]);
  });

  it("reads a count of pairs, and a cut with x", () => {
    expect(read("Cut 1 Pair Self")?.rows).toEqual([main(2)]);
    expect(read("Cut 2 pairs")?.rows).toEqual([main(4)]);
    expect(read("CUT X2 ON FOLD")?.rows).toEqual([main(2, true)]);
    expect(read("Cut 2x")?.rows).toEqual([main(2)]);
  });

  it("doesn't take size labels for counts", () => {
    // A bare 2X could be a plus size: it's only read when it's all there is, and the counts agree
    expect(read("SIZE 2X")).toBeNull();
    expect(read("1X", "2X", "3X", "Cut 2")?.rows).toEqual([main(2)]);
    expect(read("1X", "2X", "3X")).toBeNull();
    expect(read("2X", "2X")?.rows).toEqual([main(2)]);
    expect(read("2” x 2”")).toBeNull();
  });

  it("reads each fabric of one note as its own row", () => {
    expect(read("Cut 2 fabric, cut 2 interfacing")?.rows).toEqual([main(2), { fabric: "interfacing", count: 2, onFold: false }]);
    expect(read("Cut 1 main and 2 lining")?.rows).toEqual([main(1), { fabric: "lining", count: 2, onFold: false }]);
    expect(read("Cut 2 contrast; cut 4 fusible interfacing")?.rows).toEqual([
      { fabric: "contrast", count: 2, onFold: false },
      { fabric: "interfacing", count: 4, onFold: false },
    ]);
  });

  it("reads a number beside a fabric word, and a count with no fabric as the main fabric", () => {
    expect(read("2 lining")?.rows).toEqual([{ fabric: "lining", count: 2, onFold: false }]);
    expect(read("Cut 3 lining")?.rows).toEqual([{ fabric: "lining", count: 3, onFold: false }]);
    expect(read("Cut 2")?.rows[0].fabric).toBe("main");
  });

  it("keeps the rows of every text in the piece, and the notes as printed", () => {
    const info = read("Front", "Cut 2", "Cut 2 interfacing", "38");
    expect(info?.rows).toEqual([main(2), { fabric: "interfacing", count: 2, onFold: false }]);
    expect(info?.raw).toBe("Cut 2; Cut 2 interfacing");
  });

  it("reads a fabric printed twice once, and doesn't add the counts", () => {
    expect(read("Cut 2", "Cut 2")?.rows).toEqual([main(2)]);
  });

  it("puts every row on the fold when a text only says so, and makes one row when there is none", () => {
    expect(read("Cut 2 fabric, cut 2 interfacing", "Place on fold")?.rows).toEqual([main(2, true), { fabric: "interfacing", count: 2, onFold: true }]);
    expect(read("Cut 2 / on fold")?.rows).toEqual([main(2, true)]);
    expect(read("CUT ON THE FOLD")?.rows).toEqual([main(1, true)]);
  });

  it("finds nothing in text that isn't a note", () => {
    for (const text of ["Front Bodice", "38", "10 x 20", "3cm x 3cm", "Seam allowance 5/8", "Fold line", "1/2 yard"]) {
      expect(read(text), text).toBeNull();
    }
  });

  it("reads rows from what older patterns kept", () => {
    expect(cutInfoRows({ count: 2, onFold: true, material: "self", raw: "" })).toEqual([main(2, true)]);
    expect(cutInfoRows({ onFold: true, raw: "" })).toEqual([main(1, true)]);
    expect(cutInfoRows({ count: 2, material: "lining", raw: "" })).toEqual([{ fabric: "lining", count: 2, onFold: false }]);
    expect(cutInfoRows({ rows: [main(3)], raw: "" })).toEqual([main(3)]);
    expect(cutInfoRows(null)).toEqual([]);
  });

  it("tells a cutting note from a fold label", () => {
    expect(isCutNote("Cut 2")).toBe(true);
    expect(isCutNote("Place on fold")).toBe(true);
    expect(isCutNote("Front Bodice")).toBe(false);
    expect(isFoldLabel("Place on fold")).toBe(true);
    expect(isFoldLabel("CUT ON THE FOLD")).toBe(true);
    expect(isFoldLabel("Fold")).toBe(true);
    expect(isFoldLabel("Cut 1 on fold")).toBe(false);
    expect(isFoldLabel("Cut 2")).toBe(false);
    // The fold words the fold guess had before the table
    expect(isFoldLabel("Placer sur le pli")).toBe(true);
    expect(isFoldLabel("Stoffbruch")).toBe(true);
    expect(isFoldLabel("En el doblez")).toBe(true);
    expect(isFoldLabel("Simple")).toBe(false);
  });

  it("matches a language with no spaces between words by the word alone", () => {
    const zh: CutWordTable = {
      "zh-Hans": { cut: ["裁"], onFold: ["连折"], numbers: { 二: 2 }, fabrics: { main: ["面料"], contrast: [], lining: ["里布"], interfacing: ["衬"] }, wholeWords: false },
    };
    expect(parseCutInfo([{ text: "裁2 面料, 裁二里布连折" }], zh)?.rows).toEqual([
      { fabric: "main", count: 2, onFold: false },
      { fabric: "lining", count: 2, onFold: true },
    ]);
  });
});

describe("cutting words", () => {
  it("has an entry for every language in messages/", () => {
    const dir = path.resolve(__dirname, "../../../messages");
    const languages = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
    expect(languages.length).toBeGreaterThan(0);
    for (const language of languages) {
      expect(Object.keys(CUT_WORDS), `${language} needs cutting words in cut-words.ts`).toContain(language);
      // A language with words for how to cut at all has the whole set
      const words = CUT_WORDS[language];
      for (const key of ["cut", "onFold", "foldLabel", "fabrics", "numbers"] as const) expect(words[key], `${language}.${key}`).toBeTruthy();
    }
  });

  it("has every table other than English on the review list, for exactly the words it has", () => {
    const file = path.resolve(__dirname, "../../../messages/review/machine-translated.json");
    const review = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string[]>;
    const machine = Object.keys(CUT_WORDS).filter((language) => language !== "en");
    expect(Object.keys(review).sort()).toEqual(machine.sort());
    for (const language of machine) {
      const keys = Object.keys(CUT_WORDS[language]).filter((key) => key !== "wholeWords").map((key) => `cutWords.${key}`);
      expect(review[language].sort(), language).toEqual(keys.sort());
    }
  });
});

describe("reading notes in other languages", () => {
  const read = (text: string) => parseCutInfo([{ text }])?.rows.map((r) => `${r.count} ${r.fabric}${r.onFold ? " fold" : ""}`);

  it.each([
    ["fr", "Couper 2 doublure", ["2 lining"]],
    ["fr", "Couper 1 sur le pli", ["1 main fold"]],
    ["de", "2x zuschneiden", ["2 main"]],
    ["de", "Zuschneiden 1x im Stoffbruch", ["1 main fold"]],
    ["de", "2 mal zuschneiden Futter", ["2 lining"]],
    ["es", "Cortar 2 forro", ["2 lining"]],
    ["es", "Cortar 1 en el doblez", ["1 main fold"]],
    ["it", "Tagliare 2 fodera", ["2 lining"]],
    ["it", "Tagliare 1 sulla piega", ["1 main fold"]],
    ["nl", "2 keer knippen voering", ["2 lining"]],
    ["nl", "Knip 1 in de vouw", ["1 main fold"]],
    ["pt-BR", "Cortar 2 forro", ["2 lining"]],
    ["pt-BR", "Cortar 1 na dobra", ["1 main fold"]],
    ["sv", "Klipp 2 foder", ["2 lining"]],
    ["sv", "Klipp 1 mot vik", ["1 main fold"]],
    ["da", "Klip 2 foer", ["2 lining"]],
    ["nb-NO", "Klipp 2 fôr", ["2 lining"]],
    ["cs", "Nastřihnout 2 podšívka", ["2 lining"]],
    ["sl", "Krojiti 2 podloga", ["2 lining"]],
    ["tr", "2 adet kes astar", ["2 lining"]],
    ["zh-Hans", "裁2 里布", ["2 lining"]],
  ] as const)("%s: %s", (_language, text, rows) => {
    expect(read(text)).toEqual(rows);
  });

  it("reads English as it did, whichever other languages are there", () => {
    expect(read("Cut 2 lining, cut 2 interfacing")).toEqual(["2 lining", "2 interfacing"]);
    expect(read("Cut 1 on fold")).toEqual(["1 main fold"]);
    expect(read("10 x 20")).toBeUndefined();
    expect(read("SHORT-LENGTH CUT LINE")).toBeUndefined();
    expect(read("SIZE 2X")).toBeUndefined();
  });
});
