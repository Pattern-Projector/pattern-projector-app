import { describe, it, expect } from "vitest";
import { safeDrawing } from "./svg-safe";

const cleaned = (html: string) => {
  const div = document.createElement("div");
  div.replaceChildren(...safeDrawing(html));
  return div;
};

describe("a drawing from another device", () => {
  it("keeps the drawing, its layers and its styles", () => {
    const div = cleaned('<svg viewBox="0 0 9 9"><style>.a{stroke:red}</style><g data-layer="10" style="display: none"><path class="a" d="M0 0H9"/></g></svg>');
    expect(div.querySelector("svg")?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(div.querySelector<SVGElement>('[data-layer="10"]')?.getAttribute("style")).toContain("none");
    expect(div.querySelector("style")?.textContent).toContain("stroke:red");
    expect(div.querySelector("path")?.getAttribute("d")).toBe("M0 0H9");
  });

  it("leaves out anything that runs or loads something", () => {
    const div = cleaned('<img src=x onerror="a()"><iframe src="//x"></iframe><svg onload="a()"><script>a()</script><foreignObject><img src=x onerror="a()"></foreignObject><a href="javascript:a()"><path onclick="a()" d="M0 0"/></a><use href="https://x/y.svg#z"/></svg>');
    expect(div.innerHTML).not.toMatch(/on\w+=|script|iframe|img|foreignObject|https:/i);
    expect(div.querySelector("path")).not.toBeNull();
  });
});
