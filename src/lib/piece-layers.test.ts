import { describe, it, expect } from "vitest";
import { isShownOnPiece, setPieceLayers, withoutPieceLayers } from "./piece-layers";
import { ORIGINAL_LINES_LAYER, type PieceLayers } from "./pattern-layers";

const SIZES = ["s4", "s5", "s6"];
const layers = (shown: string[]) => [...SIZES, "notches", "text"].map((id) => ({ id, name: id, visible: shown.includes(id) }));
const FOUR = layers(["s4", "notches", "text"]);
const shownOn = (piece: string, own: PieceLayers, pattern = FOUR) => pattern.filter((l) => isShownOnPiece(l, piece, own)).map((l) => l.id);
const change = (own: PieceLayers, piece: string, ids: string[], visible: boolean, pattern = FOUR) =>
  setPieceLayers(own, { piece, ids, visible }, pattern, SIZES);
/** The sleeve on size 5, with the pattern on 4. */
const sleeveOnFive = () => change(change({}, "Sleeve", ["s4"], false), "Sleeve", ["s5"], true);

describe("a piece's own layers", () => {
  it("follow the pattern until the piece is changed", () => {
    expect(shownOn("Sleeve", {})).toEqual(["s4", "notches", "text"]);
    const own = sleeveOnFive();
    expect(shownOn("Sleeve", own)).toEqual(["s5", "notches", "text"]);
    expect(shownOn("Skirt", own)).toEqual(["s4", "notches", "text"]);
  });

  it("keep all the sizes once one is changed, while other layers still follow", () => {
    const own = sleeveOnFive();
    expect(shownOn("Sleeve", own, layers(["s6", "text"]))).toEqual(["s5", "text"]);
  });

  it("keep other layers one by one", () => {
    const own = change({}, "Sleeve", ["notches"], false);
    expect(own).toEqual({ Sleeve: { notches: false } });
    expect(shownOn("Sleeve", own, layers(["s6", "notches"]))).toEqual(["s6"]);
  });

  it("are dropped when the piece is changed back to match", () => {
    const own = change(sleeveOnFive(), "Sleeve", ["notches"], false);
    const sizesBack = change(change(own, "Sleeve", ["s5"], false), "Sleeve", ["s4"], true);
    expect(sizesBack).toEqual({ Sleeve: { notches: false } });
    expect(change(sizesBack, "Sleeve", ["notches"], true)).toEqual({});
  });

  it("change several at once, and are cleared for one piece", () => {
    const all = FOUR.map((l) => l.id);
    const own = change(sleeveOnFive(), "Skirt", all, false);
    expect(shownOn("Skirt", own)).toEqual([]);
    expect(withoutPieceLayers(own, "Skirt")).toEqual(sleeveOnFive());
  });

  it("leave out the pattern's old outlines", () => {
    const pattern = [...FOUR, { id: ORIGINAL_LINES_LAYER, name: "Original lines", visible: false }];
    expect(change({}, "Sleeve", [ORIGINAL_LINES_LAYER], true, pattern)).toEqual({});
    expect(isShownOnPiece(pattern.at(-1)!, "Sleeve", { Sleeve: { [ORIGINAL_LINES_LAYER]: true } })).toBe(false);
  });
});
