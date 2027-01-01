import { describe, it, expect } from "vitest";
import { syncMarkingsInSvg, readMarkingsFromSvgEl, mayHaveMarkings } from "./edits";
import type { DraftingLine } from "./engine";
import { showAllPages, showPatternPage } from "@/lib/svg-pages";

describe("Project Markings piece", () => {
  it("writes and reads rectangles, lines (open and closed), and text into a Markings piece", () => {
    const baseSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 800" width="1000" height="800"><g id="Front"><path d="M 10 10 L 100 100"/></g></svg>`;
    const line: DraftingLine = {
      nodes: [{ x: 20, y: 30 }, { x: 120, y: 30 }, { x: 120, y: 130 }],
      closed: true,
      unit: "in",
      lineWeight: 3,
    };
    const updated = syncMarkingsInSvg(baseSvg, {
      rectangles: [{ x: 50, y: 60, w: 100, h: 40, unit: "in" }],
      draftingLines: [line],
      draftingTexts: [{ id: "t1", x: 200, y: 250, text: "Take in\n0.5 in", fontSize: 24, rotation: 15, unit: "in" }],
    });

    const doc = new DOMParser().parseFromString(updated, "image/svg+xml");
    const svgEl = doc.documentElement as unknown as SVGSVGElement;
    const markings = svgEl.querySelector('g[data-piece="Markings"]');
    expect(markings).not.toBeNull();
    expect(markings?.getAttribute("id")).toBe("Markings");

    const parsed = readMarkingsFromSvgEl(svgEl, "in");
    expect(parsed).not.toBeNull();
    expect(parsed!.rectangles).toEqual([{ x: 50, y: 60, w: 100, h: 40, unit: "in" }]);
    expect(parsed!.draftingLines).toHaveLength(1);
    expect(parsed!.draftingLines[0].closed).toBe(true);
    expect(parsed!.draftingLines[0].nodes).toHaveLength(3);
    expect(parsed!.draftingTexts[0]).toMatchObject({
      x: 200,
      y: 250,
      text: "Take in\n0.5 in",
      fontSize: 24,
      rotation: 15,
    });
  });

  it("removes the Markings group when all markings are cleared", () => {
    const withMarkings = syncMarkingsInSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"></svg>`,
      { rectangles: [{ x: 10, y: 10, w: 20, h: 20, unit: "in" }], draftingLines: [], draftingTexts: [] },
    );
    expect(withMarkings).toContain('data-piece="Markings"');

    const cleared = syncMarkingsInSvg(withMarkings, { rectangles: [], draftingLines: [], draftingTexts: [] });
    expect(cleared).not.toContain('data-piece="Markings"');
  });
});

describe("a pattern without markings", () => {
  it("is left exactly as it is, without being read in full", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="10" height="10" /></svg>`;
    expect(mayHaveMarkings(svg)).toBe(false);
    expect(syncMarkingsInSvg(svg, { rectangles: [], draftingLines: [], draftingTexts: [] })).toBe(svg);
  });

  it("is still read when it has markings to take away", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g id="Markings" data-piece="Markings"><rect width="1" height="1"/></g></svg>`;
    expect(mayHaveMarkings(svg)).toBe(true);
    expect(syncMarkingsInSvg(svg, { rectangles: [], draftingLines: [], draftingTexts: [] })).not.toContain("Markings");
  });
});


describe("markings after the pattern's been saved in the edit view", () => {
  const read = (inside: string) => {
    const doc = new DOMParser().parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 400 300" width="300pt" height="225pt"><g id="Markings" data-piece="Markings">${inside}</g></svg>`,
      "image/svg+xml",
    );
    return readMarkingsFromSvgEl(doc.documentElement as unknown as SVGSVGElement, "in")!;
  };
  const points = (line: DraftingLine) => line.nodes.map((n) => [+n.x.toFixed(3), +n.y.toFixed(3)]);

  it("reads lines written from point to point", () => {
    const { draftingLines } = read(`<path d="M30,40h100v50l-20,10" stroke-width="2"/><path d="M-10,40l50,0v-30.5z"/>`);
    expect(draftingLines.map(points)).toEqual([
      [[20, 20], [120, 20], [120, 70], [100, 80]],
      [[-20, 20], [30, 20], [30, -10.5]],
    ]);
    expect(draftingLines.map((l) => !!l.closed)).toEqual([false, true]);
  });

  it("reads curves with their handles", () => {
    const [line] = read(`<path d="M30,40c10,0 20,10 30,30"/>`).draftingLines;
    expect(points(line)).toEqual([[20, 20], [50, 50]]);
    expect(line.nodes[0].out).toEqual({ x: 30, y: 20 });
    expect(line.nodes[1].in).toEqual({ x: 40, y: 30 });
  });

  it("reads each part of a path as its own line", () => {
    const { draftingLines } = read(`<path d="M30,40h10v10zm50,0h10"/>`);
    expect(draftingLines.map(points)).toEqual([[[20, 20], [30, 20], [30, 30]], [[70, 20], [80, 20]]]);
  });

  it("reads turned text and rectangles where they are", () => {
    const { draftingTexts, rectangles, draftingLines } = read(
      `<text x="50" y="-110" font-size="24" transform="rotate(90)">Hem</text>
       <rect x="0" y="0" width="40" height="20" transform="translate(110,120)"/>
       <rect x="0" y="0" width="40" height="20" transform="translate(110,120) rotate(90)"/>`,
    );
    expect(draftingTexts[0].x).toBeCloseTo(100);
    expect(draftingTexts[0].y).toBeCloseTo(30);
    expect(draftingTexts[0].rotation).toBeCloseTo(90);
    expect(rectangles).toEqual([{ x: 100, y: 100, w: 40, h: 20, unit: "in" }]);
    expect(points(draftingLines[0])).toEqual([[100, 100], [100, 140], [80, 140], [80, 100]]);
  });
});

describe("markings on a pattern with fabrics laid out beside it", () => {
  // The fabric starts 150 higher than the pattern, and Project measures from the corner of both.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 150 400 500" width="300pt" height="375pt"><g data-piece="Front"/><view id="page-pattern" viewBox="100 150 400 500"/><view id="page-f1" viewBox="700 0 400 900"/></svg>`;
  const markings = { rectangles: [{ x: 50, y: 200, w: 120, h: 60, unit: "in" as const }], draftingLines: [], draftingTexts: [] };

  it("are written where they were drawn, and read back the same with one page or all of them", () => {
    const saved = syncMarkingsInSvg(svg, markings);
    expect(saved).toContain('viewBox="100 150 400 500" width="300pt"');
    expect(saved).toMatch(/<rect x="150" y="200"/);

    const svgEl = new DOMParser().parseFromString(saved, "image/svg+xml").documentElement as unknown as SVGSVGElement;
    expect(readMarkingsFromSvgEl(svgEl, "in")!.rectangles).toEqual(markings.rectangles);
    showAllPages(svgEl);
    expect(readMarkingsFromSvgEl(svgEl, "in", { totalW: 1000, totalH: 900 })!.rectangles).toEqual(markings.rectangles);
  });

  it("leave the pattern's page as it was, once Project's been showing every page", () => {
    const svgEl = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    showAllPages(svgEl);
    expect(svgEl.getAttribute("viewBox")).toBe("100 0 1000 900");
    showPatternPage(svgEl);
    expect([svgEl.getAttribute("viewBox"), svgEl.getAttribute("width"), svgEl.getAttribute("height")]).toEqual(["100 150 400 500", "300pt", "375pt"]);
  });
});
