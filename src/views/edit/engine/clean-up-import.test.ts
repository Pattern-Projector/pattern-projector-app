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

  it("keeps paths in a group that blends", () => {
    const paths = prepare(`<g style="mix-blend-mode: multiply"><path d="M0 0 L10 10" stroke="#000"/><path d="M0 0 L10 10" stroke="#000"/></g>`);
    expect(paths).toHaveLength(2);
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
