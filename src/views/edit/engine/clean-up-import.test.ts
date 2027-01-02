import { describe, it, expect } from "vitest";
import { prepareSvgForPaperImport } from "./io";

const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const pathsIn = (text: string) => Array.from(new DOMParser().parseFromString(text, "image/svg+xml").querySelectorAll("path"));
const prepare = (body: string, cleanUp = true) => pathsIn(prepareSvgForPaperImport(svg(body), [], { cleanUp }).svg);

describe("clean-up of imported paths", () => {
  it("keeps only the last of a path drawn again the same", () => {
    const paths = prepare(`<path id="a" d="M0 0 L10 10" stroke="#000"/><path id="b" d="M0 0 L10 10" stroke="#000"/>`);
    expect(paths.map((p) => p.getAttribute("id"))).toEqual(["b"]);
  });

  it("treats copies a hair apart as the same", () => {
    const paths = prepare(`<path d="M0 0 L10.001 10" stroke="#000"/><path d="M0.002 0 L10 10.0004" stroke="#000"/>`);
    expect(paths).toHaveLength(1);
  });

  it("treats copies from overlapping pages, a few hundredths apart, as the same", () => {
    const paths = prepare(`<path d="M1103.55 249.05l68.52 -1.85l28.94 0.05z" stroke="#000"/><path d="M1103.6028 249.1053l68.52 -1.85l28.94 0.05z" stroke="#000"/>`);
    expect(paths).toHaveLength(1);
  });

  it("takes out a leftover line that's drawn again in a piece", () => {
    const paths = prepare(
      `<g data-piece="Leftovers" id="Leftovers" data-paper-data='{"isLeftovers":true}' stroke="#000"><path d="M0 0 L10 10"/><path d="M50 50 L60 60"/></g>` +
        `<g data-piece="Back" id="Back"><path d="M0.05 0 L10 10.05" stroke="#000" stroke-dasharray="5,2.5"/></g>`,
    );
    expect(paths.map((p) => p.getAttribute("d"))).toEqual(["M50 50 L60 60", "M0.05 0 L10 10.05"]);
  });

  it("keeps paths that look different", () => {
    const paths = prepare(`<path d="M0 0 L10 10" stroke="#000"/><path d="M0 0 L10 10" stroke="#f00"/><path d="M0 0 L10 11" stroke="#000"/>`);
    expect(paths).toHaveLength(3);
  });

  it("keeps the same drawing under a different transform", () => {
    const paths = prepare(`<g transform="translate(5 0)"><path d="M0 0 L10 10" stroke="#000"/></g><g><path d="M0 0 L10 10" stroke="#000"/></g>`);
    expect(paths).toHaveLength(2);
  });

  it("keeps the same drawing in another piece", () => {
    const paths = prepare(`<g data-piece="Front" id="Front"><path d="M0 0 L10 10" stroke="#000"/></g><g data-piece="Back" id="Back"><path d="M0 0 L10 10" stroke="#000"/></g>`);
    expect(paths).toHaveLength(2);
  });

  it("keeps see-through paths, since drawing one twice looks different", () => {
    const paths = prepare(`<path d="M0 0 L10 10" stroke="#000" opacity="0.5"/><path d="M0 0 L10 10" stroke="#000" opacity="0.5"/>`);
    expect(paths).toHaveLength(2);
  });

  it("still cleans up when a group says its blend mode is normal", () => {
    const paths = prepare(`<g style="mix-blend-mode: normal"><path d="M0 0 L10 10" stroke="#000"/><path d="M0 0 L10 10" stroke="#000"/></g>`);
    expect(paths).toHaveLength(1);
  });

  it("keeps coloured paths in a group that blends", () => {
    const paths = prepare(`<g style="mix-blend-mode: multiply"><path d="M0 0 L10 10" stroke="#d6246e" fill="none"/><path d="M0 0 L10 10" stroke="#d6246e" fill="none"/></g>`);
    expect(paths).toHaveLength(2);
  });

  it("cleans up black lines in a group that blends, which look the same drawn twice", () => {
    const paths = prepare(`<g style="mix-blend-mode: multiply" stroke="#000000"><path d="M0 0 L10 10" fill="none"/><path d="M0 0 L10 10" fill="none"/></g>`);
    expect(paths).toHaveLength(1);
  });

  it("keeps what the app noted on a copy that's taken out", () => {
    const paths = prepare(`<path d="M0 0 L10 10" stroke="#000" data-paper-data='{"foldSide":3}'/><path d="M0.05 0 L10 10" stroke="#000"/>`);
    expect(paths).toHaveLength(1);
    expect(JSON.parse(paths[0].getAttribute("data-paper-data")!)).toEqual({ foldSide: 3 });
  });

  it("takes out a label drawn again a hair away, and keeps one somewhere else", () => {
    const doc = new DOMParser().parseFromString(
      prepareSvgForPaperImport(
        svg(`<text x="10" y="20" font-size="11">Cut 2</text><text x="10.04" y="20.04" font-size="11">Cut 2</text><text x="60" y="20" font-size="11">Cut 2</text>`),
        [],
        { cleanUp: true },
      ).svg,
      "image/svg+xml",
    );
    expect(Array.from(doc.querySelectorAll("text")).map((t) => t.getAttribute("x"))).toEqual(["10.04", "60"]);
  });

  it("takes out a path that draws nothing", () => {
    const paths = prepare(`<path d="M5 5" stroke="#000"/><path d="M5 5 Z" stroke="#000"/><path d="M0 0 L1 1" stroke="#000"/>`);
    expect(paths).toHaveLength(1);
  });

  it("leaves everything alone unless asked", () => {
    const paths = prepare(`<path d="M0 0 L10 10" stroke="#000"/><path d="M0 0 L10 10" stroke="#000"/>`, false);
    expect(paths).toHaveLength(2);
  });
});

