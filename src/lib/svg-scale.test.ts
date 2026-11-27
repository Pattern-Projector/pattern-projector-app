import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { guessSvgPerInch, readSvgRoot, setSvgPerInch, svgSizeInInches, svgSizeIsUncertain } from "@/lib/svg-scale";

// Like Affinity's export: no real size, units at 72 to the inch, its own namespace.
const AFFINITY = `<?xml version="1.0"?>
<svg width="100%" height="100%" viewBox="0 0 1152 1296" xmlns="http://www.w3.org/2000/svg" xmlns:affinity="https://www.affinity.studio/">
  <g transform="matrix(0.75,0,0,0.75,0,0)">
    <path d="M96,96L432,96" style="stroke-width:2px;"/>
    <rect x="1056" y="96" width="384" height="96"/>
  </g>
</svg>`;

describe("svg-scale", () => {
  it("is sure of sizes given in real units", () => {
    expect(svgSizeIsUncertain('<svg width="28in" height="30in" viewBox="0 0 2016 2160"></svg>')).toBe(false);
    expect(svgSizeIsUncertain('<svg width="2079.598pt" height="2986.686pt" viewBox="0 0 10 10"></svg>')).toBe(false);
    expect(svgSizeIsUncertain('<svg width="210mm" height="297mm"></svg>')).toBe(false);
  });

  it("isn't sure of percentages, px or plain numbers", () => {
    expect(svgSizeIsUncertain(AFFINITY)).toBe(true);
    expect(svgSizeIsUncertain('<svg width="800px" height="600px"></svg>')).toBe(true);
    expect(svgSizeIsUncertain('<svg viewBox="0 0 800 600"></svg>')).toBe(true);
  });

  it("has nothing to ask when there's no size at all", () => {
    expect(svgSizeIsUncertain('<svg width="100%" height="100%"></svg>')).toBe(false);
  });

  it("reads only the outer tag, not a stroke-width inside", () => {
    const root = readSvgRoot('<svg viewBox="0 0 10 20"><path stroke-width="3"/></svg>');
    expect(root?.width).toBeNull();
    expect(root?.viewBox).toEqual([0, 0, 10, 20]);
  });

  it("finds the scale from a test square", () => {
    expect(guessSvgPerInch(AFFINITY)).toEqual({ perInch: 72, reason: "testSquare" });
    const at96 = '<svg viewBox="0 0 1000 1000"><rect width="96" height="96"/></svg>';
    expect(guessSvgPerInch(at96)).toEqual({ perInch: 96, reason: "testSquare" });
  });

  it("skips boxes that measure whole at both scales", () => {
    // 288 is 4 in at 72 and 3 in at 96, so it says nothing.
    const svg = '<svg viewBox="0 0 1000 1000"><rect width="288" height="288"/></svg>';
    expect(guessSvgPerInch(svg)).toEqual({ perInch: 96, reason: "standard" });
  });

  it("falls back on the app that made the file", () => {
    const affinity = '<svg xmlns:serif="http://www.serif.com/" viewBox="0 0 100 100"></svg>';
    expect(guessSvgPerInch(affinity)).toEqual({ perInch: 72, reason: "affinity" });
    const illustrator = '<!-- Generator: Adobe Illustrator 28.0 --><svg viewBox="0 0 100 100"></svg>';
    expect(guessSvgPerInch(illustrator)).toEqual({ perInch: 72, reason: "illustrator" });
  });

  it("writes the picked size in inches, keeping the viewBox", () => {
    const out = setSvgPerInch(AFFINITY, 72);
    expect(out).toMatch(/<svg width="16in" height="18in" viewBox="0 0 1152 1296"/);
    expect(svgSizeIsUncertain(out)).toBe(false);
    expect(out).toContain("stroke-width:2px");
  });

  it("adds a viewBox when there's only a plain width and height", () => {
    const out = setSvgPerInch('<svg width="720" height="360"><g/></svg>', 72);
    expect(out).toContain('width="10in"');
    expect(out).toContain('height="5in"');
    expect(out).toContain('viewBox="0 0 720 360"');
  });

  it("gives the size at each scale", () => {
    expect(svgSizeInInches(AFFINITY, 96)).toEqual({ w: 12, h: 13.5 });
  });

  const corpusFile = "corpus/affinity-roundtrip-test-output.svg";
  it.runIf(fs.existsSync(corpusFile))("gets the Affinity file in the corpus right", () => {
    const svg = fs.readFileSync(corpusFile, "utf8");
    expect(svgSizeIsUncertain(svg)).toBe(true);
    expect(guessSvgPerInch(svg).perInch).toBe(72);
  });

  it.runIf(fs.existsSync("corpus"))("doesn't ask about any other file in the corpus", () => {
    const others = fs.readdirSync("corpus").filter((f) => f.endsWith(".svg") && !/affinity/i.test(f));
    for (const f of others) expect(svgSizeIsUncertain(fs.readFileSync(`corpus/${f}`, "utf8")), f).toBe(false);
  });
});
