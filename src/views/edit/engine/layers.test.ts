import { describe, it, expect } from "vitest";
import { liftLayers, putLayersOutside } from "./layers";
import { readLayers } from "@/lib/pattern-layers";

const parse = (text: string) => new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
const layerOf = (el: Element) => JSON.parse(el.getAttribute("data-paper-data") || "{}").layer;

const LAYERED = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">
<g inkscape:groupmode="layer" inkscape:label="Size 10" transform="translate(5 0)"><path id="a" d="M0 0L1 1"/></g>
<g inkscape:groupmode="layer" inkscape:label="Size 12" style="display:none"><path id="b" d="M0 0L2 2"/></g>
<path id="shared" d="M0 0L3 3"/>
</svg>`;

describe("liftLayers", () => {
  it("tags what's in each layer and takes the layer groups away", () => {
    const svg = parse(LAYERED);
    const { layers } = liftLayers(svg);
    expect(layers.map((l) => [l.name, l.visible])).toEqual([["Size 10", true], ["Size 12", false]]);
    expect(svg.querySelectorAll("g").length).toBe(0);
    expect(layerOf(svg.querySelector("#a")!)).toBe(layers[0].id);
    expect(layerOf(svg.querySelector("#b")!)).toBe(layers[1].id);
    expect(svg.querySelector("#shared")!.hasAttribute("data-paper-data")).toBe(false);
    // The layer's transform goes on what was in it.
    expect(svg.querySelector("#a")!.getAttribute("transform")).toBe("translate(5 0)");
    // Hidden, not removed: no visibility style left to remove it with.
    expect(svg.querySelector("style")).toBeNull();
  });

  it("keeps the ids of layers the pattern already has", () => {
    const { layers: first } = liftLayers(parse(LAYERED));
    const svg = parse(LAYERED.replace("Size 10", "Size 14"));
    const { layers: merged } = liftLayers(svg, first);
    expect(merged.map((l) => l.name)).toEqual(["Size 10", "Size 12", "Size 14"]);
    expect(new Set(merged.map((l) => l.id)).size).toBe(3);
    expect(layerOf(svg.querySelector("#b")!)).toBe(first[1].id);
  });
});

describe("putLayersOutside", () => {
  const SAVED = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">
<g id="Front" data-piece="Front"><path id="f10" data-paper-data='{"layer":"s10"}' d="M0 0"/><path id="f12" data-paper-data='{"layer":"s12"}' d="M0 0"/><path id="grain" d="M0 0"/></g>
<g id="Back" data-piece="Back"><path id="b10" data-paper-data='{"layer":"s10"}' d="M0 0"/></g>
</svg>`;
  const LAYERS = [
    { id: "s10", name: "Size 10", visible: true },
    { id: "s12", name: "Size 12", visible: false },
  ];

  it("writes a layer for each, with each piece's part inside", () => {
    const svg = parse(SAVED);
    putLayersOutside(svg, LAYERS);
    const size10 = svg.querySelector('g[inkscape\\:label="Size 10"], g[data-layer="s10"]')!;
    expect(size10.getAttribute("inkscape:groupmode")).toBe("layer");
    expect(Array.from(size10.querySelectorAll("g[data-piece]")).map((g) => g.getAttribute("data-piece"))).toEqual(["Front", "Back"]);
    // What's on no layer stays in the piece's own group; a piece left empty goes.
    expect(svg.querySelector("#Front #grain")).not.toBeNull();
    expect(svg.querySelector("#Back")).toBeNull();
    // Size 12 is hidden by the layer style, not left out.
    expect(svg.querySelector("#f12")).not.toBeNull();
    expect(readLayers(svg).find((l) => l.name === "Size 12")!.visible).toBe(false);
  });

  it("opens again as the same pieces, each path on its layer", () => {
    const svg = parse(SAVED);
    putLayersOutside(svg, LAYERS);
    const reopened = parse(new XMLSerializer().serializeToString(svg));
    const { layers } = liftLayers(reopened);
    expect(layers.map((l) => [l.name, l.visible])).toEqual([["Size 10", true], ["Size 12", false]]);
    const pieces = Array.from(reopened.children).filter((c) => c.matches("g[data-piece]"));
    expect(pieces.map((g) => g.getAttribute("data-piece")).sort()).toEqual(["Back", "Front"]);
    const front = pieces.find((g) => g.getAttribute("data-piece") === "Front")!;
    expect(Array.from(front.querySelectorAll("path")).map((p) => p.id).sort()).toEqual(["f10", "f12", "grain"]);
    expect(layerOf(reopened.querySelector("#f12")!)).toBe(layers.find((l) => l.name === "Size 12")!.id);
  });
});
