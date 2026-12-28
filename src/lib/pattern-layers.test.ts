import { describe, it, expect } from "vitest";
import {
  readLayers, applyLayerVisibility, tagLayersInSvg, readPieces, applyPieceVisibility, setHiddenInSvgText, readHiddenInSvgText, readPieceLayers,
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
    expect(readHiddenInSvgText(text)).toEqual({ layers: ["layer-0"], pieces: ["Front", "Back & yoke"], pieceLayers: {} });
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


describe("layers a piece shows for itself", () => {
  const NAME = 'Sleeve "A" <cuff>';
  const ESCAPED = "Sleeve &quot;A&quot; &lt;cuff&gt;";
  const part = (piece: string, id: string) => `<g data-piece="${piece}" id="${id}"><path d="M0 0"/></g>`;
  const PATTERN = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">
<g inkscape:groupmode="layer" inkscape:label="4" data-layer="s4">${part(ESCAPED, "sleeve4")}${part("Skirt", "skirt4")}<path id="loose4" d="M0 0"/></g>
<g inkscape:groupmode="layer" inkscape:label="5" data-layer="s5">${part(ESCAPED, "sleeve5")}${part("Skirt", "skirt5")}</g>
<g data-fabric="main"><use id="copySleeve4" data-layer="s4" data-copy-of="${ESCAPED}"/><use id="copySkirt4" data-layer="s4" data-copy-of="Skirt"/><use id="copySleeve5" data-layer="s5" data-copy-of="${ESCAPED}"/><use id="copySkirt5" data-layer="s5" data-copy-of="Skirt"/></g>
</svg>`;
  const LAYERS = [{ id: "s4", name: "4", visible: true }, { id: "s5", name: "5", visible: false }];
  const OWN = { [NAME]: { s4: false, s5: true } };
  /** The ids of what the layers' style hides, itself or with the group it's in. */
  const hiddenIn = (svg: Element) => {
    const selector = svg.querySelector("style#pp-layer-visibility")?.textContent?.split("{")[0];
    return Array.from(svg.querySelectorAll("[id]")).filter((el) => selector && el.localName !== "style" && el.closest(selector)).map((el) => el.id);
  };

  it("show and hide its parts and its copies, and no other piece's", () => {
    const svg = parse(PATTERN);
    applyLayerVisibility(svg, LAYERS, OWN);
    expect(hiddenIn(svg)).toEqual(["sleeve4", "skirt5", "copySleeve4", "copySkirt5"]);
  });

  it("leave loose lines of a hidden layer hidden", () => {
    const svg = parse(PATTERN);
    applyLayerVisibility(svg, [{ ...LAYERS[0], visible: false }, LAYERS[1]], { Skirt: { s4: true } });
    expect(hiddenIn(svg)).toEqual(["sleeve4", "loose4", "sleeve5", "skirt5", "copySleeve4", "copySleeve5", "copySkirt5"]);
  });

  it("are the same in the text, and read back from it", () => {
    const text = setHiddenInSvgText(PATTERN, "layer", LAYERS, OWN);
    expect(readHiddenInSvgText(text)).toEqual({ layers: ["s5"], pieces: [], pieceLayers: OWN });
    expect(readPieceLayers(parse(text))).toEqual(OWN);
    expect(hiddenIn(parse(text))).toEqual(["sleeve4", "skirt5", "copySleeve4", "copySkirt5"]);
    // Written twice, there's still one style.
    expect(setHiddenInSvgText(text, "layer", LAYERS, OWN)).toBe(text);
  });

  it("stay when only the pattern's layers are changed, and when the pattern is opened", () => {
    const allShown = LAYERS.map((l) => ({ ...l, visible: true }));
    const text = setHiddenInSvgText(setHiddenInSvgText(PATTERN, "layer", LAYERS, OWN), "layer", allShown);
    expect(readHiddenInSvgText(text)).toMatchObject({ layers: [], pieceLayers: OWN });
    const svg = parse(text);
    readLayers(svg);
    expect(readPieceLayers(svg)).toEqual(OWN);
    expect(hiddenIn(svg)).toEqual(["sleeve4", "copySleeve4"]);
  });

  it("can be a piece's with an & in its name", () => {
    // Not checked by what it hides: jsdom doesn't find an & in an attribute, as browsers do.
    const own = { "Back & yoke": { s4: false } };
    const svg = parse(setHiddenInSvgText(PATTERN, "layer", [], own));
    expect(readPieceLayers(svg)).toEqual(own);
    expect(svg.querySelector("style")!.textContent).toContain('[data-layer="s4"] > [data-piece="Back & yoke"]');
  });

  it("are gone, with the style, once there are none", () => {
    const svg = parse(setHiddenInSvgText(PATTERN, "layer", [], OWN));
    applyLayerVisibility(svg, [], {});
    expect(svg.querySelector("style")).toBeNull();
    expect(setHiddenInSvgText(setHiddenInSvgText(PATTERN, "layer", [], OWN), "layer", [], {})).toBe(PATTERN);
  });

  it("are left out when they can't be read", () => {
    const text = (raw: string) => PATTERN.replace(/<svg[^>]*>/, (open) => `${open}<style id="pp-layer-visibility" data-piece-layers="${raw}"></style>`);
    expect(readHiddenInSvgText(text("%7Bnot"))).toMatchObject({ pieceLayers: {} });
    expect(readHiddenInSvgText(text(encodeURIComponent(JSON.stringify({ A: { s4: "yes" }, B: null, C: { s5: false } }))))).toMatchObject({ pieceLayers: { C: { s5: false } } });
  });
});
