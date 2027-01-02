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

describe("guessSizes, sizes named by letter", () => {
  const upTo = (last: string) => Array.from({ length: last.charCodeAt(0) - 64 }, (_, i) => String.fromCharCode(65 + i));

  it("takes a run of letters for sizes when it reaches L, M and S", () => {
    for (const last of ["C", "K", "L", "M", "O", "S", "T", "Z"]) {
      expect(names(...upTo(last))).toEqual(upTo(last));
      expect(names("Info", ...upTo(last).reverse())).toEqual(upTo(last));
    }
    expect(names("K", "L", "M", "N")).toEqual(["K", "L", "M", "N"]);
    expect(names(...upTo("O").map((l) => `${l}-`))).toEqual(upTo("O"));
  });

  it("keeps S, M and L as sizes when the letters aren't a run", () => {
    expect(names("L", "M", "S")).toEqual(["S", "M", "L"]);
    expect(names("L", "M")).toEqual(["M", "L"]);
    expect(names("A", "B", "S", "M", "L")).toEqual(["S", "M", "L"]);
    expect(names("A", "B", "C", "S", "M", "L", "XL")).toEqual(["S", "M", "L", "XL"]);
    // One left out: no telling.
    expect(names(...upTo("O").filter((l) => l !== "I"))).toEqual(["M", "L"]);
  });

  it("keeps the ordinary sizes when others beside the letters say that's what they are", () => {
    expect(names(...upTo("O"), "XL")).toEqual(["M", "L", "XL"]);
    expect(names(...upTo("S"), "XS", "XL")).toEqual(["XS", "S", "M", "L", "XL"]);
    expect(names(...upTo("C"), "XS-", "S-", "M-")).toEqual(["XS", "S", "M"]);
    expect(names(...upTo("K"), "10", "12")).toEqual(["10", "12"]);
    expect(names(...upTo("O"), "10", "12")).toEqual(["L", "M", "10", "12"]);
  });

  it("takes the letters over one other name that could be a size", () => {
    expect(names(...upTo("K"), "10")).toEqual(upTo("K"));
    expect(names(...upTo("K"), "XL")).toEqual(upTo("K"));
    expect(names(...upTo("O"), "10")).toEqual(upTo("O"));
    expect(names(...upTo("K"), "P-")).toEqual(upTo("K"));
  });

  it("takes AA for the size below A", () => {
    expect(names("AA", ...upTo("O"))).toEqual(["AA", ...upTo("O")]);
    expect(names(...upTo("C").reverse(), "AA")).toEqual(["AA", "A", "B", "C"]);
  });

  it("leaves AA out when it could be something else", () => {
    expect(names(...upTo("Z"), "AA")).toEqual(upTo("Z"));
    expect(names(...upTo("D"), "AA", "BB")).toEqual(upTo("D"));
    expect(names("AA", "B", "C", "D")).toEqual(["B", "C", "D"]);
    expect(names("AA", "A", "B")).toEqual([]);
  });
});

describe("guessSizes, names with marks round them", () => {
  it("reads them, and names them without the marks", () => {
    expect(names("XS-", "S-", "M-", "L-", "XL-", "1X-", "2X-", "7X")).toEqual(["XS", "S", "M", "L", "XL", "1X", "2X", "7X"]);
    expect(names("L_", "- M -", "* S", "XL:", "Size XS –")).toEqual(["Size XS", "S", "M", "L", "XL"]);
    expect(names("12-", "10-", "8-")).toEqual(["8", "10", "12"]);
    expect(names("Sizes / L/XL-", "Sizes / S/M-")).toEqual(["S/M", "L/XL"]);
  });

  it("keeps each size's layer", () => {
    expect(guessSizes(layers("S-", "XS-"))).toEqual([{ id: "layer-1", name: "XS" }, { id: "layer-0", name: "S" }]);
  });

  it("doesn't read other names as sizes", () => {
    expect(names("2-4", "6-8", "S-curve", "M-notch", "10-A", "L-R", "-", "--", "1.", "2.", "A)", "#1", "#2", "(3)")).toEqual([]);
  });

  it("leaves out a marked name when the size is there without marks", () => {
    expect(names("S", "M", "S-", "M-", "L-")).toEqual(["S", "M", "L"]);
  });

  it("leaves marked numbers out beside sizes without marks, and any that would mix two ways of naming", () => {
    expect(names("8", "10", "1-", "2-")).toEqual(["8", "10"]);
    expect(names("S", "M", "1-", "2-")).toEqual(["S", "M"]);
    expect(names("8", "10", "S-")).toEqual(["8", "10"]);
    expect(names("XS-", "S-", "1-", "2-")).toEqual(["XS", "S"]);
    expect(names("A", "B", "C", "1-", "2-")).toEqual(["A", "B", "C"]);
  });
});

