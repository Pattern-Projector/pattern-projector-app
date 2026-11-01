import { describe, it, expect, beforeEach } from "vitest";
import * as PrepEngine from "@/views/import/engine";
import {
  tagSvgForEditing, loadStylesFromSvg, applyStyleEdits, embedImportEdits,
  hideElements, undoHide, showAllElements, getHiddenElementCount, canUndoHide, SELECTION_MARKER_HEX,
  applyStyleHighlight, stripTransientMarkup, toggleStyleSelection, getSelectedStyleGroupIds,
} from "./edits";
import { hideLayerGroups } from "@/worker/svg-processor";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0L10 10" stroke="#000000" stroke-width="1"/><path d="M0 0L20 20" stroke="#ff0000" stroke-width="2"/></svg>`;

describe("project style edits", () => {
  beforeEach(() => {
    PrepEngine.setCachedPrepData({
      fileName: "a.svg", pdfBuffer: null, layers: null, pageCount: 1,
      lineStyles: null, dimensions: { width: 100, height: 100 }, svgs: [SVG], viewTransform: null,
    });
  });

  it("tags elements, hides a style, and restores it from the saved svg", () => {
    const tagged = tagSvgForEditing(SVG);
    expect(tagged).toContain("data-style-group-id=");
    expect(tagSvgForEditing(tagged)).toBe(tagged);

    const layer = document.createElement("div");
    layer.innerHTML = tagged;
    loadStylesFromSvg(tagged);
    const styles = PrepEngine.cachedPrepData!.lineStyles as any[];
    expect(styles.length).toBe(2);

    styles[0].visible = false;
    styles[1].strokeWidthOverride = 5; // per-style widths are not supported; must be ignored
    applyStyleEdits(layer, []);
    const css = layer.querySelector("style#pp-project-edits")!.textContent!;
    expect(css).toContain("display: none");
    expect(css).not.toContain("stroke-width");

    // Round-trip through the serialized markup.
    const saved = layer.innerHTML;
    loadStylesFromSvg(saved);
    const restored = PrepEngine.cachedPrepData!.lineStyles as any[];
    expect(restored.filter((s) => s.visible === false).length).toBe(1);
    expect(restored.find((s) => s.strokeWidthOverride !== undefined)).toBeFalsy();
  });

  it("carries styles hidden during import into the project as toggleable edits", () => {
    const tagged = tagSvgForEditing(SVG);
    loadStylesFromSvg(tagged);
    const styles = PrepEngine.cachedPrepData!.lineStyles as any[];
    styles[1].visible = false;
    const exported = embedImportEdits(tagged, styles, ["p0_e0"]);
    expect(exported).toContain('id="pp-project-edits"');
    // Elements are still in the file, just hidden.
    expect((exported.match(/<path/g) || []).length).toBe(2);

    loadStylesFromSvg(exported);
    const restored = PrepEngine.cachedPrepData!.lineStyles as any[];
    expect(restored.filter((s) => s.visible === false).length).toBe(1);
    expect(getHiddenElementCount()).toBe(1);
    expect(embedImportEdits(tagged, restored.map((s) => ({ ...s, visible: true })), [])).toBe(tagged);
  });

  it("toggles selection like the import view and highlights without saving the highlight", () => {
    const tagged = tagSvgForEditing(SVG);
    loadStylesFromSvg(tagged);
    const styles = PrepEngine.cachedPrepData!.lineStyles as any[];
    const gid = styles[0].id.split(":::")[0];

    let selected = toggleStyleSelection(gid, null);
    expect(selected).toBe(gid);
    expect(styles[0].bookmarked).toBe(true);

    const layer = document.createElement("div");
    layer.innerHTML = tagged;
    expect(applyStyleHighlight(layer, getSelectedStyleGroupIds(selected))).toBe(true);
    expect(applyStyleHighlight(layer, getSelectedStyleGroupIds(selected))).toBe(false);
    const svg = layer.querySelector("svg")!.cloneNode(true) as Element;
    stripTransientMarkup(svg);
    expect(svg.querySelector("style#pp-project-highlight")).toBeNull();

    selected = toggleStyleSelection(gid, selected);
    expect(selected).toBeNull();
    expect(applyStyleHighlight(layer, getSelectedStyleGroupIds(selected))).toBe(true);
    expect(layer.querySelector("style#pp-project-highlight")).toBeNull();
  });
});

describe("project path hiding", () => {
  beforeEach(() => {
    PrepEngine.setCachedPrepData({
      fileName: "a.svg", pdfBuffer: null, layers: null, pageCount: 1,
      lineStyles: null, dimensions: { width: 100, height: 100 }, svgs: [SVG], viewTransform: null,
    });
  });

  it("hides paths, undoes, shows all, and saves hidden paths with the svg", () => {
    const tagged = tagSvgForEditing(SVG);
    loadStylesFromSvg(tagged);
    const layer = document.createElement("div");
    layer.innerHTML = tagged;
    expect(canUndoHide()).toBe(false);

    hideElements(["p0_e0"]);
    hideElements(["p0_e1"]);
    applyStyleEdits(layer, []);
    expect(layer.querySelector("style#pp-project-edits")!.textContent).toContain('[data-element-id="p0_e1"]');

    loadStylesFromSvg(layer.innerHTML);
    expect(getHiddenElementCount()).toBe(2);

    hideElements(["p0_e0"]); // already hidden: no new undo step
    expect(canUndoHide()).toBe(false);
    showAllElements();
    expect(getHiddenElementCount()).toBe(0);

    hideElements(["p0_e0", "p0_e1"]);
    undoHide();
    expect(getHiddenElementCount()).toBe(0);
  });

  it("uses the marker colour for selections in dark themes", () => {
    const layer = document.createElement("div");
    layer.innerHTML = tagSvgForEditing(SVG);
    document.documentElement.dataset.theme = "dark";
    applyStyleHighlight(layer, [], ["p0_e0"]);
    expect(layer.querySelector("style#pp-project-highlight")!.textContent).toContain(SELECTION_MARKER_HEX);
    document.documentElement.dataset.theme = "light";
    applyStyleHighlight(layer, [], ["p0_e0"]);
    expect(layer.querySelector("style#pp-project-highlight")!.textContent).not.toContain(SELECTION_MARKER_HEX);
    delete document.documentElement.dataset.theme;
  });
});

describe("hideLayerGroups", () => {
  const LAYERED = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape">
<g inkscape:groupmode="layer" inkscape:label="Size S"><path d="M0 0L1 1"/></g>
<g inkscape:groupmode="layer" inkscape:label="Size M &amp; L"><path d="M0 0L2 2"/></g>
</svg>`;

  it("hides named layers without removing their content", () => {
    const out = hideLayerGroups(LAYERED, ["Size M & L"]);
    expect(out).toContain('inkscape:label="Size M &amp; L" style="display:none"');
    expect(out).not.toContain('inkscape:label="Size S" style');
    expect((out.match(/<path/g) || []).length).toBe(2);
    expect(hideLayerGroups(out, ["Size M & L"])).toBe(out);
    expect(hideLayerGroups(LAYERED, [])).toBe(LAYERED);
  });
});
