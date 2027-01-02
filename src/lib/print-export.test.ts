// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { jsPDF } from "jspdf";
import { svg2pdf } from "svg2pdf.js";
import { handlePdfMessage } from "@/worker/pdf-actions";
import { removeHiddenSvgElements } from "@/lib/pdf-export";

async function exportMessage(eventData: any): Promise<any> {
  const msgs: any[] = [];
  await handlePdfMessage({ postMessage: (m: any) => msgs.push(m) } as any, "pdf", eventData);
  return msgs[0];
}

const count = (svg: string, selector: string) =>
  new DOMParser().parseFromString(svg, "image/svg+xml").querySelectorAll(selector).length;

async function pdfPathCount(svg: string) {
  const el = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  document.body.appendChild(el);
  const doc = new jsPDF({ unit: "pt", format: [200, 200], compress: false });
  await svg2pdf(el as any, doc, { x: 0, y: 0, width: 200, height: 200 });
  el.remove();
  return (doc.output().match(/ m\n/g) || []).length;
}

describe("Print", () => {
  it("svg2pdf ignores CSS-hidden elements, so hidden ones must be removed before converting", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">
      <style>[data-style-group-id="gone"], [data-element-id="p0_e9"] { display: none !important; }</style>
      <path data-style-group-id="keep" d="M10 10 L190 10" stroke="black"/>
      <path data-style-group-id="gone" d="M10 100 L190 100" stroke="black"/>
      <path data-style-group-id="keep" data-element-id="p0_e9" d="M10 150 L190 150" stroke="black"/></svg>`;
    expect(await pdfPathCount(svg)).toBe(3); // the CSS isn't applied
    expect(await pdfPathCount(removeHiddenSvgElements(svg, ["#gone:::solid"], ["p0_e9"]))).toBe(1);
  });

  it("removes the styles and paths hidden in the import view from a real pattern's print pages", async () => {
    const pdfBuffer = new Uint8Array(fs.readFileSync("tests/fixtures/multipage-grid-pattern.pdf"));
    const base = {
      type: "EXPORT", pdfBuffer, cols: 1, marginPtX: 0, marginPtY: 0, pageRange: "1",
      lineDirection: "column", verticalAlignment: "top", enabledLayers: null, pageRotation: 0, stitch: false,
    };

    // The IDs the import view shows for this page.
    const saved = await exportMessage({ ...base, format: "svg", fileName: "x", disabledStyleIds: [], deletedElementIds: [] });
    const svg = new TextDecoder().decode(saved.data);
    const groups = Array.from(new Set(Array.from(svg.matchAll(/data-style-group-id="#?([^"]+)"/g)).map((m) => m[1])));
    const paths = Array.from(svg.matchAll(/<path[^>]*data-element-id="([^"]+)"/g)).map((m) => m[1]);
    expect(groups.length).toBeGreaterThan(1);
    const hiddenGroup = groups[0];
    const hiddenPath = paths[paths.length - 1];

    const print = await exportMessage({
      ...base, format: "pdf", fileName: "x-print",
      disabledStyleIds: [`#${hiddenGroup}:::variant`], deletedElementIds: [hiddenPath],
    });
    expect(print.isSvgIntermediate).toBe(true);
    const page = (print.svgs || [print.svg])[0];
    const groupSel = `[data-style-group-id="${hiddenGroup}"], [data-style-group-id="#${hiddenGroup}"]`;
    const pathSel = `[data-element-id="${hiddenPath}"]`;
    expect(count(page, groupSel)).toBeGreaterThan(0); // only CSS-hidden by the worker

    const printed = removeHiddenSvgElements(page, [`#${hiddenGroup}:::variant`], [hiddenPath]);
    expect(count(printed, groupSel)).toBe(0);
    expect(count(printed, pathSel)).toBe(0);
    expect(count(printed, "[data-style-group-id]")).toBeGreaterThan(0); // everything else stays
  });

  it("skips blank spacer pages when printing page by page", async () => {
    const pdfBuffer = new Uint8Array(fs.readFileSync("tests/fixtures/multipage-grid-pattern.pdf"));
    const print = await exportMessage({
      type: "EXPORT", pdfBuffer, cols: 2, marginPtX: 0, marginPtY: 0, pageRange: "1,0,2",
      lineDirection: "column", verticalAlignment: "top", enabledLayers: null, pageRotation: 0, stitch: false,
      format: "pdf", fileName: "x-print", disabledStyleIds: ["#anything"], deletedElementIds: [],
    });
    expect(print.svgs).toHaveLength(2);
  });

  it("exports a row with the overlap it has of its own", async () => {
    const pdfBuffer = new Uint8Array(fs.readFileSync("tests/fixtures/multipage-grid-pattern.pdf"));
    const stitched = (lineOverlaps: Record<number, number>) => exportMessage({
      type: "EXPORT", pdfBuffer: pdfBuffer.slice(), cols: 1, marginPtX: 0, marginPtY: 20, pageRange: "1,2", lineOverlaps,
      lineDirection: "column", verticalAlignment: "top", enabledLayers: null, pageRotation: 0, stitch: true,
      format: "pdf", fileName: "x-print", disabledStyleIds: [], deletedElementIds: [],
    });
    const usual = await stitched({}), own = await stitched({ 1: 92 });
    // 72 points further up is 96 pixels shorter.
    expect(usual.dimensions.height - own.dimensions.height).toBeCloseTo(96);
    const top = (svg: string) => Number([...svg.matchAll(/data-y="([^"]+)"/g)][1][1]);
    expect(top(usual.svg) - top(own.svg)).toBeCloseTo(72);
  });
});
