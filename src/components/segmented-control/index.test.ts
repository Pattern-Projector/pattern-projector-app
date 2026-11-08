import { describe, it, expect, vi, afterEach } from "vitest";
import { renderSegmentedControl } from "./index";

const opts = [
  { value: "a", label: "Alpha", icon: "add" },
  { value: "b", label: "Beta", icon: "remove" },
] as const;

describe("segmented control", () => {
  afterEach(() => delete document.documentElement.dataset.showLabels);

  it("marks the selected option, and calls onChange only for a different one", () => {
    const onChange = vi.fn();
    const onReselect = vi.fn();
    const c = renderSegmentedControl({ options: [...opts], value: "a", onChange, onReselect, ariaLabel: "Pick" });
    const [a, b] = Array.from(c.querySelectorAll<HTMLButtonElement>(".segmented-option"));
    expect(c.getAttribute("role")).toBe("group");
    expect(a.getAttribute("aria-pressed")).toBe("true");
    a.click();
    expect(onChange).not.toHaveBeenCalled();
    expect(onReselect).toHaveBeenCalledWith("a");
    b.click();
    expect(onChange).toHaveBeenCalledWith("b");
    expect(b.classList.contains("active")).toBe(true);
    expect(a.classList.contains("active")).toBe(false);
    c.setValue(null);
    expect(c.querySelector(".active")).toBeNull();
  });

  it("names icon options in the tooltip, with the text only when labels are on (unless always)", () => {
    const auto = renderSegmentedControl({ options: [...opts], value: "a", onChange: () => {}, ariaLabel: "Pick" });
    expect(auto.querySelector(".segmented-label")?.classList.contains("segmented-label-auto")).toBe(true);
    expect((auto.querySelector("button") as HTMLButtonElement).title).toBe("Alpha");
    const always = renderSegmentedControl({ options: [...opts], value: "a", onChange: () => {}, ariaLabel: "Pick", labels: "always" });
    expect(always.querySelector(".segmented-label-auto")).toBeNull();
    const text = renderSegmentedControl({ options: [{ value: "in", label: "Inches", text: "in" }], value: "in", onChange: () => {}, ariaLabel: "Unit" });
    expect(text.querySelector(".segmented-label")?.textContent).toBe("in");
    expect(text.querySelector(".segmented-label-auto")).toBeNull();
  });

  it("takes the size, direction and fill as classes", () => {
    const c = renderSegmentedControl({ options: [...opts], value: "a", onChange: () => {}, ariaLabel: "Pick", size: "sm", orientation: "vertical", fill: true, className: "x" });
    expect(c.className).toBe("segmented segmented-sm segmented-vertical segmented-fill x");
  });

  it("applies custom className on individual options", () => {
    const c = renderSegmentedControl({
      options: [
        { value: "a", label: "Alpha", className: "custom-opt-a" },
        { value: "b", label: "Beta", className: "custom-opt-b" },
      ],
      value: "a",
      onChange: () => {},
      ariaLabel: "Pick",
    });
    const [a, b] = Array.from(c.querySelectorAll<HTMLButtonElement>(".segmented-option"));
    expect(a.classList.contains("custom-opt-a")).toBe(true);
    expect(a.classList.contains("active")).toBe(true);
    expect(b.classList.contains("custom-opt-b")).toBe(true);
  });
});
