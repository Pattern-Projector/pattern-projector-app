import { describe, it, expect } from "vitest";
import { t, tCount, tNode } from "./i18n";

describe("i18n", () => {
  it("returns the string for a key", () => {
    expect(t("Core.brand")).toBe("Pattern Projector");
  });

  it("returns the key when there's no string", () => {
    expect(t("NonExistent.Key")).toBe("NonExistent.Key");
  });

  it("picks the plural form for a count", () => {
    expect(tCount("Select.paths", 1)).toBe("1 path");
    expect(tCount("Select.paths", 3)).toBe("3 paths");
  });

  it("swaps tags for elements in tNode", () => {
    const nodes = tNode("Core.errorModalDescription", {
      github: (text) => `LINK[${text}]`,
    });
    expect(nodes.join("")).toContain("LINK[GitHub issue]");
  });
});
