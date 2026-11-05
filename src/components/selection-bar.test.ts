import { describe, it, expect, vi } from "vitest";
import { renderSelectionBar, describeSelection, planKeep, selectionHint } from "./selection-bar";
import { renderAppearanceTabs, resolveAppearanceTab, setLastAppearanceTab } from "./appearance-tabs";

const makeBar = (styleCount: number, pathCount: number, hiddenCount = 0) => {
  const callbacks = {
    getStyleCount: () => styleCount,
    getPathCount: () => pathCount,
    getHiddenCount: () => hiddenCount,
    onHide: vi.fn(),
    onKeep: vi.fn(),
    onClear: vi.fn(),
    onShowAll: vi.fn(),
  };
  const root = document.createElement("div");
  root.append(...renderSelectionBar(callbacks));
  return { root, callbacks };
};

describe("selection bar", () => {
  it("describes the shared Styles + Paths selection", () => {
    expect(describeSelection(0, 0)).toBe("");
    expect(describeSelection(1, 0)).toBe("1 style");
    expect(describeSelection(2, 4)).toBe("2 styles, 4 paths");
    expect(describeSelection(0, 1)).toBe("1 path");
  });

  it("hides, keeps and clears the whole selection from either tab", () => {
    const { root, callbacks } = makeBar(2, 3);
    expect(root.querySelector("label")?.textContent).toBe("Selected (2 styles, 3 paths)");
    const hide = root.querySelector(".btn-hide-selection") as HTMLButtonElement;
    expect(hide.disabled).toBe(false);
    hide.click();
    expect(callbacks.onHide).toHaveBeenCalledTimes(1);
    (root.querySelector(".btn-keep-selection") as HTMLButtonElement).click();
    expect(callbacks.onKeep).toHaveBeenCalledTimes(1);
    (root.querySelector(".btn-clear-selection") as HTMLButtonElement).click();
    expect(callbacks.onClear).toHaveBeenCalledTimes(1);
  });

  it("keeps the same buttons in place, disabled, when nothing is selected or hidden", () => {
    const { root } = makeBar(0, 0, 0);
    for (const cls of [".btn-hide-selection", ".btn-keep-selection", ".btn-clear-selection"]) {
      expect((root.querySelector(cls) as HTMLButtonElement).disabled).toBe(true);
    }
    expect((root.querySelector(".show-all-btn") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("appearance tabs", () => {
  it("omits the Layers segment when the file has no layers", () => {
    const withLayers = renderAppearanceTabs("styles", () => {});
    expect(Array.from(withLayers.querySelectorAll("button")).map((b) => b.getAttribute("aria-label"))).toEqual(["Layers", "Styles", "Paths"]);
    const without = renderAppearanceTabs("styles", () => {}, { hasLayers: false });
    expect(Array.from(without.querySelectorAll("button")).map((b) => b.getAttribute("aria-label"))).toEqual(["Styles", "Paths"]);
  });

  it("keeps a label for small screens to hide, and the name and shortcut in the tooltip", () => {
    const tabs = renderAppearanceTabs("paths", () => {});
    const paths = tabs.querySelector('button[aria-label="Paths"]') as HTMLButtonElement;
    expect(paths.title).toMatch(/^Paths \((⌘⇧P|Ctrl\+Shift\+P)\)$/);
    expect(paths.classList.contains("active")).toBe(true);
    expect(paths.querySelector(".appearance-tab-label")?.textContent).toBe("Paths");
  });

  it("falls back to Styles when the last tab was Layers and there are none", () => {
    setLastAppearanceTab("layers");
    expect(resolveAppearanceTab(true)).toBe("layers");
    expect(resolveAppearanceTab(false)).toBe("styles");
  });
});

describe("planKeep", () => {
  const svg = (markup: string) => {
    const host = document.createElement("div");
    host.innerHTML = `<svg>${markup}</svg>`;
    return host.querySelectorAll("[data-element-id]");
  };
  const pattern = () =>
    svg(`
      <path data-element-id="a1" data-style-group-id="#A"/>
      <path data-element-id="a2" data-style-group-id="A"/>
      <path data-element-id="b1" data-style-group-id="B"/>
      <path data-element-id="b2" data-style-group-id="B"/>
      <path data-element-id="c1" data-style-group-id="C"/>
      <g class="hit-targets-group"><path data-element-id="c1" data-style-group-id="C"/></g>
    `);

  it("keeps selected styles and hides the other style groups", () => {
    const plan = planKeep(pattern(), new Set(["A"]), new Set());
    expect(Array.from(plan.visibleStyleIds)).toEqual(["A"]);
    expect(plan.hidePathIds).toEqual([]);
  });

  it("keeps a selected path and hides its siblings individually", () => {
    const plan = planKeep(pattern(), new Set(), new Set(["b1"]));
    expect(Array.from(plan.visibleStyleIds)).toEqual(["B"]);
    expect(plan.hidePathIds).toEqual(["b2"]);
  });

  it("combines styles and paths", () => {
    const plan = planKeep(pattern(), new Set(["A"]), new Set(["c1"]));
    expect(Array.from(plan.visibleStyleIds).sort()).toEqual(["A", "C"]);
    expect(plan.hidePathIds).toEqual([]);
  });
});

describe("selection hints", () => {
  it("uses the same wording for both modes", () => {
    expect(selectionHint("styles")).toBe("Click or tap lines or text on the pattern to select their styles");
    expect(selectionHint("paths")).toBe("Click or tap lines or text on the pattern to select paths");
  });
});
