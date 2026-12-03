import { describe, it, expect } from "vitest";
import { createPageMatterLayer, findPageMatter } from "./page-matter";

const page = (n: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body.replace(/\{n\}/g, String(n))}</svg>`;

describe("page matter", () => {
  const frame = (n: number, dy = 0) => `<path data-element-id="p${n}_e1" d="M5 ${5 + dy}L95 ${5 + dy}L95 95L5 95Z" stroke="#000"/>`;
  const piece = (n: number) => `<path data-element-id="p${n}_e2" d="M${10 * n} 10L${10 * n + 20} 10L${10 * n} 40Z" stroke="#000"/>`;

  it("finds marks in the same spot on every page, and not the ones that differ", () => {
    const pages = [1, 2, 3].map((n) => page(n, frame(n) + piece(n)));
    expect(findPageMatter(pages).sort()).toEqual(["p1_e1", "p2_e1", "p3_e1"]);
  });

  it("allows a small shift, but not a big one", () => {
    expect(findPageMatter([page(1, frame(1)), page(2, frame(2, 1))])).toHaveLength(2);
    expect(findPageMatter([page(1, frame(1)), page(2, frame(2, 6))])).toHaveLength(0);
  });

  it("needs the same text on every page, and leaves pictures alone", () => {
    const text = (n: number, words: string) => `<text data-element-id="p${n}_e3" x="10" y="90">${words}</text>`;
    const image = (n: number) => `<image data-element-id="p${n}_e4" x="0" y="0" width="10" height="10"/>`;
    expect(findPageMatter([page(1, text(1, "Page 1") + image(1)), page(2, text(2, "Page 2") + image(2))])).toEqual([]);
    expect(findPageMatter([page(1, text(1, "Tee") + image(1)), page(2, text(2, "Tee") + image(2))])).toHaveLength(2);
  });

  it("finds nothing on a single page", () => {
    expect(findPageMatter([page(1, frame(1))])).toEqual([]);
  });

  it("is a layer that hides and shows its marks as hidden paths", () => {
    let hidden = ["p1_e9"];
    const layer = createPageMatterLayer(["p1_e1", "p2_e1"], () => hidden, (next) => (hidden = next));
    expect(layer.visible).toBe(true);
    layer.visible = false;
    expect(hidden.sort()).toEqual(["p1_e1", "p1_e9", "p2_e1"]);
    expect(layer.visible).toBe(false);
    layer.visible = true;
    expect(hidden).toEqual(["p1_e9"]);
  });
});
