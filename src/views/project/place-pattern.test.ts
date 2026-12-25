import { describe, it, expect } from "vitest";
import { placePatternSvg } from "./place-pattern";
import { syncMarkingsInSvg } from "./edits";

const LAYERED = `<svg xmlns='http://www.w3.org/2000/svg' xmlns:inkscape='http://www.inkscape.org/namespaces/inkscape' width='10in' height='8in' viewBox='0 0 960 768'>
<g inkscape:groupmode='layer' inkscape:label='Size S'><path d='M10 10L100 100' stroke='#ff0000' stroke-width='2'/></g>
<g inkscape:groupmode='layer' inkscape:label='Size M' style='display:none'><path d='M20 20L200 200' stroke='#00ff00'/></g>
</svg>`;

const isXml = (text: string) => !new DOMParser().parseFromString(text, "image/svg+xml").querySelector("parsererror");

describe("placePatternSvg", () => {
  it("tags the layers on the page and in the text kept for drawing it again", () => {
    const host = document.createElement("div");
    const placed = placePatternSvg(LAYERED, host, "in");

    expect(placed.layers.map((l) => [l.name, l.visible])).toEqual([["Size S", true], ["Size M", false]]);
    expect(placed.dimensions).toEqual({ width: 960, height: 768 });
    const shown = host.querySelector("svg")!;
    expect(shown.getAttribute("class")).toBe("pattern-page");
    expect(shown.querySelectorAll("g[data-layer]")).toHaveLength(2);
    expect(placed.finalText).toContain('data-layer="layer-0"');
    expect(isXml(placed.finalText.replace('class="pattern-page" ', ""))).toBe(true);
  });

  it("tags lines for editing whether or not their attributes were in single quotes", () => {
    const host = document.createElement("div");
    const placed = placePatternSvg(LAYERED, host, "in");
    expect(placed.finalText).toContain("data-style-group-id=");
    expect(host.querySelectorAll("path[data-style-group-id]")).toHaveLength(2);
  });

  it("takes markings out of the pattern and hands them back", () => {
    const withMarkings = syncMarkingsInSvg(LAYERED, {
      rectangles: [{ x: 10, y: 10, w: 50, h: 30 }] as any,
      draftingLines: [],
      draftingTexts: [],
    });
    expect(withMarkings).toContain("Markings");
    const host = document.createElement("div");
    const placed = placePatternSvg(withMarkings, host, "in");

    expect(placed.markings?.rectangles).toHaveLength(1);
    expect(host.querySelector("#Markings")).toBeNull();
    expect(placed.finalText).not.toContain("Markings");
  });

  it("leaves a plain pattern as it was, apart from the tags", () => {
    const plain = `<svg xmlns="http://www.w3.org/2000/svg" width="2in" height="1in"><g data-piece="Front"><path d="M0 0L1 1" stroke="#000"/></g></svg>`;
    const host = document.createElement("div");
    const placed = placePatternSvg(plain, host, "in");

    expect(placed.layers).toEqual([]);
    expect(placed.pieces.map((p) => p.name)).toEqual(["Front"]);
    expect(placed.dimensions).toEqual({ width: 192, height: 96 });
    expect(placed.finalText.replace(/ data-style-group-id="[^"]*"| data-element-id="[^"]*"| class="pattern-page"/g, "")).toBe(plain);
  });

  it("never projects the old outlines kept in the edit view, even when they're shown there", () => {
    const kept = LAYERED.replace("inkscape:label='Size S'", "inkscape:label='Original lines' data-layer='pp-original-lines'");
    const host = document.createElement("div");
    const placed = placePatternSvg(kept, host, "in");
    expect(placed.layers[0]).toMatchObject({ id: "pp-original-lines", visible: false });
    expect(host.querySelector("style#pp-layer-visibility")!.textContent).toContain("pp-original-lines");
  });
});
