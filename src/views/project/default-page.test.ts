import { describe, it, expect } from "vitest";
import { defaultPage, shownPage } from "./rendering";

/** A pattern with two fabrics beside it: Lining empty, Main with a piece laid out on it. */
const pattern = (mainHasPieces: boolean) => {
  const layer = document.createElement("div");
  layer.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <g id="p1"><path d="M0 0L10 10"/></g>
    <g data-fabric="lining"></g>
    <g data-fabric="main">${mainHasPieces ? '<use href="#p1"/>' : ""}</g>
    <view id="page-pattern" viewBox="0 0 100 100"><title>Pattern</title></view>
    <view id="page-lining" viewBox="200 0 100 100"><title>Lining</title></view>
    <view id="page-main" viewBox="400 0 100 100"><title>Main</title></view>
  </svg>`;
  return layer;
};

describe("the page Project shows", () => {
  it("is the first fabric with pieces laid out on it, when none is picked", () => {
    expect(defaultPage(pattern(true))?.id).toBe("main");
    expect(shownPage(pattern(true), undefined)?.id).toBe("main");
  });

  it("is the pattern's when no fabric has pieces on it", () => {
    expect(defaultPage(pattern(false))?.id).toBe("pattern");
  });

  it("is the one picked, even the pattern's, and the default when the one picked is gone", () => {
    expect(shownPage(pattern(true), "pattern")?.id).toBe("pattern");
    expect(shownPage(pattern(true), "lining")?.id).toBe("lining");
    expect(shownPage(pattern(true), "gone")?.id).toBe("main");
  });
});
