import { describe, it, expect } from "vitest";
import { guessSizes, readSizes } from "./sizes";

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

describe("readSizes", () => {
  it("reads the sizes saved with a pattern", () => {
    const saved = [{ name: "8", layer: "layer-2" }, { name: "Size 1", style: "000000__1" }];
    expect(readSizes(saved)).toEqual(saved);
  });

  it("has none for a file saved before sizes were", () => {
    expect(readSizes(undefined)).toBeUndefined();
  });

  it("skips what isn't a size", () => {
    expect(readSizes([null, 3, { layer: "layer-1" }, { name: "M", layer: 7 }])).toEqual([{ name: "M" }]);
  });
});
