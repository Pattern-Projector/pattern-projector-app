import { describe, it, expect } from "vitest";
import { guessSizes, nextSizeName } from "./sizes";

/** Layers named as given, each with its own id. */
const layers = (...names: string[]) => names.map((name, i) => ({ id: `layer-${i}`, name }));
const names = (...given: string[]) => guessSizes(layers(...given)).map((s) => s.name);

describe("guessSizes", () => {
  it("orders numbered sizes, with 00 before 0", () => {
    expect(names("16", "14", "12", "10", "8", "6", "4", "2", "0", "00")).toEqual(["00", "0", "2", "4", "6", "8", "10", "12", "14", "16"]);
  });

  it("orders letter sizes, from XXS to 6XL", () => {
    expect(names("XL", "6XL", "M", "XS", "2XL", "S", "XXS", "L", "3XL")).toEqual(["XXS", "XS", "S", "M", "L", "XL", "2XL", "3XL", "6XL"]);
  });

  it("counts XXL and 2XL as the same size", () => {
    expect(names("XXL", "XL", "3XL")).toEqual(["XL", "XXL", "3XL"]);
  });

  it("puts the plus sizes after the letter sizes", () => {
    expect(names("XL", "1X", "2X", "3X", "TEXT", "XXS", "XS", "S", "M", "L")).toEqual(["XXS", "XS", "S", "M", "L", "XL", "1X", "2X", "3X"]);
  });

  it("reads sizes named with Size", () => {
    expect(names("Info", "Size 10", "Size 6", "Size 8", "size 12")).toEqual(["Size 6", "Size 8", "Size 10", "size 12"]);
  });

  it("reads one size that fits two, by the first", () => {
    expect(names("--", "Size 8/10", "Size 0/2", "Size 4/6", "Thank you!")).toEqual(["Size 0/2", "Size 4/6", "Size 8/10"]);
    expect(names("L/XL", "XS/S", "M")).toEqual(["XS/S", "M", "L/XL"]);
  });

  it("orders cup sizes by number, then cup", () => {
    expect(names("14D", "12C", "14C", "12D", "12DD")).toEqual(["12C", "12D", "12DD", "14C", "14D"]);
  });

  it("leaves out layers that aren't sizes", () => {
    expect(names("ALLSIZES", "LABELS", "Pattern", "Piece 1", "P6", "4", "2")).toEqual(["2", "4"]);
  });

  it("names a layer inside another by its own name", () => {
    expect(guessSizes([{ id: "a", name: "Pattern / 12" }, { id: "b", name: "Pattern / 10" }])).toEqual([
      { id: "b", name: "10" },
      { id: "a", name: "12" },
    ]);
  });

  it("keeps the layers' order when sizes are named in more than one way", () => {
    expect(names("L", "10", "S", "8")).toEqual(["L", "10", "S", "8"]);
  });

  it("keeps each size's layer", () => {
    expect(guessSizes(layers("8", "6")).map((s) => s.id)).toEqual(["layer-1", "layer-0"]);
  });
});

describe("guessSizes, more ways of naming sizes", () => {
  it("puts toddler sizes before the numbered sizes after them", () => {
    expect(names("14", "12", "10", "8", "6", "5T", "4T", "3T", "2T", "TITLES")).toEqual(["2T", "3T", "4T", "5T", "6", "8", "10", "12", "14"]);
  });

  it("takes layers named A, B, C… one after another for sizes, when nothing else is", () => {
    expect(names("I", "H", "G", "F", "E", "D", "C", "B", "A", "KEEP ON", "SCALE GRIDS")).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I"]);
    expect(names("A", "C", "Info")).toEqual([]);
    expect(names("A", "B", "10", "12")).toEqual(["10", "12"]);
  });

  it("reads plus sizes past 6X and letter sizes past 6XL", () => {
    expect(names("7X", "6X")).toEqual(["6X", "7X"]);
    expect(names("7XL", "6XL")).toEqual(["6XL", "7XL"]);
  });
});

describe("nextSizeName", () => {
  /** The sizes above and below, as the pattern's layers are named (in any order). */
  const around = (...given: string[]) => {
    const sizes = guessSizes(layers(...given)).map((s) => s.name);
    return [nextSizeName(sizes, -1), nextSizeName(sizes, 1)];
  };

  it("goes on by the step between numbered sizes, and below 0 is 00", () => {
    expect(around("00", "0", "2", "4", "34", "36")).toEqual([null, "38"]);
    expect(around("0", "2", "4")).toEqual(["00", "6"]);
    expect(around("1", "2", "3")).toEqual(["0", "4"]);
    expect(around("Size 6", "Size 8", "Size 10")).toEqual(["Size 4", "Size 12"]);
  });

  it("goes on with letter sizes the way the pattern writes them", () => {
    expect(around("S", "M", "L")).toEqual(["XS", "XL"]);
    expect(around("XS", "S", "M", "L", "XL")).toEqual(["XXS", "XXL"]);
    expect(around("XXS", "XS", "S", "M", "L", "XL", "2XL", "3XL")).toEqual(["3XS", "4XL"]);
    expect(around("XL", "XXL")).toEqual(["L", "3XL"]);
  });

  it("goes on with plus sizes after letter sizes, and toddler sizes before numbers", () => {
    expect(around("XXS", "XS", "S", "M", "L", "XL", "1X", "2X", "6X")).toEqual(["3XS", "7X"]);
    expect(around("2T", "3T", "4T", "5T", "6", "8")).toEqual(["1T", "10"]);
  });

  it("goes on with each half of a size that fits two, and keeps Size and the parent layer", () => {
    const noor = ["Noor / Size 0/2", "Noor / Size 4/6", "Noor / Size 24/26", "Noor / Size 28/30"];
    expect(nextSizeName(noor, 1)).toBe("Noor / Size 32/34");
    expect(nextSizeName(noor, -1)).toBeNull();
    expect(around("XS", "S", "S/M", "M", "M/L", "L", "XL")).toEqual(["XXS", "XXL"]);
  });

  it("goes on with sizes named by a letter", () => {
    expect(around("A", "B", "C", "D", "E")).toEqual([null, "F"]);
  });

  it("names only sizes that are read as sizes again", () => {
    for (const given of [["00", "0", "2"], ["XS", "6XL"], ["1X", "9X"], ["2T", "4T"], ["A", "B", "C"], ["Size 0/2", "Size 4/6"]]) {
      const sizes = guessSizes(layers(...given)).map((s) => s.name);
      for (const dir of [-1, 1] as const) {
        const next = nextSizeName(sizes, dir);
        if (next) expect(guessSizes(layers(...given, next)).map((s) => s.name)).toContain(next);
      }
    }
  });

  it("gives up on sizes it can't go on from", () => {
    expect(nextSizeName(["14C", "14D"], 1)).toBeNull();
    expect(nextSizeName(["8X", "9X"], 1)).toBeNull();
    expect(nextSizeName(["96", "98"], 1)).toBeNull();
  });
});
