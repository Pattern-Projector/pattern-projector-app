import { describe, it, expect } from "vitest";
import { stitchSVGs, stripSVGTags } from "@/lib/svg-stitching";

describe("svg-stitching", () => {
  describe("stripSVGTags", () => {
    it("extracts inner content from a valid SVG string", () => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg"><g><rect x="0" y="0" width="10" height="10"/></g></svg>`;
      const inner = stripSVGTags(svg);
      expect(inner).toContain('rect');
      expect(inner).toContain('width="10"');
      expect(inner).not.toContain('<svg');
    });

    it("handles malformed/empty input gracefully", () => {
      expect(stripSVGTags("")).toBe("");
      expect(stripSVGTags("not an svg")).toBe("not an svg");
    });

    it("preserves child elements (text, rect, etc.)", () => {
      const svg = `<svg><text>Hello</text><rect width="10"/><circle r="5"/></svg>`;
      const inner = stripSVGTags(svg);
      expect(inner).toContain("Hello");
      expect(inner).toContain("text>");
      expect(inner).toContain("rect");
      expect(inner).toContain("circle");
    });
  });

  describe("stitchSVGs", () => {
    it("should stitch SVGs and propagate custom namespaces to root element", () => {
      const page1 = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="100" height="200"><g inkscape:groupmode="layer" inkscape:label="Graphics"><rect x="0" y="0" width="10" height="10"/></g></svg>`;
      const page2 = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" width="100" height="200"><rect x="10" y="10" width="10" height="10"/></svg>`;

      const stitched = stitchSVGs([page1, page2], 2, 100, 200, 0, 0);

      expect(stitched).toContain("<svg");
      expect(stitched).toContain('xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"');
      expect(stitched).toContain('xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"');
      expect(stitched).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
      expect(stitched).toContain('width="2.7777777777777777in"');
      expect(stitched).toContain('height="2.7777777777777777in"');
      expect(stitched).toContain('viewBox="0 0 200 200"');
    });

    it("produces correct viewBox dimensions for multi-page layout", () => {
      const page = `<svg></svg>`;
      const stitched = stitchSVGs([page, page, page], 2, 100, 200, 10, 10);
      expect(stitched).toContain('viewBox="0 0 190 390"');
    });

    it("handles bottom vertical alignment", () => {
      const pageEmpty = `<svg></svg>`;
      const pageFullLarge = `<svg><rect width="10" height="10" /><circle r="5" /><path d="M0,0 L10,10" /><text>lots of content here to make it over 150 chars in length to pass the check.</text></svg>`.padEnd(160, ' ');
      const stitched = stitchSVGs([pageEmpty, pageFullLarge, pageFullLarge, pageFullLarge], 2, 100, 100, 0, 0, "column", "bottom");
      
      // Page 0 (empty) gets shifted
      expect(stitched).toContain('data-y="100"');
    });

    it("handles row vs column line direction", () => {
      const page = `<svg></svg>`;
      const stitchedCol = stitchSVGs([page, page], 2, 100, 100, 0, 0, "column");
      const stitchedRow = stitchSVGs([page, page], 2, 100, 100, 0, 0, "row");
      expect(stitchedCol).toEqual(stitchedRow);
    });

    it("handles htmlMode flag (width/height attributes)", () => {
      const page = `<svg></svg>`;
      const stitchedHtml = stitchSVGs([page], 1, 100, 100, 0, 0, "column", "top", true);
      expect(stitchedHtml).toContain('width="100%"');
      expect(stitchedHtml).toContain('height="100%"');

      const stitchedPdf = stitchSVGs([page], 1, 100, 100, 0, 0, "column", "top", false);
      expect(stitchedPdf).toContain('width="1.3888888888888888in"');
      expect(stitchedPdf).toContain('height="1.3888888888888888in"');
    });

    it("handles empty SVG array", () => {
      const stitched = stitchSVGs([], 2, 100, 100, 0, 0);
      expect(stitched).toContain('viewBox="0 0 200 0"');
    });

    it("handles single SVG", () => {
      const page = `<svg><rect width="10"/></svg>`;
      const stitched = stitchSVGs([page], 1, 100, 100, 0, 0);
      expect(stitched).toContain('viewBox="0 0 100 100"');
      expect(stitched).toContain('rect');
      expect(stitched).toContain('width="10"');
    });
  });
});
