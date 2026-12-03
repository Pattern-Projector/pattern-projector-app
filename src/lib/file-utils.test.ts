import { parseSvgLengthToPixels } from "@/lib/unit-utils";
import { describe, test, expect, it, vi } from "vitest";
import { sniffMimeType } from "./file-utils";

describe("sniffMimeType", () => {
  test("identifies PDF from magic bytes", () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
    expect(sniffMimeType(pdfBytes.buffer)).toBe("application/pdf");
  });

  test("identifies SVG from text content", () => {
    const encoder = new TextEncoder();
    const svgBytes = encoder.encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(sniffMimeType(svgBytes.buffer)).toBe("image/svg+xml");
  });

  test("returns null for unknown content", () => {
    const unknownBytes = new Uint8Array([0x00, 0x01, 0x02, 0x03]);
    expect(sniffMimeType(unknownBytes.buffer)).toBeNull();
  });

  test("identifies PDF when %PDF- appears in text but not at byte 0", () => {
    // Simulate a BOM or leading whitespace before %PDF-
    const encoder = new TextEncoder();
    const pdfWithBom = encoder.encode("\xEF\xBB\xBF%PDF-1.3\n");
    expect(sniffMimeType(pdfWithBom.buffer)).toBe("application/pdf");
  });

  test("does not misidentify PDF content as SVG", () => {
    const encoder = new TextEncoder();
    const pdfText = encoder.encode("%PDF-1.3\n%some binary data <svg fake>");
    expect(sniffMimeType(pdfText.buffer)).toBe("application/pdf");
  });
});

describe("parseSvgLengthToPixels", () => {
    it("should parse inches", () => {
        expect(parseSvgLengthToPixels("5in", 0)).toBe(480);
    });

    it("should parse centimeters", () => {
        expect(parseSvgLengthToPixels("2.54cm", 0)).toBeCloseTo(96);
    });

    it("should parse millimeters", () => {
        expect(parseSvgLengthToPixels("25.4mm", 0)).toBeCloseTo(96);
    });

    it("should parse points", () => {
        expect(parseSvgLengthToPixels("72pt", 0)).toBe(96);
    });

    it("should parse picas", () => {
        expect(parseSvgLengthToPixels("6pc", 0)).toBe(96);
    });

    it("should parse pixels (and unitless)", () => {
        expect(parseSvgLengthToPixels("100", 0)).toBe(100);
        expect(parseSvgLengthToPixels("100px", 0)).toBe(100);
    });

    it("should return fallback for missing values", () => {
        expect(parseSvgLengthToPixels(null, 42)).toBe(42);
        expect(parseSvgLengthToPixels(undefined, 42)).toBe(42);
        expect(parseSvgLengthToPixels("", 42)).toBe(42);
    });

    it("should return fallback for unparseable values", () => {
        expect(parseSvgLengthToPixels("abc", 42)).toBe(42);
    });
});

