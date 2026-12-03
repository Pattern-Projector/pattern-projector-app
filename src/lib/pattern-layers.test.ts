import { describe, it, expect } from "vitest";
import {
  readLayers, applyLayerVisibility, tagLayersInSvg, readPieces, applyPieceVisibility, setHiddenInSvgText, readHiddenInSvgText,
  mayHaveLayers,
} from "./pattern-layers";

const LAYERED = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">
<g inkscape:groupmode="layer" inkscape:label="Size S"><path d="M0 0L1 1"/></g>
<g inkscape:groupmode="layer" inkscape:label="Size M &amp; L"><path d="M0 0L2 2"/></g>
<g inkscape:groupmode="layer" inkscape:label="Size S"><path d="M0 0L3 3"/></g>
</svg>`;

const parse = (text: string) => new DOMParser().parseFromString(text, "image/svg+xml").documentElement;

describe("readLayers", () => {
  it("lists each layer once and tags all its groups", () => {
    const svg = parse(LAYERED);
    const layers = readLayers(svg);
    expect(layers.map((l) => l.name)).toEqual(["Size S", "Size M & L"]);
    expect(layers.every((l) => l.visible)).toBe(true);
    const ids = Array.from(svg.querySelectorAll("g")).map((g) => g.getAttribute("data-layer"));
    expect(ids).toEqual([layers[0].id, layers[1].id, layers[0].id]);
  });

  it("moves a layer hidden on its group to the visibility style", () => {
    const svg = parse(LAYERED.replace('inkscape:label="Size S">', 'inkscape:label="Size S" style="display:none;stroke:red">'));
    const layers = readLayers(svg);
    expect(layers[0].visible).toBe(false);
    expect(svg.querySelector("g")!.getAttribute("style")).toBe("stroke:red");
    expect(svg.querySelector("style#pp-layer-visibility")!.textContent).toContain(`[data-layer="${layers[0].id}"]`);
  });

  it("keeps ids and hidden layers when read again", () => {
    const svg = parse(LAYERED);
    const first = readLayers(svg);
    first[1].visible = false;
    applyLayerVisibility(svg, first);
    const again = readLayers(parse(new XMLSerializer().serializeToString(svg)));
    expect(again).toEqual(first);
  });

  it("names nested layers by their path", () => {
    const svg = parse(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">
<g inkscape:groupmode="layer" inkscape:label="Sizes"><g inkscape:groupmode="layer" inkscape:label="12"><path d="M0 0"/></g></g></svg>`);
    expect(readLayers(svg).map((l) => l.name)).toEqual(["Sizes", "Sizes / 12"]);
  });

  it("doesn't treat plain groups as layers", () => {
    const svg = parse(`<svg xmlns="http://www.w3.org/2000/svg"><g id="front"><path d="M0 0"/></g><g id="back"/></svg>`);
    expect(readLayers(svg)).toEqual([]);
  });
});

describe("applyLayerVisibility", () => {
  it("hides with one style and removes it when all are shown", () => {
    const host = document.createElement("div");
    host.innerHTML = LAYERED;
    const layers = readLayers(host.querySelector("svg")!);
    applyLayerVisibility(host, layers.map((l, i) => ({ ...l, visible: i !== 0 })));
    expect(host.querySelectorAll("style#pp-layer-visibility").length).toBe(1);
    applyLayerVisibility(host, layers);
    expect(host.querySelector("style#pp-layer-visibility")).toBeNull();
  });
});