describe("joining lines drawn in pieces", () => {
  const line = (d: string, extra = "") => `<path d="${d}" fill="none" stroke="#000" ${extra}/>`;
  const ds = (paths: Element[]) => paths.map((p) => p.getAttribute("d"));

  it("joins straight pieces end to end into one line", () => {
    const paths = prepare(line("M0 0L0 5", 'data-element-id="a"') + line("M0 5L0 10", 'data-element-id="b"') + line("M0 10L3 14", 'data-element-id="c"'));
    expect(ds(paths)).toEqual(["M0 0L0 10L3 14"]);
  });

  it("joins pieces a hair apart, in any order", () => {
    const paths = prepare(line("M0 5.004L0 10") + line("M0 0L0 5"));
    expect(ds(paths)).toEqual(["M0 0L0 10"]);
  });

  it("joins curves without changing them", () => {
    const paths = prepare(line("M0 0C5 0 10 5 10 10") + line("M10 10L20 10 30 10"));
    expect(ds(paths)).toEqual(["M0 0C5 0 10 5 10 10 L20 10 30 10"]);
  });

  it("leaves dashed, filled and see-through pieces apart", () => {
    // Dashed pieces aren't joined into one run (their dashes would run on), only gathered as parts of one path.
    expect(ds(prepare(line("M0 0L0 5", 'stroke-dasharray="2 1"') + line("M0 5L0 10", 'stroke-dasharray="2 1"')))).toEqual(["M0 0L0 5 M0 5L0 10"]);
    expect(prepare(`<path d="M0 0L0 5" stroke="#000"/><path d="M0 5L0 10" stroke="#000"/>`)).toHaveLength(2);
    expect(prepare(line("M0 0L0 5", 'stroke-opacity="0.5"') + line("M0 5L0 10", 'stroke-opacity="0.5"'))).toHaveLength(2);
  });

  it("leaves pieces apart that look different or are in different groups", () => {
    expect(prepare(line("M0 0L0 5") + line("M0 5L0 10", 'stroke-width="3"'))).toHaveLength(2);
    expect(prepare(`<g>${line("M0 0L0 5")}</g><g>${line("M0 5L0 10")}</g>`)).toHaveLength(2);
  });

  it("leaves pieces apart that are moved differently", () => {
    expect(prepare(line("M0 0L0 5", 'transform="translate(20 0)"') + line("M0 5L0 10"))).toHaveLength(2);
  });

  it("leaves apart two sizes of a piece that start and end at the same corner", () => {
    const sizes = ["M0 0L0 50L50 50L0 0", "M0 0L0 60L60 60L0 0"];
    expect(ds(prepare(line(sizes[0]) + line(sizes[1])))).toEqual(sizes);
  });

  it("leaves closed shapes and paths with more than one part alone", () => {
    expect(prepare(line("M0 0L0 5L5 5Z") + line("M0 0L0 -5"))).toHaveLength(2);
    expect(prepare(line("M0 0L0 5M3 3L4 4") + line("M4 4L5 5"))).toHaveLength(2);
  });

  it("takes out a copy that's only named differently", () => {
    const paths = prepare(`<path d="M0 0 L10 10" stroke="#000" data-element-id="p0_e1"/><path d="M0 0 L10 10" stroke="#000" data-element-id="p1_e1"/>`);
    expect(paths).toHaveLength(1);
  });
});

