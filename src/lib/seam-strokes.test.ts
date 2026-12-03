import { describe, expect, it } from "vitest";
import { setSeamBaseWidths } from "./seam-strokes";

describe("setSeamBaseWidths", () => {
  it("copies each seam stroke's width to --base-stroke-width", () => {
    const div = document.createElement("div");
    div.innerHTML = `<svg><path data-seam-role="outer" stroke-width="84.9"/><path data-seam-role="mask" stroke-width="83.8"/><path stroke-width="2"/></svg>`;
    setSeamBaseWidths(div);
    const [outer, mask, plain] = Array.from(div.querySelectorAll<SVGElement>("path"));
    expect(outer.style.getPropertyValue("--base-stroke-width")).toBe("84.9px");
    expect(mask.style.getPropertyValue("--base-stroke-width")).toBe("83.8px");
    expect(plain.style.getPropertyValue("--base-stroke-width")).toBe("");
  });
});
