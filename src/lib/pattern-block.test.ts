import { describe, it, expect } from "vitest";
import { readPatternBlock, writePatternBlock, PATTERN_BLOCK_VERSION } from "./pattern-block";

describe("pattern-block", () => {
  it("returns null for a plain SVG with no block", () => {
    expect(readPatternBlock('<svg width="100" height="100"><rect/></svg>')).toBeNull();
  });

  it("writes and reads back pattern settings", () => {
    const svg = '<svg width="100" height="100"><path d="M0 0 L10 10"/></svg>';
    const withBlock = writePatternBlock(svg, {
      id: "uuid-123",
      revision: 4,
      layers: [{ name: "Size 8", visible: true } as any],
      edit: {
        hiddenPieceNames: ["Pocket"],
        seamAllowanceDistance: "0.5",
        seamAllowanceUnit: "in",
      },
      project: {
        lines: [{ x1: 0, y1: 0, x2: 10, y2: 10 }],
        lineWeight: 2,
      },
    });

    const parsed = readPatternBlock(withBlock);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(PATTERN_BLOCK_VERSION);
    expect(parsed?.id).toBe("uuid-123");
    expect(parsed?.revision).toBe(4);
    expect(parsed?.layers).toEqual([{ name: "Size 8", visible: true }]);
    expect(parsed?.edit?.hiddenPieceNames).toEqual(["Pocket"]);
    expect(parsed?.project?.lineWeight).toBe(2);
  });

  it("keeps the size picked for each measurement, which older files don't have", () => {
    const svg = "<svg xmlns='http://www.w3.org/2000/svg'></svg>";
    const picked = { bust: "layer-1", hip: "layer-3" };
    expect(readPatternBlock(writePatternBlock(svg, { measurementSizes: picked }))?.measurementSizes).toEqual(picked);
    expect(readPatternBlock(writePatternBlock(svg, { id: "old" }))?.measurementSizes).toBeUndefined();
  });

  it("keeps unknown fields and higher version numbers when updating", () => {
    const newerSvg = writePatternBlock('<svg width="10" height="10"></svg>', () => ({
      version: 99,
      id: "future-id",
      futureFeature: { enabled: true, items: [1, 2, 3] },
      edit: { hiddenPieceNames: ["Sleeve"] },
    }));

    const updated = writePatternBlock(newerSvg, {
      project: { lineWeight: 3 },
    });

    const parsed = readPatternBlock(updated);
    expect(parsed?.version).toBe(99);
    expect(parsed?.futureFeature).toEqual({ enabled: true, items: [1, 2, 3] });
    expect(parsed?.edit?.hiddenPieceNames).toEqual(["Sleeve"]);
    expect(parsed?.project?.lineWeight).toBe(3);
  });

  it("reads legacy pattern-projector-layout metadata and replaces it on write", () => {
    const legacy = '<svg width="10" height="10"><metadata id="pattern-projector-layout">{"fabric":{"width":60,"length":72,"unit":"in"}}</metadata></svg>';
    const parsed = readPatternBlock(legacy);
    expect(parsed?.edit?.fabricDimensions).toEqual({ width: 60, length: 72, unit: "in" });

    const upgraded = writePatternBlock(legacy, { id: "new-id" });
    expect(upgraded).not.toContain("pattern-projector-layout");
    expect(readPatternBlock(upgraded)?.edit?.fabricDimensions).toEqual({ width: 60, length: 72, unit: "in" });
    expect(readPatternBlock(upgraded)?.id).toBe("new-id");
  });
});
