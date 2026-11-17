import { describe, it, expect } from "vitest";
import { syncMarkingsInSvg, readMarkingsFromSvgEl } from "./edits";
import type { DraftingLine } from "./engine";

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