describe("handleFileSelection", () => {
  it("keeps state.view as 'load' and activates pattern when an SVG is loaded", async () => {
    const { handleFileSelection } = await import("./file-utils");
    const { state } = await import("@/state");
    state.view = "load";
    state.currentFileName = "";

    const svgContent = '<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="1in" viewBox="0 0 100 100"><circle r="50"/></svg>';
    const file = new File([svgContent], "my-pattern.svg", { type: "image/svg+xml" });

    let notified = false;
    await handleFileSelection(file, () => {
      notified = true;
    });

    // An SVG opens straight in a mode (Project by default), not on the library page.
    expect(state.view).toBe("project");
    expect(state.currentFileName).toBe("my-pattern.svg");
    expect(notified).toBe(true);
  });

  it("counts an SVG opened from a picked file as in that file, so closing it doesn't ask", async () => {
    const { handleFileSelection } = await import("./file-utils");
    const { state } = await import("@/state");
    const { getProject } = await import("./storage");
    const { isProjectInFile } = await import("./save-status");
    state.view = "load";

    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'], "sleeve.svg", { type: "image/svg+xml" });
    await handleFileSelection(file, () => {});

    expect(isProjectInFile(await getProject(state.currentProjectId!))).toBe(true);
  });

  it("asks how big an SVG is when the file doesn't say, and keeps the answer", async () => {
    const { handleFileSelection } = await import("./file-utils");
    const { state } = await import("@/state");
    const { getProject, getProjectWithContent } = await import("./storage");
    state.view = "load";

    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:affinity="https://www.affinity.studio/" width="100%" height="100%" viewBox="0 0 720 360"><g/></svg>';
    const opening = handleFileSelection(new File([svg], "affinity.svg", { type: "image/svg+xml" }), () => {});

    // Affinity's 72 to the inch is the one suggested.
    const option = await vi.waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('.svg-scale-dpi .segmented-option[data-value="72"]');
      if (!button) throw new Error("no dialog yet");
      return button;
    });
    expect(option.classList.contains("active")).toBe(true);
    expect(document.querySelector(".svg-scale-size")?.textContent).toBe("10 × 5 in");
    // Picking a size shows the pattern at that size; Done keeps the one showing.
    document.querySelector<HTMLButtonElement>('.svg-scale-dpi .segmented-option[data-value="96"]')!.click();
    expect(document.querySelector(".svg-scale-size")?.textContent).toBe("7.5 × 3.8 in");
    option.click();
    expect(document.querySelector(".svg-scale-size")?.textContent).toBe("10 × 5 in");
    document.querySelector<HTMLButtonElement>(".svg-scale-done")!.click();
    await opening;

    const id = state.currentProjectId!;
    expect((await getProject(id))?.svgPerInch).toBe(72);
    const saved = new TextDecoder().decode((await getProjectWithContent(id))!.data);
    expect(saved).toContain('width="10in" height="5in"');

    // Opening the same pattern again doesn't ask.
    await handleFileSelection(new File([svg], "affinity.svg", { type: "image/svg+xml" }), () => {}, true, { projectId: id });
    expect(document.querySelector(".svg-scale-panel")).toBeNull();
    expect(state.currentSvg).toContain('width="10in"');
  });

  it("does not ask how big an Inkscape file is", async () => {
    const { handleFileSelection } = await import("./file-utils");
    const { state } = await import("@/state");
    state.view = "load";

    const svg = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" inkscape:version="1.3" width="100%" height="100%" viewBox="0 0 720 360"><g/></svg>';
    await handleFileSelection(new File([svg], "inkscape.svg", { type: "image/svg+xml" }), () => {});
    expect(document.querySelector(".svg-scale-panel")).toBeNull();
  });

  it("does not ask how big a pattern is when it was saved by this app", async () => {
    const { handleFileSelection } = await import("./file-utils");
    const { writePatternBlock } = await import("./pattern-block");
    const { state } = await import("@/state");
    state.view = "load";

    const appSavedSvg = writePatternBlock(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 800 600"><path d="M0 0 L100 100"/></svg>',
      { id: "unrelated-edited-id", revision: 2 },
    );
    await handleFileSelection(new File([appSavedSvg], "edited.svg", { type: "image/svg+xml" }), () => {});
    expect(document.querySelector(".svg-scale-panel")).toBeNull();
  });

  it("rejects .webp files without opening import", async () => {
    const { handleFileSelection, isRasterImageName } = await import("./file-utils");
    const { state } = await import("@/state");
    state.view = "load";
    state.currentFileName = "";

    expect(isRasterImageName("photo.webp")).toBe(false);
    expect(isRasterImageName("photo.png")).toBe(true);

    const file = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], "photo.webp", { type: "image/webp" });
    let notified = false;
    await handleFileSelection(file, () => {
      notified = true;
    });

    expect(state.view).toBe("load");
    expect(state.currentFileName).toBe("");
    expect(state.isLoading).toBe(false);
    expect(notified).toBe(true);
  });
});
