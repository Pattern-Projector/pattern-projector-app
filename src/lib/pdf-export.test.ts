import { describe, it, expect } from "vitest";
import { convertSvgsToPdf } from "@/lib/pdf-export";

describe("pdf-export", () => {
  const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 800" width="750pt" height="600pt">
    <rect x="50" y="50" width="900" height="700" fill="none" stroke="black" stroke-width="2"/>
    <circle cx="500" cy="400" r="100" fill="none" stroke="red" stroke-width="2"/>
  </svg>`;

  it("exports continuous untiled PDF when pageSize is all", async () => {
    const pdfBytes = await convertSvgsToPdf(sampleSvg, 750, 600, "test-pattern", {
      pageSize: "all"
    });
    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect(pdfBytes.length).toBeGreaterThan(100);
    const header = String.fromCharCode(...pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
  });

  it("exports tiled A4 PDF in trimless style", async () => {
    const pdfBytes = await convertSvgsToPdf(sampleSvg, 750, 600, "test-pattern-a4-trimless", {
      pageSize: "a4",
      tilingStyle: "trimless",
      orientation: "portrait"
    });
    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect(pdfBytes.length).toBeGreaterThan(100);
    const header = String.fromCharCode(...pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
  });

  it("exports tiled A4 PDF in trim style with cut marks", async () => {
    const pdfBytes = await convertSvgsToPdf(sampleSvg, 750, 600, "test-pattern-a4-trim", {
      pageSize: "a4",
      tilingStyle: "trim",
      orientation: "portrait"
    });
    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect(pdfBytes.length).toBeGreaterThan(100);
    const header = String.fromCharCode(...pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
  });

  it("exports A0 PDF", async () => {
    const pdfBytes = await convertSvgsToPdf(sampleSvg, 750, 600, "test-pattern-a0", {
      pageSize: "a0",
      orientation: "landscape"
    });
    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect(pdfBytes.length).toBeGreaterThan(100);
    const header = String.fromCharCode(...pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
  });

  it("exports US Letter PDF in landscape", async () => {
    const pdfBytes = await convertSvgsToPdf(sampleSvg, 750, 600, "test-pattern-letter", {
      pageSize: "letter",
      tilingStyle: "trimless",
      orientation: "landscape"
    });
    expect(pdfBytes).toBeInstanceOf(Uint8Array);
    expect(pdfBytes.length).toBeGreaterThan(100);
    const header = String.fromCharCode(...pdfBytes.slice(0, 5));
    expect(header).toBe("%PDF-");
  });
});
