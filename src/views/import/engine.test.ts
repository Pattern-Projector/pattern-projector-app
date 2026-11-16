import { describe, it, expect, beforeEach } from "vitest";
import { state } from "@/state";
import * as Engine from "./engine";

const prepData = (fileName: string) => ({
  fileName, pdfBuffer: null, layers: null, pageCount: 0, lineStyles: null, dimensions: null, svgs: null, viewTransform: null,
});

describe("Import settings", () => {
  beforeEach(() => {
    Engine.resetSession("");
  });

  it("are there the next time the same PDF is imported, though it isn't in the library", async () => {
    state.currentFileName = "stitch-me.pdf";
    Engine.setCachedPrepData(prepData("stitch-me.pdf"));
    Engine.settings.currentLineCount = 3;
    Engine.settings.currentOverlap = 12;
    Engine.settings.currentPageRange = "2-7";
    await Engine.persistState();

    // Another file, then this one again.
    Engine.resetSession("other.pdf");
    expect(Engine.settings.currentLineCount).toBe(1);
    Engine.setCachedPrepData(prepData("stitch-me.pdf"));
    await Engine.restoreImportSettings("stitch-me.pdf");

    expect(Engine.settings.currentLineCount).toBe(3);
    expect(Engine.settings.currentOverlap).toBe(12);
    expect(Engine.settings.currentPageRange).toBe("2-7");
  });

  it("are left as they are for a file imported for the first time", async () => {
    Engine.setCachedPrepData(prepData("new.pdf"));
    await Engine.restoreImportSettings("new.pdf");
    expect(Engine.settings.currentLineCount).toBe(1);
  });
});

describe("Auto stitch", () => {
  beforeEach(() => {
    Engine.resetSession("");
  });

  it("sets the stitch settings from a guess and clears line nudges", () => {
    Engine.settings.lineOffsets = { 1: 20 };
    Engine.applyStitchGuess({
      pageRange: "2,13,15-21", lineCount: 5, lineDirection: "column", verticalAlignment: "top",
      horizontalMargin: 54, verticalMargin: 123, confidence: 0.8,
    });
    expect(Engine.settings).toMatchObject({
      currentPageRange: "2,13,15-21", currentLineCount: 5, currentLineDirection: "column", currentVerticalAlignment: "top",
      currentHorizontalMargin: 54, currentVerticalMargin: 123, currentOverlap: 54, lineOffsets: {},
      // Horizontal and Vertical differ, so they're shown.
      showAdvancedStitch: true,
    });
  });

  it("keeps the advanced options closed for a plain layout", () => {
    Engine.applyStitchGuess({
      pageRange: "1-12", lineCount: 4, lineDirection: "column", verticalAlignment: "top",
      horizontalMargin: 0, verticalMargin: 0, confidence: 1,
    });
    expect(Engine.settings.showAdvancedStitch).toBe(false);
  });

  it("has no guess without a file", async () => {
    expect(await Engine.detectStitch("application/pdf")).toBeNull();
  });
});
