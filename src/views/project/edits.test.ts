import { describe, it, expect, beforeEach } from "vitest";
import * as PrepEngine from "@/views/import/engine";
import { tagSvgForEditing, loadStylesFromSvg, applyStyleEdits, embedImportEdits } from "./edits";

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
    // The hidden path stays hidden when the edits are written again.
    const layer = document.createElement("div");
    layer.innerHTML = exported;
    applyStyleEdits(layer, []);
    expect(layer.querySelector("style#pp-project-edits")!.textContent).toContain('[data-element-id="p0_e0"]');
    expect(embedImportEdits(tagged, restored.map((s) => ({ ...s, visible: true })), [])).toBe(tagged);
  });
});
