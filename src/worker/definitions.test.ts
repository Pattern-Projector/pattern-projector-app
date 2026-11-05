import { describe, it, expect } from "vitest";
import { injectStyleIds, extractElementStyles, definitionRanges } from "./svg-processor";
import { maskBackdropColor } from "@/lib/pdfjs-svg/svg-graphics";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><defs><mask id="m"><rect x="-1e5" y="-1e5" width="2e5" height="2e5" fill="#ffffff"/><path d="M0 0L9 9" stroke="#000"/></mask><clipPath id="c"><path d="M0 0H5V5Z" fill="#000"/></clipPath></defs><g mask="url(#m)"><path d="M1 1L8 8" stroke="#ff0000"/></g><defs/><path d="M2 2L3 3" stroke="#00ff00"/></svg>`;

describe("shapes inside definitions", () => {
  it("are found as definitions, including nested and self-closing ones", () => {
    const ranges = definitionRanges(SVG);
    expect(ranges).toHaveLength(1);
    expect(SVG.slice(...ranges[0])).toMatch(/^<defs>.*<\/defs>$/);
  });

  it("get no style group or element ID", () => {
    const out = injectStyleIds(SVG, 0);
    const defs = out.slice(...definitionRanges(out)[0]);
    expect(defs).not.toContain("data-style-group-id");
    expect(out.match(/data-element-id="p0_e(\d+)"/g)).toEqual(['data-element-id="p0_e0"', 'data-element-id="p0_e1"']);
    const styles = extractElementStyles(SVG).map((s) => s.id);
    expect(styles.some((id) => id.includes("ffffff"))).toBe(false);
    expect(styles).toHaveLength(2);
  });
});

describe("soft mask backdrop colour", () => {
  it("reads pdf.js's hex string and the older [r, g, b] form", () => {
    expect(maskBackdropColor("#000000")).toBe("#000000");
    expect(maskBackdropColor("#FFAA00")).toBe("#ffaa00");
    expect(maskBackdropColor([255, 0, 128])).toBe("#ff0080");
    expect(maskBackdropColor(new Uint8ClampedArray([1, 2, 3]))).toBe("#010203");
    expect(maskBackdropColor("#")).toBeNull();
    expect(maskBackdropColor([NaN, 0, 0])).toBeNull();
    expect(maskBackdropColor(undefined)).toBeNull();
  });
});
