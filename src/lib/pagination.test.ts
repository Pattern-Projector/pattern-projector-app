import { describe, it, expect } from "vitest";
import { getFlatRangeArray, compressRangeArray, getHiddenPages, addPageToRange } from "./pagination";

describe("Pagination Math", () => {
  describe("getFlatRangeArray", () => {
    it("should expand a simple range", () => {
      expect(getFlatRangeArray("1-3", 10, 3)).toEqual(["1", "2", "3"]);
    });

    it("should default to 1-total if range is empty", () => {
      expect(getFlatRangeArray("", 3, 2)).toEqual(["1", "2", "3"]);
    });

    it("should handle open-ended ranges", () => {
      expect(getFlatRangeArray("1-", 5, 2)).toEqual(["1", "2", "3", "4", "5"]);
    });

    it("should handle commas", () => {
      expect(getFlatRangeArray("1,3,5", 10, 2)).toEqual(["1", "3", "5"]);
      expect(getFlatRangeArray("1-2,4-5", 10, 2)).toEqual(["1", "2", "4", "5"]);
    });

    
    it("should handle zeros (blanks)", () => {
      expect(getFlatRangeArray("1,0,3", 10, 2)).toEqual(["1", "0", "3"]);
    });
  });

  describe("compressRangeArray", () => {
    it("should compress sequential numbers into a range", () => {
      expect(compressRangeArray(["1", "2", "3"])).toBe("1-3");
    });

    it("should handle single numbers", () => {
      expect(compressRangeArray(["1"])).toBe("1");
    });

    it("should compress multiple groups", () => {
      expect(compressRangeArray(["1", "2", "4", "5"])).toBe("1-2,4-5");
      expect(compressRangeArray(["1", "3", "5"])).toBe("1,3,5");
    });

    it("should treat '0' as a break and include it", () => {
      expect(compressRangeArray(["1", "2", "0", "3", "4"])).toBe("1-2,0,3-4");
    });

    it("should handle multiple zeros", () => {
      expect(compressRangeArray(["1", "0", "0", "2", "3"])).toBe("1,0,0,2-3");
    });

    it("should return empty string for empty array", () => {
      expect(compressRangeArray([])).toBe("");
    });
  });

  describe("getHiddenPages", () => {
    it("lists the pages a range leaves out, counting from 1", () => {
      expect(getHiddenPages("2-4,6", 7, 1)).toEqual([1, 5, 7]);
    });

    it("has none when every page is used, blanks aside", () => {
      expect(getHiddenPages("1-", 4, 1)).toEqual([]);
      expect(getHiddenPages("1-3,0,4", 4, 2)).toEqual([]);
    });
  });

  describe("addPageToRange", () => {
    it("puts a page back where it belongs", () => {
      expect(addPageToRange("2-4,6", 7, 1, 5)).toBe("2-6");
      expect(addPageToRange("2-4,6", 7, 1, 1)).toBe("1-4,6");
    });

    it("adds a page after the last one when it comes later", () => {
      expect(addPageToRange("2-4", 7, 1, 7)).toBe("2-4,7");
    });
  });
});
