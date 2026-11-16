import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { pdfjsEngine } from "./pdfjs-engine";
import { handlePdfMessage } from "../pdf-actions";

/**
 * The pdf.js engine must answer like MuPDF, which the app used before: same page sizes
 * (projection scale depends on them), same layer list and indices (stored in saved projects
 * and passed back as enabledLayers), same image sizes. The expected values were recorded from
 * MuPDF 1.27 before it was removed.
 */
const read = (f: string) => new Uint8Array(fs.readFileSync(f));

const MUPDF_PAGES: Record<string, { sizes: [number, number][]; layers: any[] }> = {
  "1inch-grid-pattern.pdf": { sizes: [[360, 360]], layers: [] },
  "embedded-image-pattern.pdf": { sizes: [[595.28, 841.89]], layers: [] },
  "multipage-grid-pattern.pdf": { sizes: [[1066.667, 1333.333], [1066.667, 1333.333], [1066.667, 1333.333]], layers: [] },
  "obfuscated-complex-pattern.pdf": { sizes: [[3370.39, 2383.94], [3370.39, 2383.94]], layers: [] },
  // Layer indices follow MuPDF's numbering (descending object number), not the /OCGs order.
  "layers-ocmd.pdf": {
    sizes: [[300, 200]],
    layers: [
      { id: 0, name: "Text", visible: true, indices: [0] },
      { id: 1, name: "Size C (off)", visible: false, indices: [1] },
      { id: 2, name: "Size B", visible: true, indices: [2] },
      { id: 3, name: "Size A", visible: true, indices: [3] },
    ],
  },
};

const MUPDF_IMAGE_SIZES: Record<string, [number, number]> = {
  "plain.png": [90, 60], // 120×80 px at the default 96 dpi
  "150dpi.png": [57.6, 38.4],
  "plain.jpg": [90, 60],
  "300dpi.jpg": [28.8, 19.2],
  "exif-rotated.jpg": [60, 90], // EXIF orientation 6: a quarter turn
  "plain.gif": [90, 60],
  "plain.webp": [90, 60], // MuPDF couldn't open WebP; 96 dpi like the others
};

describe("pdf.js engine answers like MuPDF", () => {
  for (const [file, expected] of Object.entries(MUPDF_PAGES)) {
    it(`pages, sizes and layers: ${file}`, async () => {
      const doc = await pdfjsEngine.open(read(`tests/fixtures/${file}`), "pdf");
      try {
        expect(doc.pageCount).toBe(expected.sizes.length);
        for (let i = 0; i < doc.pageCount; i++) {
          const s = await doc.pageSize(i);
          expect(s.width).toBeCloseTo(expected.sizes[i][0], 2);
          expect(s.height).toBeCloseTo(expected.sizes[i][1], 2);
        }
        expect(await doc.layers()).toEqual(expected.layers);
      } finally {
        doc.close();
      }
    });
  }

  it("renders a page as SVG in points, with text as <text> and layers as Inkscape groups", async () => {
    const doc = await pdfjsEngine.open(read("tests/fixtures/layers-ocmd.pdf"), "pdf");
    try {
      const svg = await doc.renderSvg(0, { enabledLayers: null });
      expect(svg).toMatch(/<svg[^>]* width="300" height="200" viewBox="0 0 300 200"/);
      expect(svg).toContain("<text");
      expect(svg).toContain('inkscape:groupmode="layer" inkscape:label="Size A"');
      // "Size C (off)" is off by default; switching layers on and off follows enabledLayers.
      expect(svg).not.toContain('inkscape:label="Size C (off)"');
      const layers = await doc.layers();
      const c = layers.find((l) => l.name === "Size C (off)")!;
      const onlyC = await doc.renderSvg(0, { enabledLayers: c.indices! });
      expect(onlyC).toContain('inkscape:label="Size C (off)"');
      expect(onlyC).not.toContain('inkscape:label="Size A"');
    } finally {
      doc.close();
    }
  });

  it("writes text the way svg2pdf.js can print it: position on the <text>, spaces kept", async () => {
    const doc = await pdfjsEngine.open(read("tests/fixtures/layers-ocmd.pdf"), "pdf");
    try {
      const svg = await doc.renderSvg(0, { enabledLayers: null });
      expect(svg).toMatch(/<text transform="matrix\(1 0 0 1 [\d.]+ [\d.]+\)"[^>]*><tspan x="0 [^"]*" y="0">Text inside B<\/tspan><\/text>/);
    } finally {
      doc.close();
    }
  });

  it("rotates like renderWithLayers did: width and height swap for 90 and 270", async () => {
    const doc = await pdfjsEngine.open(read("tests/fixtures/layers-ocmd.pdf"), "pdf");
    try {
      expect(await doc.renderSvg(0, { enabledLayers: null, rotation: 90 })).toMatch(/width="200" height="300"/);
      expect(await doc.renderSvg(0, { enabledLayers: null, rotation: 180 })).toMatch(/width="300" height="200"/);
    } finally {
      doc.close();
    }
  });
});