describe("tagLayersInSvg", () => {
  it("hides named layers without removing their content", () => {
    const out = tagLayersInSvg(LAYERED, ["Size M & L"]);
    expect((out.match(/<path/g) || []).length).toBe(3);
    const layers = readLayers(parse(out));
    expect(layers.find((l) => l.name === "Size M & L")!.visible).toBe(false);
    expect(layers.find((l) => l.name === "Size S")!.visible).toBe(true);
  });

  it("leaves out a hidden layer that's too big, and says so", () => {
    const leftOut: string[] = [];
    const big = `<g inkscape:groupmode="layer" inkscape:label="Size XL">${'<path d="M0 0L1 1"/>'.repeat(200)}</g>`;
    const text = LAYERED.replace("</svg>", `${big}</svg>`);
    const out = tagLayersInSvg(text, ["Size M & L", "Size XL"], { leftOut, maxHiddenChars: 1000 });
    expect(leftOut).toEqual(["Size XL"]);
    const layers = readLayers(parse(out));
    expect(layers.map((l) => l.name)).toEqual(["Size S", "Size M & L"]);
    expect(layers.find((l) => l.name === "Size M & L")!.visible).toBe(false);
    expect(out).not.toContain("Size XL");
    expect((out.match(/<path/g) || []).length).toBe(3);
  });

  it("keeps a big layer that's shown, and every hidden layer when not asked", () => {
    const big = `<g inkscape:groupmode="layer" inkscape:label="Size XL">${'<path d="M0 0L1 1"/>'.repeat(200)}</g>`;
    const text = LAYERED.replace("</svg>", `${big}</svg>`);
    const leftOut: string[] = [];
    tagLayersInSvg(text, [], { leftOut, maxHiddenChars: 1000 });
    expect(leftOut).toEqual([]);
    expect((tagLayersInSvg(text, ["Size XL"]).match(/<path/g) || []).length).toBe(203);
  });

  it("leaves an SVG without layers alone", () => {
    const plain = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>`;
    expect(tagLayersInSvg(plain, [])).toBe(plain);
  });
});

describe("pieces", () => {
  const PIECES = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">
<g data-piece="Front"><path d="M0 0"/></g>
<g inkscape:groupmode="layer" inkscape:label="Size S"><g data-piece="Front"><path d="M0 0"/></g><g data-piece="Back &amp; yoke"><path d="M0 0"/></g></g>
</svg>`;

  it("lists each piece once, and hides one in every layer it's on", () => {
    const svg = parse(PIECES);
    const pieces = readPieces(svg);
    expect(pieces.map((p) => p.name)).toEqual(["Front", "Back & yoke"]);
    applyPieceVisibility(svg, pieces.map((p) => ({ ...p, visible: p.name !== "Front" })));
    expect(readPieces(svg).find((p) => p.name === "Front")!.visible).toBe(false);
    expect(svg.querySelector("style#pp-piece-visibility")!.textContent).toContain('[data-piece="Front"]');
  });

  it("keeps the pattern's text up to date, and reads it back", () => {
    const pieces = readPieces(parse(PIECES)).map((p) => ({ ...p, visible: false }));
    let text = setHiddenInSvgText(PIECES, "piece", pieces);
    text = setHiddenInSvgText(text, "layer", [{ id: "layer-0", name: "Size S", visible: false }]);
    expect(readHiddenInSvgText(text)).toEqual({ layers: ["layer-0"], pieces: ["Front", "Back & yoke"] });
    // Still a pattern that opens, with what's hidden hidden.
    const svg = parse(text);
    expect(readPieces(svg).every((p) => !p.visible)).toBe(true);
    // Shown again: the style goes.
    const shownAgain = setHiddenInSvgText(text, "piece", pieces.map((p) => ({ ...p, visible: true })));
    expect(shownAgain).not.toContain("pp-piece-visibility");
    expect(readHiddenInSvgText(shownAgain).layers).toEqual(["layer-0"]);
  });
});

describe("mayHaveLayers", () => {
  it("says yes whenever readLayers could find a layer, and no for a plain pattern", () => {
    expect(mayHaveLayers(LAYERED)).toBe(true);
    expect(mayHaveLayers(`<svg><g inkscape:groupmode = 'layer'/></svg>`)).toBe(true);
    expect(mayHaveLayers(`<svg><g data-layer="layer-0"/></svg>`)).toBe(true);
    const plain = `<svg xmlns="http://www.w3.org/2000/svg"><g id="front"><path d="M0 0L1 1"/></g></svg>`;
    expect(mayHaveLayers(plain)).toBe(false);
    expect(readLayers(parse(plain))).toEqual([]);
  });
});