describe("gathering lines drawn in bits", () => {
  // 72 units an inch, as PDFs are: a bit's at most 18 units across, the gap between bits at most 5.76.
  const pdf = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="10in" height="10in" viewBox="0 0 720 720">${body}</svg>`;
  const prepared = (body: string) => pathsIn(prepareSvgForPaperImport(pdf(body), [], { cleanUp: true }).svg);
  const bit = (d: string, extra = "") => `<path d="${d}" fill="none" stroke="#000" ${extra}/>`;
  const dashes = (n: number, y = 0, extra = "") => Array.from({ length: n }, (_, i) => bit(`M${i * 9} ${y}L${i * 9 + 6} ${y}`, extra)).join("");

  it("gathers a dashed line drawn a dash at a time into one path, each dash where it was", () => {
    const paths = prepared(dashes(40));
    expect(paths).toHaveLength(1);
    const d = paths[0].getAttribute("d")!;
    expect(d.match(/M/g)).toHaveLength(40);
    expect(d.startsWith("M0 0L6 0 M9 0L15 0")).toBe(true);
  });

  it("gathers a line's crosses and boxes with its dashes", () => {
    const cross = bit("M7 -2L9 2") + bit("M7 2L9 -2");
    const paths = prepared(bit("M0 0L6 0") + cross + bit("M10 0L16 0"));
    expect(paths).toHaveLength(1);
  });

  it("keeps lines apart that are further apart than a gap", () => {
    expect(prepared(dashes(10, 0) + dashes(10, 20))).toHaveLength(2);
  });

  it("keeps bits apart that look different, are in different groups or were drawn in the app", () => {
    expect(prepared(dashes(5) + dashes(5, 3, 'stroke-width="3"'))).toHaveLength(2);
    expect(prepared(`<g>${dashes(5)}</g><g>${dashes(5, 3)}</g>`)).toHaveLength(2);
    expect(prepared(dashes(5, 0, `data-paper-data='{"drawn":true}'`))).toHaveLength(5);
    expect(prepared(dashes(5, 0, `data-paper-data='{"layer":"a"}'`))).toHaveLength(1);
  });

  it("leaves long lines, and lines meeting them, as they are", () => {
    // A seam (well over a quarter inch) and a notch at its end.
    expect(prepared(bit("M0 0L200 0") + bit("M200 0L204 0", 'stroke-width="2"'))).toHaveLength(2);
    expect(prepared(bit("M0 0L200 0") + bit("M202 -3L202 3"))).toHaveLength(2);
  });

  it("measures by the path's own units", () => {
    // Written a tenth the size and drawn ten times it: dashes of 6 and gaps of 3 in the drawing.
    expect(prepared(`<g transform="scale(10)">${Array.from({ length: 5 }, (_, i) => bit(`M${i * 0.9} 0L${i * 0.9 + 0.6} 0`)).join("")}</g>`)).toHaveLength(1);
    // Drawn ten times the size: dashes of 60, too long to be bits.
    expect(prepared(`<g transform="scale(10)">${Array.from({ length: 5 }, (_, i) => bit(`M${i * 9} 0L${i * 9 + 6} 0`)).join("")}</g>`)).toHaveLength(5);
  });
});

describe("copies on stitched pages", () => {
  // As the import view stitches them: a page each, at its own place, with the line numbered from the page's corner.
  const page = (x: number, body: string) => `<svg class="pattern-page" x="${x}" y="0" width="60" height="100" data-x="${x}" data-y="0">${body}</svg>`;

  it("takes out the copy on the next page of a line in the overlap", () => {
    const paths = prepare(page(0, `<path d="M45 10 C50 20 55 20 58 30" stroke="#000"/>`) + page(40, `<path d="M5 10 C10 20 15 20 18 30" stroke="#000"/>`));
    expect(paths).toHaveLength(1);
  });

  it("takes out a copy placed by the path's own transform", () => {
    const paths = prepare(
      page(0, `<path d="M0 0 L10 10" transform="matrix(1 0 0 1 45 5)" stroke="#000"/>`) + page(40, `<g><path d="M0 0 L10 10" transform="matrix(1 0 0 1 5 5)" stroke="#000"/></g>`),
    );
    expect(paths).toHaveLength(1);
  });

  it("keeps lines at the same place on their pages, which are apart in the drawing", () => {
    expect(prepare(page(0, `<path d="M0 0 L10 10" stroke="#000"/>`) + page(40, `<path d="M0 0 L10 10" stroke="#000"/>`))).toHaveLength(2);
  });

  it("keeps arcs that only share their ends", () => {
    expect(prepare(`<path d="M0 0 A5 5 0 0 1 10 0" stroke="#000"/><path d="M0 0 A9 9 0 0 1 10 0" stroke="#000"/>`)).toHaveLength(2);
  });

  it("keeps a line that two layers each draw", () => {
    const line = (layer: string) => `<path d="M0 0 L10 10" stroke="#000" data-paper-data='{"layer":"${layer}"}'/>`;
    expect(prepare(line("layer-1") + line("layer-2"))).toHaveLength(2);
  });

  it("takes out a label repeated on the next page", () => {
    const out = prepareSvgForPaperImport(svg(page(0, `<text x="45" y="20">Cut 2</text>`) + page(40, `<text x="5" y="20">Cut 2</text>`)), [], { cleanUp: true }).svg;
    expect(new DOMParser().parseFromString(out, "image/svg+xml").querySelectorAll("text")).toHaveLength(1);
  });
});

describe("grids drawn as boxes", () => {
  const box = (x: number, y: number, w = 10, extra = "") => `<path d="M${x} ${y}L${x + w} ${y}L${x + w} ${y + w}L${x} ${y + w}Z" fill="none" stroke="#000" ${extra}/>`;
  const grid = (cols: number, rows: number, extra = "") =>
    Array.from({ length: cols * rows }, (_, i) => box((i % cols) * 10, Math.floor(i / cols) * 10, 10, extra)).join("");

  it("makes a grid of boxes into one path of its lines, each drawn once", () => {
    const paths = prepare(grid(6, 5));
    expect(paths).toHaveLength(1);
    const d = paths[0].getAttribute("d")!;
    // 6 lines across and 7 down, not 30 boxes.
    expect(d.match(/M/g)).toHaveLength(13);
    expect(d).toContain("M0 0L60 0");
    expect(d).toContain("M0 0L0 50");
    expect(d).toContain("M60 0L60 50");
  });

  it("keeps a few boxes as boxes", () => {
    const paths = prepare(grid(3, 3));
    expect(paths).toHaveLength(9);
  });

  it("keeps what the lines look like", () => {
    const paths = prepare(grid(5, 5, 'stroke-width="2"'));
    expect(paths.every((p) => p.getAttribute("stroke-width") === "2")).toBe(true);
  });

  it("keeps boxes that are filled", () => {
    const filled = Array.from({ length: 25 }, (_, i) => `<path d="M${i * 10} 0L${i * 10 + 10} 0L${i * 10 + 10} 10L${i * 10} 10Z" fill="#f00" stroke="#000"/>`).join("");
    expect(prepare(filled)).toHaveLength(25);
  });

  it("keeps boxes that look different apart", () => {
    const red = Array.from({ length: 25 }, (_, i) => box((i % 5) * 10 + 500, Math.floor(i / 5) * 10, 10).replace("#000", "#f00")).join("");
    const paths = prepare(grid(5, 5) + red);
    expect(paths.map((p) => p.getAttribute("stroke")).sort()).toEqual(["#000", "#f00"]);
  });

  it("makes a grid split over many same-looking clipped groups into one path, as PDFs write them", () => {
    const rows = Array.from({ length: 6 }, (_, r) => `<g clip-path="url(#page)">${Array.from({ length: 8 }, (_, c) => box(c * 10, r * 10)).join("")}</g>`).join("");
    const paths = prepare(`<defs><clipPath id="page"><path d="M0 0H100V100H0Z"/></clipPath></defs>${rows}`);
    const grid = paths.filter((p) => p.getAttribute("stroke") === "#000");
    expect(grid).toHaveLength(1);
    // 7 lines across and 9 down.
    expect(grid[0].getAttribute("d")!.match(/M/g)).toHaveLength(16);
  });

  it("keeps boxes that aren't upright", () => {
    const slanted = Array.from({ length: 25 }, (_, i) => `<path d="M${i * 10} 0L${i * 10 + 10} 2L${i * 10 + 10} 12L${i * 10} 10Z" fill="none" stroke="#000"/>`).join("");
    expect(prepare(slanted)).toHaveLength(25);
  });

  it("leaves a grid alone unless asked", () => {
    expect(prepare(grid(6, 5), false)).toHaveLength(30);
  });
});

describe("shapes filled with a pattern", () => {
  const dots = (id: string) => `<pattern id="${id}" patternUnits="userSpaceOnUse" width="4" height="4"><path d="M0 0H1V1H0Z" fill="#222"/></pattern>`;
  const defs = `<defs>${dots("p0_p1")}${dots("p1_p1")}</defs>`;
  const looks = (body: string, cleanUp = true) => prepare(defs + body, cleanUp).map((p) => [p.id, p.getAttribute("fill"), p.getAttribute("stroke")]);

  it("keep their outline without the fill", () => {
    expect(looks(`<path id="notch" d="M0 0L10 0L5 10Z" fill="url(#p0_p1)" stroke="#221f21"/>`)).toEqual([["notch", "none", "#221f21"]]);
    expect(looks(`<g stroke="#221f21"><path id="notch" d="M0 0L10 0L5 10Z" fill="url(#p0_p1)"/></g>`)).toEqual([["notch", "none", null]]);
  });

  it("go when they're only a fill", () => {
    expect(looks(`<path id="dots" d="M0 0L10 0L5 10Z" fill="url(#p0_p1)"/><path id="none" d="M0 0L10 0L5 10Z" fill="url(#p0_p1)" stroke="none"/>`)).toEqual([]);
  });

  it("have an outline drawn in a pattern made black", () => {
    const notch = `<path id="two" d="M0 0L10 0L5 10" fill="url(#p0_p1)" stroke="url(#p0_p1)"/><path id="third" d="M0 0L5 10" fill="none" stroke="url(#p0_p1)"/>`;
    expect(looks(notch, false)).toEqual([["two", "none", "#000000"], ["third", "none", "#000000"]]);
    // Tidied, its sides are one line.
    expect(prepare(defs + notch).map((p) => p.getAttribute("d"))).toEqual(["M0 0L10 0L5 10 M0 0L5 10"]);
  });

  it("are drawn once when two pages have them, with a pattern each", () => {
    const notch = (page: number) =>
      `<path id="n${page}" data-style-group-id="path__url(#p${page}_p1)__1__none" d="M0 0L10 0L5 10" fill="url(#p${page}_p1)" stroke="url(#p${page}_p1)"/>`;
    expect(looks(notch(0) + notch(1))).toEqual([["n1", "none", "#000000"]]);
  });
});
