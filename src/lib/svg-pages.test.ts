import { describe, it, expect } from "vitest";
import { readPages, removePages, showAllPages, writePages } from "./svg-pages";

const svgOf = (attrs: string) =>
  new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}><g id="Front"/></svg>`, "image/svg+xml").documentElement;

describe("pages in a pattern SVG", () => {
  const pages = [
    { id: "pattern", title: "Pattern", x: 10, y: 20, width: 400, height: 300 },
    { id: "main", title: "Main", x: 602, y: 20, width: 1920, height: 3456 },
  ];

  it("writes the pattern as the viewBox, at the scale the size had, and every page as a view and an Inkscape page", () => {
    // 0.75 pt to a unit (96 to the inch)
    const svg = svgOf('viewBox="10 20 2512 3456" width="1884pt" height="2592pt"');
    svg.setAttribute("xmlns:inkscape", "http://www.inkscape.org/namespaces/inkscape");
    writePages(svg, pages);
    expect(svg.getAttribute("viewBox")).toBe("10 20 400 300");
    expect(svg.getAttribute("width")).toBe("300pt");
    expect(svg.getAttribute("height")).toBe("225pt");
    expect(readPages(svg)).toEqual(pages);
    // Inkscape's pages are from the first one's corner.
    const ink = Array.from(svg.getElementsByTagName("inkscape:page")).map((p) => [p.getAttribute("inkscape:label"), p.getAttribute("x"), p.getAttribute("y")]);
    expect(ink).toEqual([["Pattern", "0", "0"], ["Main", "592", "0"]]);

    // Still a file a browser reads (its namespaces declared once on it).
    const text = new XMLSerializer().serializeToString(svg);
    expect(text.match(/<svg[^>]*>/)![0].match(/xmlns:inkscape=/g)).toHaveLength(1);
    expect(new DOMParser().parseFromString(text, "image/svg+xml").querySelector("parsererror")).toBeNull();

    // Written again: replaced, not added to.
    writePages(svg, pages);
    expect(svg.querySelectorAll("view")).toHaveLength(2);
    expect(svg.getElementsByTagName("sodipodi:namedview")).toHaveLength(1);
  });

  it("shows every page at once, the pattern where it was and at the same scale", () => {
    const svg = svgOf('viewBox="0 0 2512 3456" width="1884pt" height="2592pt"');
    writePages(svg, pages);
    showAllPages(svg);
    expect(svg.getAttribute("viewBox")).toBe("10 20 2512 3456");
    expect(svg.getAttribute("width")).toBe("1884pt");
    expect(svg.getAttribute("height")).toBe("2592pt");
  });

  it("takes out only its own pages: views made elsewhere stay", () => {
    const svg = svgOf('viewBox="0 0 100 100"');
    const other = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "view");
    other.setAttribute("id", "detail");
    other.setAttribute("viewBox", "0 0 50 50");
    svg.appendChild(other);
    writePages(svg, pages);
    removePages(svg);
    expect(readPages(svg).map((p) => p.id)).toEqual(["detail"]);
    expect(svg.getElementsByTagName("sodipodi:namedview")).toHaveLength(0);
  });
});
