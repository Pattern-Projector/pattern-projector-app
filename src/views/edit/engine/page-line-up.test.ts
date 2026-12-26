import { describe, it, expect } from "vitest";
import { prepareSvgForPaperImport } from "./io";

/** Pages 400 by 400 at 96 units an inch. */
const drawing = (body: string, width = 800) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="400" viewBox="0 0 ${width} 400">${body}</svg>`;
const prepare = (text: string) =>
  new DOMParser().parseFromString(prepareSvgForPaperImport(text, [], { cleanUp: true }).svg, "image/svg+xml");
const count = (doc: Document, what: string) => doc.querySelectorAll(what).length;

/** A sleeve across two pages, with a fold line and a label. */
const sleeve = `<path d="M100 300C200 50 600 50 700 300Z" fill="none" stroke="#000"/><path d="M200 250L600 260" fill="none" stroke="#000"/><text x="350" y="200">Sleeve</text>`;
const clip = (id: string, x: number, y = 0) => `<clipPath id="${id}"><path d="M${x} ${y}H${x + 400}V${y + 400}H${x}Z"/></clipPath>`;

/** A PDF saved with its pages together: each page clips the whole pattern, and the second is out by (dx, dy). */
const together = (dx: number, dy: number, art = sleeve) =>
  drawing(`<defs>${clip("a", 0)}${clip("b", 400)}</defs><g clip-path="url(#a)">${art}</g><g clip-path="url(#b)"><g transform="translate(${dx} ${dy})">${art}</g></g>`);

const page = (x: number, y: number, body: string) =>
  `<svg class="pattern-page" x="${x}" y="${y}" width="400" height="400" data-x="${x}" data-y="${y}" data-w="400" data-h="400" viewBox="0 0 400 400">${body}</svg>`;

describe("lining up pages that are out of place", () => {
  it.each([[0, 0], [0, 7], [-5, 0.5], [12, -9]])("draws a piece once when the next page is out by %d, %d", (dx, dy) => {
    const doc = prepare(together(dx, dy));
    expect(count(doc, "path")).toBe(2);
    expect(count(doc, "text")).toBe(1);
  });

  it("draws a piece once across stitched pages that are out", () => {
    const next = `<g transform="translate(-400 0)">${sleeve}</g>`;
    const doc = prepare(drawing(page(0, 0, sleeve) + page(406, 3, next)));
    expect(count(doc, "path")).toBe(2);
    expect(count(doc, "text")).toBe(1);
  });

  it("lines up a row of pages, each further out than the last", () => {
    const wide = `<path d="M100 300C300 50 900 50 1100 300Z" fill="none" stroke="#000"/><path d="M200 250L1000 260" fill="none" stroke="#000"/>`;
    const pages = [0, 1, 2].map((i) => page(i * 410, i * 4, `<g transform="translate(${-400 * i} 0)">${wide}</g>`)).join("");
    expect(count(prepare(drawing(pages, 1220)), "path")).toBe(2);
  });

  it("moves a page the right way inside a scaled group", () => {
    const half = (text: string) => text.replace(/<svg([^>]*)>/, "<svg$1><g transform=\"scale(2)\">").replace(/<\/svg>$/, "</g></svg>");
    const small = `<path d="M50 150C100 25 300 25 350 150Z" fill="none" stroke="#000"/><path d="M100 125L300 130" fill="none" stroke="#000"/>`;
    const tile = (id: string, x: number) => `<clipPath id="${id}"><path d="M${x} 0H${x + 200}V200H${x}Z"/></clipPath>`;
    const body = `<defs>${tile("a", 0)}${tile("b", 200)}</defs><g clip-path="url(#a)">${small}</g><g clip-path="url(#b)"><g transform="translate(0 4)">${small}</g></g>`;
    expect(count(prepare(half(drawing(body))), "path")).toBe(2);
  });

  it("leaves pages alone when all they share is marks printed whole on each", () => {
    const marks = (x: number) => [40, 200, 360].map((y, i) => `<path d="M${x} ${y}l${6 + i} 5l${-6 - i} 5z" fill="none" stroke="#000"/>`).join("");
    // The marks down the first page's right edge are half an inch or less from those down the next page's left.
    const doc = prepare(drawing(page(0, 0, marks(380)) + page(400, 0, marks(10))));
    expect(count(doc, "path")).toBe(6);
    expect(Array.from(doc.querySelectorAll("g[transform]"), (g) => g.getAttribute("transform"))).toEqual(["translate(400, 0)"]);
  });

  it("keeps size lines that are close together on each page", () => {
    const sizes = [0, 5, 10].map((n) => `<path d="M${100 - n} ${300 + n}C200 ${50 - n} 600 ${50 - n} ${700 + n} ${300 + n}Z" fill="none" stroke="#000"/>`).join("");
    expect(count(prepare(together(0, 5, sizes)), "path")).toBe(3);
  });

  it("isn't misled by dashes drawn one at a time", () => {
    const dashes = Array.from({ length: 30 }, (_, i) => `<path d="M${250 + i * 9} 100L${256 + i * 9} 100" fill="none" stroke="#f00"/>`).join("");
    const doc = prepare(together(0, 9, sleeve + dashes));
    expect(count(doc, 'path[stroke="#000"]')).toBe(2);
    expect(doc.querySelector('path[stroke="#f00"]')!.getAttribute("d")!.match(/M/g)).toHaveLength(30);
    expect(count(doc, 'path[stroke="#f00"]')).toBe(1);
  });
});
