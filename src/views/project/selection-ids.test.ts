import { describe, it, expect } from "vitest";
import { idColor, decodeIdColor, applyIdColors, pickNearestId, MAX_PATH_IDS } from "./webgl-renderer";

describe("path ID colours", () => {
  it("round-trip every ID and reject blends of two", () => {
    for (const id of [1, 2, 63, 64, 1000, 65535, 200000, MAX_PATH_IDS]) {
      expect(decodeIdColor(...idColor(id))).toBe(id);
    }
    // An anti-aliased edge between two paths (or a path and the black background).
    let accepted = 0, tried = 0;
    for (let a = 1; a < 3000; a += 7) {
      for (const b of [0, a + 1, a + 500]) {
        const ca = idColor(a), cb = b ? idColor(b) : [0, 0, 0];
        const mix = ca.map((v, i) => Math.round((v + cb[i]) / 2)) as [number, number, number];
        const got = decodeIdColor(...mix);
        tried++;
        if (got !== null && got !== a && got !== b) accepted++;
      }
    }
    expect(accepted / tried).toBeLessThan(0.03);
  });
});

describe("applyIdColors", () => {
  const SVG = `<svg xmlns="http://www.w3.org/2000/svg"><g fill="none">
    <path data-element-id="p0_e0" data-style-group-id="a" stroke="#000" d="M0 0L10 10"/>
    <path data-element-id="p0_e1" data-style-group-id="a" stroke="#000" fill="#f00" d="M0 0L10 0L10 10Z"/>
    <text data-element-id="p0_e2" data-style-group-id="#b"><tspan fill="#333">Hi</tspan></text>
  </g><path d="M0 0L5 5"/></svg>`;

  it("gives each path its own colour, keeps unfilled paths unfilled, and maps styles to paths", () => {
    const svg = new DOMParser().parseFromString(SVG, "image/svg+xml").documentElement as unknown as SVGSVGElement;
    const maps = applyIdColors(svg, 3);
    expect(maps.elementIndex.get("p0_e0")).toBe(1);
    expect(maps.groupMembers.get("a")).toEqual([1, 2]);
    expect(maps.groupMembers.get("b")).toEqual([3]);
    const [p0, p1] = Array.from(svg.querySelectorAll("path[data-element-id]"));
    const [r, g, b] = idColor(1);
    expect(p0.getAttribute("style")).toContain(`stroke:rgb(${r},${g},${b})!important;fill:none!important`);
    expect(p1.getAttribute("style")).toMatch(/fill:rgb\(/);
    expect(svg.querySelector("tspan")!.getAttribute("style")).toContain(`fill:rgb(${idColor(3).join(",")})`);
    expect(svg.querySelector("style")!.textContent).toContain("stroke-width: 3px");
  });
});

describe("pickNearestId", () => {
  const block = (w: number, h: number, put: [number, number, number][]) => {
    const buf = new Uint8Array(w * h * 4);
    for (const [x, y, id] of put) buf.set([...idColor(id), 255], (y * w + x) * 4);
    return buf;
  };
  const filled = new Uint8Array(10);
  filled[5] = 1;

  it("prefers the nearest line within reach over a fill under the point", () => {
    const buf = block(9, 9, [[4, 4, 5], [7, 4, 2], [8, 4, 3]]);
    expect(pickNearestId(buf, 9, 9, 4, 4, 4, filled)).toBe(2);
  });

  it("falls back to a fill right under the point, and nothing farther", () => {
    expect(pickNearestId(block(9, 9, [[4, 4, 5]]), 9, 9, 4, 4, 4, filled)).toBe(5);
    expect(pickNearestId(block(9, 9, [[8, 8, 5]]), 9, 9, 4, 4, 4, filled)).toBeNull();
  });
});

describe("applyIdColors and masks", () => {
  it("leaves shapes inside a mask alone so the mask still works", () => {
    const svg = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg"><defs><mask id="m"><rect data-element-id="p0_e0" data-style-group-id="f" fill="#fff" width="10" height="10"/></mask></defs><path data-element-id="p0_e1" data-style-group-id="s" stroke="#000" mask="url(#m)" d="M0 0L5 5"/></svg>`, "image/svg+xml").documentElement as unknown as SVGSVGElement;
    const maps = applyIdColors(svg, 2);
    expect(maps.elementIndex.has("p0_e0")).toBe(false);
    expect(maps.elementIndex.get("p0_e1")).toBe(1);
    expect(svg.querySelector("rect")!.getAttribute("style")).toBeNull();
  });
});
