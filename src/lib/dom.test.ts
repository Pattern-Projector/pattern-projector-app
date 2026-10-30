import { describe, it, expect } from "vitest";
import { el } from "./dom";

describe("DOM Helper (el)", () => {
  it("should create a basic element with attributes", () => {
    const button = el("button", { id: "test-btn", class: "primary" }, [
      "Click Me",
    ]);
    expect(button.tagName).toBe("BUTTON");
    expect(button.id).toBe("test-btn");
    expect(button.className).toBe("primary");
    expect(button.textContent).toBe("Click Me");
  });

  it("should attach event listeners correctly", () => {
    let clicked = false;
    const button = el("button", { onclick: () => (clicked = true) });
    button.click();
    expect(clicked).toBe(true);
  });

  it("should handle SVG namespaces automatically", () => {
    const svg = el("svg", { width: "100" });
    const path = el("path", { d: "M0 0L10 10" });

    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(path.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });

  it("should handle nested children", () => {
    const list = el("ul", {}, [
      el("li", {}, ["Item 1"]),
      el("li", {}, ["Item 2"]),
    ]);
    expect(list.children.length).toBe(2);
    expect(list.children[0].textContent).toBe("Item 1");
  });

  it("should set arbitrary attributes", () => {
    const div = el("div", { "data-test": "value", role: "button" });
    expect(div.getAttribute("data-test")).toBe("value");
    expect(div.getAttribute("role")).toBe("button");
  });

  it("should mirror title to data-tooltip and detect icon-only buttons", () => {
    const iconBtn = el("button", { class: "btn-ghost", title: "Rotate 90 (R)" }, [
      el("span", { class: "material-symbols-rounded" }, ["rotate_right"])
    ]);
    expect(iconBtn.getAttribute("title")).toBe("Rotate 90 (R)");
    expect(iconBtn.getAttribute("data-tooltip")).toBe("Rotate 90 (R)");
    expect(iconBtn.getAttribute("data-icon-only")).toBe("true");

    const textBtn = el("button", { class: "btn-primary", title: "Confirm Action" }, [
      "Confirm Action"
    ]);
    expect(textBtn.getAttribute("data-tooltip")).toBe("Confirm Action");
    expect(textBtn.getAttribute("data-icon-only")).toBeNull();
  });
});