describe("guessSizes, sizes after a word", () => {
  const after = (word: string, ...sizes: (string | number)[]) => sizes.map((s) => `${word}${s}`);

  it("reads them after a word for size in other languages", () => {
    for (const word of ["Size ", "size", "Taille ", "Größe ", "Gr. ", "Talla ", "Taglia ", "Maat ", "Storlek ", "Koko ", "サイズ "]) {
      expect(names("Info", ...after(word, 3, 1, 2))).toEqual(after(word, 1, 2, 3));
      expect(names("Info", ...after(word, "L", "XS", "M"))).toEqual(after(word, "XS", "M", "L"));
    }
  });

  it("reads letters after a word for size, and not after another", () => {
    expect(names("Graphics", "All sizes", ...after("Size ", ..."CABD"))).toEqual(after("Size ", ..."ABCD"));
    expect(names(...after("Taille ", ..."ABCDEFGHIJKLMNO"), "A", "B", "C")).toEqual(after("Taille ", ..."ABCDEFGHIJKLMNO"));
    expect(names(...after("Size ", "S", "M", "L"), ..."ABCDEFGHIJK")).toEqual(after("Size ", "S", "M", "L"));
    expect(names(...after("Piece ", ..."ABCDEFGHIJKLMNO"))).toEqual([]);
    expect(names(...after("View ", "A", "B", "C"))).toEqual([]);
  });

  it("reads sizes after any word the layers share, by how they go", () => {
    expect(names("For all sizes", "EU36", "EU34", "EU32")).toEqual(["EU32", "EU34", "EU36"]);
    expect(names(...after("Méret ", 42, 38, 40, 44))).toEqual(after("Méret ", 38, 40, 42, 44));
    expect(names(...after("Dydis ", "M", "XS", "S"))).toEqual(after("Dydis ", "XS", "S", "M"));
    expect(names(...after("US ", "00", 0, 2, 4))).toEqual(after("US ", "00", 0, 2, 4));
  });

  it("doesn't take numbered pieces, pages and layers for sizes", () => {
    for (const word of ["Piece ", "Teil ", "Page ", "Layer ", "P"]) {
      expect(names(...after(word, 1, 2, 3, 4, 5, 6))).toEqual([]);
      expect(names(...after(word, 1, 3))).toEqual([]);
      expect(names(...after(word, 1, 2, 4, 6))).toEqual([]);
    }
    expect(names(...after("Front ", 8, 10, 12), ...after("Back ", 8, 10, 12))).toEqual([]);
    expect(names("8", "10", ...after("Piece ", 2, 4, 6))).toEqual(["8", "10"]);
    expect(names("A", "B", "C", ...after("Piece ", 2, 4, 6))).toEqual(["A", "B", "C"]);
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

  it("goes on without the marks round the names", () => {
    expect(nextSizeName(["Sizes / XS-", "Sizes / S-", "Sizes / XL-"], 1)).toBe("Sizes / XXL");
    expect(nextSizeName(["Size 6 -", "Size 8 -"], -1)).toBe("Size 4");
  });

  it("keeps the word before the sizes", () => {
    expect(around("EU32", "EU34", "EU36")).toEqual(["EU30", "EU38"]);
    expect(around("Gr. 38", "Gr. 40")).toEqual(["Gr. 36", "Gr. 42"]);
    expect(around("Size A", "Size B", "Size C")).toEqual([null, "Size D"]);
    expect(around("Fit XL", "Fit 2XL")).toEqual(["Fit L", "Fit 3XL"]);
  });

  it("goes on with sizes named by a letter", () => {
    expect(around(..."KJIHGFEDCBA")).toEqual([null, "L"]);
    expect(around("AA", ..."ABCDEFGHIJKLMNO")).toEqual([null, "P"]);
    expect(around("A", "B", "C", "D", "E")).toEqual([null, "F"]);
  });

  it("names only sizes that are read as sizes again", () => {
    for (const given of [["00", "0", "2"], ["XS", "6XL"], ["1X", "9X"], ["2T", "4T"], ["A", "B", "C"], [..."ABCDEFGHIJKL"], ["XS-", "S-"], ["Size 0/2", "Size 4/6"]]) {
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