describe("page outlines for auto stitch", () => {
  it("finds where a page's lines run off it, in points from the top left", async () => {
    const doc = await pdfjsEngine.open(read("tests/fixtures/1inch-grid-pattern.pdf"), "pdf");
    try {
      const outline = await doc.outline(0);
      expect(outline.width).toBeCloseTo(360, 2);
      expect(outline.height).toBeCloseTo(360, 2);
      // The grid's lines, an inch apart, run off the left edge square to it.
      const left = outline.cuts.filter((c) => c.side === "left");
      expect(left.length).toBeGreaterThanOrEqual(5);
      for (const cut of left) {
        expect(cut.pos % 72).toBeCloseTo(0, 1);
        expect(cut.inset).toBe(0);
        expect(cut.angle).toBeCloseTo(0, 3);
      }
      expect(outline.cuts.some((c) => c.side === "bottom" && Math.abs(c.angle - Math.PI / 2) < 0.001)).toBe(true);
      expect(outline.textLength).toBeGreaterThan(0);
    } finally {
      doc.close();
    }
  });

  it("has nothing to say about an image", async () => {
    const doc = await pdfjsEngine.open(read("tests/fixtures/images/plain.png"), "png");
    expect(await doc.outline(0)).toEqual({ width: 90, height: 60, cuts: [], marks: [], textLength: 0, labels: [] });
  });
});

describe("auto stitch in the worker", () => {
  it("answers DETECT_STITCH with a guess, or null when the pages don't say", async () => {
    const posted: any[] = [];
    await handlePdfMessage({ postMessage: (m) => posted.push(m) }, "pdf", {
      type: "DETECT_STITCH", pdfBuffer: read("tests/fixtures/multipage-grid-pattern.pdf"), sessionId: 7,
    });
    expect(posted).toEqual([{ type: "STITCH_GUESS", guess: null, sessionId: 7 }]);
  });
});

describe("image imports", () => {
  for (const [name, [width, height]] of Object.entries(MUPDF_IMAGE_SIZES)) {
    it(`sizes ${name} like MuPDF`, async () => {
      const doc = await pdfjsEngine.open(read(`tests/fixtures/images/${name}`), name.split(".").pop()!);
      const s = await doc.pageSize(0);
      expect(s.width).toBeCloseTo(width, 3);
      expect(s.height).toBeCloseTo(height, 3);
    });
  }

  it("trusts the file's signature over the MIME type (the app labels WebP image/jpeg)", async () => {
    const doc = await pdfjsEngine.open(read("tests/fixtures/images/plain.webp"), "jpeg");
    expect(await doc.pageSize(0)).toEqual({ width: 90, height: 60 });
    expect(await doc.renderSvg(0, { enabledLayers: null })).toContain("data:image/webp;base64,");
  });
});
