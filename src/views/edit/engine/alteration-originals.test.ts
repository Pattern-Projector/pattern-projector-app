import { describe, expect, it } from "vitest";
import { embedAlterationOriginals, liftAlterationOriginals } from "./alteration-originals";

function svgWith(body: string): Element {
  return new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`, "image/svg+xml").documentElement;
}

const piece = (name: string) => `<g data-piece="${name}"><path d="M0 0L1 1"/></g>`;

describe("alteration originals in a saved file", () => {
  // A piece is a group in each layer it's on: here two.
  const body = `<g data-layer="a">${piece("Skirt")}${piece("Skirt (Altered)")}</g><g data-layer="b">${piece("Skirt")}${piece("Skirt (Altered)")}</g>`;
  const pieces = (root: Element) => Array.from(root.querySelectorAll("g[data-piece]")).map((g) => g.getAttribute("data-piece"));

  it("keeps every part of the original inside the altered piece's parts, hidden and not pieces of their own", () => {
    const root = svgWith(body);
    embedAlterationOriginals(root, [{ piece: "Skirt (Altered)", original: "Skirt" }]);

    expect(pieces(root)).toEqual(["Skirt (Altered)", "Skirt (Altered)"]);
    const wrappers = Array.from(root.querySelectorAll("g[data-pp-original]"));
    expect(wrappers).toHaveLength(2);
    expect(wrappers.every((w) => w.getAttribute("display") === "none" && !!w.querySelector("path"))).toBe(true);
  });

  it("puts each part back beside its altered part when the file is opened", () => {
    const root = svgWith(body);
    embedAlterationOriginals(root, [{ piece: "Skirt (Altered)", original: "Skirt" }]);

    expect(liftAlterationOriginals(root)).toEqual(["Skirt"]);
    expect(pieces(root)).toEqual(["Skirt", "Skirt (Altered)", "Skirt", "Skirt (Altered)"]);
    expect(root.querySelector("g[data-pp-original]")).toBeNull();
    for (const layer of Array.from(root.querySelectorAll("g[data-layer]"))) {
      expect(Array.from(layer.children).map((c) => c.getAttribute("data-piece"))).toEqual(["Skirt", "Skirt (Altered)"]);
    }
  });

  it("leaves a part where it is when the altered piece has nothing beside it", () => {
    const root = svgWith(`<g data-layer="a">${piece("Skirt")}</g><g data-layer="b">${piece("Skirt")}${piece("Skirt (Altered)")}</g>`);
    embedAlterationOriginals(root, [{ piece: "Skirt (Altered)", original: "Skirt" }]);
    expect(pieces(root)).toEqual(["Skirt", "Skirt (Altered)"]);
    expect(root.querySelectorAll("g[data-pp-original]")).toHaveLength(1);
  });

  it("leaves the pieces alone when the original isn't in the file", () => {
    const root = svgWith(body);
    embedAlterationOriginals(root, [{ piece: "Skirt (Altered)", original: "Missing" }]);
    expect(root.querySelector("g[data-pp-original]")).toBeNull();
    expect(pieces(root)).toHaveLength(4);
  });
});
