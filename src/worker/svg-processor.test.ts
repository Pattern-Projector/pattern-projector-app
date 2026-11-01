import { describe, it, expect } from "vitest";
import {
  inlineStyles,
  normalizeKeyPart,
  makeIdsUnique,
  extractElementStyles,
  injectStyleIds,
  filterSvgByStyles,
  filterSvgByElements,
  applyStyleOverridesToSvg,
  processSvgContent
} from "./svg-processor";

describe("svg-processor", () => {
  describe("inlineStyles", () => {
    it("should inline CSS classes into attributes", () => {
      const svg = `<svg><style>.c0 { fill: #ff0000; stroke-width: 2; }</style><path class="c0" d="M0,0 L1,1"/></svg>`;
      const result = inlineStyles(svg);
      expect(result).toContain('fill="#ff0000" stroke-width="2"');
      expect(result).not.toContain('class="c0"');
    });

    it("should return the original SVG if no style block exists", () => {
      const svg = `<svg><path class="c0" d="M0,0 L1,1"/></svg>`;
      const result = inlineStyles(svg);
      expect(result).toBe(svg);
    });
  });

  describe("normalizeKeyPart", () => {
    it("should normalize colors", () => {
      expect(normalizeKeyPart("color", "rgb(255, 0, 0)")).toBe("ff0000");
      expect(normalizeKeyPart("color", "#F00")).toBe("ff0000");
      expect(normalizeKeyPart("color", "#ff0000")).toBe("ff0000");
      expect(normalizeKeyPart("color", "none")).toBe("none");
      expect(normalizeKeyPart("color", undefined)).toBe("none");
    });

    it("should normalize floats without cutting off small values", () => {
      expect(normalizeKeyPart("float", "1.234")).toBe("1.234");
      expect(normalizeKeyPart("float", "1.0")).toBe("1");
      expect(normalizeKeyPart("float", "0.01")).toBe("0.01");
      expect(normalizeKeyPart("float", "0.04")).toBe("0.04");
      expect(normalizeKeyPart("float", undefined)).toBe("1");
    });

    it("should normalize dash arrays into grouped buckets", () => {
      // 3, 3 is ratio 1 1, sum 6 (bucket 6)
      expect(normalizeKeyPart("dash", "3, 3")).toBe("ratio_1 1_sum_6");
      // 5 5 is ratio 1 1, sum 10 (bucket 9)
      expect(normalizeKeyPart("dash", "5 5")).toBe("ratio_1 1_sum_9");
      expect(normalizeKeyPart("dash", "none")).toBe("none");
      expect(normalizeKeyPart("dash", undefined)).toBe("none");
    });
  });

  describe("makeIdsUnique", () => {
    it("should prefix IDs and references with the page index", () => {
      const svg = `<svg id="main"><defs><clipPath id="c0"><path d="M0,0"/></clipPath></defs><g clip-path="url(#c0)"><path id="p1" href="#main"/></g></svg>`;
      const result = makeIdsUnique(svg, 2);
      expect(result).toContain('id="p2_main"');
      expect(result).toContain('id="p2_c0"');
      expect(result).toContain('id="p2_p1"');
      expect(result).toContain('url(#p2_c0)');
      expect(result).toContain('href="#p2_main"');
    });
  });

  describe("extractElementStyles", () => {
    it("should extract styles for paths", () => {
      const svg = `<svg><path stroke="#ff0000" stroke-width="2.5" fill="none"/></svg>`;
      const styles = extractElementStyles(svg);
      expect(styles.length).toBe(1);
      expect(styles[0].type).toBe("path");
      expect(styles[0].stroke).toBe("#ff0000");
      expect(styles[0].width).toBe("2.5");
      expect(styles[0].variants[0]).toBe('path[stroke="#ff0000"][stroke-width="2.5"]:not([stroke-dasharray])');
    });

    it("should extract styles for text", () => {
      const svg = `<svg><text fill="#0000ff" font-family="Arial" font-size="12.5">Hello</text></svg>`;
      const styles = extractElementStyles(svg);
      expect(styles.length).toBe(1);
      expect(styles[0].type).toBe("text");
      expect(styles[0].fill).toBe("#0000ff");
      expect(styles[0].fontFamily).toBe("Arial");
      expect(styles[0].fontSize).toBe(12.5);
    });
  });

  describe("injectStyleIds", () => {
    it("should inject data-style-group-id and data-element-id into elements based on their style", () => {
      const svg = `<svg><path stroke="#ff0000" stroke-width="1.0" fill="none"/></svg>`;
      const result = injectStyleIds(svg, 2);
      expect(result).toMatch(/data-style-group-id="path__ff0000__1__none__1__1"/);
      expect(result).toMatch(/data-element-id="p2_e0"/);
    });
  });

  describe("filterSvgByElements", () => {
    it("should hide deleted elements via injected CSS", () => {
      const svg = `<svg><path data-element-id="p0_e0" stroke="#ff0000"/><path data-element-id="p0_e1" stroke="#00ff00"/></svg>`;
      const result = filterSvgByElements(svg, ["p0_e0"]);
      expect(result).toContain('path[data-element-id="p0_e0"]');
      expect(result).toContain("display: none !important");
    });
  });

  describe("filterSvgByStyles", () => {
    it("should hide disabled styles via injected CSS", () => {
      const svg = `<svg><path data-style-group-id="path__ff0000__1" stroke="#ff0000"/></svg>`;
      const result = filterSvgByStyles(svg, ["path__ff0000__1"]);
      expect(result).toContain("<style>path[data-style-group-id=\"path__ff0000__1\"]");
      expect(result).toContain("display: none !important");
    });

    it("should completely remove image elements when images are disabled", () => {
      const svg = `<svg><image href="test.jpg"></image><use href="#img1"/></svg>`;
      const result = filterSvgByStyles(svg, ["images"]);
      expect(result).not.toContain("<image");
      expect(result).not.toContain("<use");
    });
  });

  describe("applyStyleOverridesToSvg", () => {
    it("should inject font-size and stroke-width overrides", () => {
      const svg = `<svg><path data-style-group-id="g1"/></svg>`;
      const overrides = { "g1": { strokeWidth: 5, fontSize: 24 } };
      const result = applyStyleOverridesToSvg(svg, overrides);
      expect(result).toContain("stroke-width: 5px !important;");
      expect(result).toContain("font-size: 24px !important;");
    });
  });

  describe("processSvgContent", () => {
    it("should add required xmlns attributes if missing", () => {
      const result = processSvgContent("<svg><path/></svg>", 0);
      expect(result).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(result).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    });

    it("should fix viewBox min-x/min-y offsets by translating content", () => {
      const result = processSvgContent('<svg viewBox="10 20 100 100"><path/></svg>', 0);
      expect(result).toContain('viewBox="0 0 100 100"');
      expect(result).toContain('<g transform="translate(-10, -20)"><path/></g>');
    });

    it("should detect and preserve layered seam allowance stroke pairs", () => {
      const svg = `
        <svg>
          <path stroke="#000000" stroke-width="85.066" fill="none" d="M 0 0 L 10 10" />
          <path fill="#ffffff" d="M 0 0 L 10 10" />
          <path stroke="#ffffff" stroke-width="83.932" fill="none" d="M 0 0 L 10 10" />
        </svg>
      `;
      const result = processSvgContent(svg, 0);
      expect(result).toContain('data-seam-role="outer"');
      expect(result).toContain('data-seam-role="mask"');

      // Both outer and mask should share identical style group id and element id
      const outerMatch = result.match(/<path[^>]*data-seam-role="outer"[^>]*>/)?.[0];
      const maskMatch = result.match(/<path[^>]*data-seam-role="mask"[^>]*>/)?.[0];
      expect(outerMatch).toBeDefined();
      expect(maskMatch).toBeDefined();

      const outerGroupId = outerMatch?.match(/data-style-group-id="([^"]+)"/)?.[1];
      const maskGroupId = maskMatch?.match(/data-style-group-id="([^"]+)"/)?.[1];
      expect(outerGroupId).toBe(maskGroupId);

      const outerElementId = outerMatch?.match(/data-element-id="([^"]+)"/)?.[1];
      const maskElementId = maskMatch?.match(/data-element-id="([^"]+)"/)?.[1];
      expect(outerElementId).toBe(maskElementId);
    });

    it("should normalize font-family to include generic fallback font", () => {
      const svg = `
        <svg>
          <text fill="#231f20" font-size="14" font-family="FuturaPT-Light">
            <tspan y="-260.95" x="120.03 123.29 128.31 134.37 136.94"> This removes any </tspan>
          </text>
        </svg>
      `;
      const result = processSvgContent(svg, 0);
      expect(result).toContain('font-family="FuturaPT-Light, sans-serif"');
    });
  });
});
