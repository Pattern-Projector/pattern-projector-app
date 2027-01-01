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

    const spots = (svg: string) => [...svg.matchAll(/data-x="([^"]+)" data-y="([^"]+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);

    it("moves a row with an overlap of its own, and the rows after it, from the top or the bottom", () => {
      const pages = Array(6).fill("<svg></svg>");
      const top = stitchSVGs(pages, 2, 100, 200, 10, 20, "column", "top", false, {}, { 1: 50 });
      expect(spots(top)).toEqual([[0, 0], [90, 0], [0, 150], [90, 150], [0, 330], [90, 330]]);
      expect(top).toContain('viewBox="0 0 190 530"');
      const bottom = stitchSVGs(pages, 2, 100, 200, 10, 20, "column", "bottom", false, {}, { 1: 50 });
      expect(spots(bottom)).toEqual([[0, 330], [90, 330], [0, 180], [90, 180], [0, 0], [90, 0]]);
    });

    it("moves a column with an overlap of its own, and keeps its shift", () => {
      const stitched = stitchSVGs(Array(6).fill("<svg></svg>"), 2, 100, 200, 10, 20, "row", "top", false, { 1: 5 }, { 1: 40 });
      expect(spots(stitched)).toEqual([[0, 0], [0, 180], [60, 5], [60, 185], [150, 0], [150, 180]]);
      expect(stitched).toContain('viewBox="0 0 250 380"');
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

    const places = (svg: string) => [...svg.matchAll(/data-x="([^"]+)" data-y="([^"]+)"/g)].map((m) => `${m[1]},${m[2]}`);

    it("runs pages across in column order and down in row order", () => {
      const page = `<svg></svg>`;
      const pages = [page, page, page, page];
      expect(places(stitchSVGs(pages, 2, 100, 200, 0, 0, "column"))).toEqual(["0,0", "100,0", "0,200", "100,200"]);
      expect(places(stitchSVGs(pages, 2, 100, 200, 0, 0, "row"))).toEqual(["0,0", "0,200", "100,0", "100,200"]);
    });

    it("overlaps pages both ways in row order", () => {
      const page = `<svg></svg>`;
      const stitched = stitchSVGs([page, page, page, page, page, page], 3, 100, 200, 10, 20, "row");
      expect(places(stitched)).toEqual(["0,0", "0,180", "0,360", "90,0", "90,180", "90,360"]);
      expect(stitched).toContain('viewBox="0 0 190 560"');
    });

    it("puts the first row at the bottom with bottom alignment", () => {
      const page = `<svg></svg>`;
      expect(places(stitchSVGs([page, page, page, page], 2, 100, 200, 0, 0, "column", "bottom"))).toEqual(["0,200", "100,200", "0,0", "100,0"]);
    });

    it("nudges a line along its own direction", () => {
      const page = `<svg></svg>`;
      expect(places(stitchSVGs([page, page, page, page], 2, 100, 200, 0, 0, "row", "top", false, { 1: 15 }))).toEqual(["0,0", "0,200", "100,15", "100,215"]);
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
