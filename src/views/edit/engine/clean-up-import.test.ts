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
