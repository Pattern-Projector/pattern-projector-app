import { describe, it, expect, vi, beforeEach } from "vitest";
import * as Engine from "./engine";
import { renderHiddenPages } from "./hidden-pages";

const actions = () => ({
  triggerRender: vi.fn(),
  updateGridLayout: vi.fn(),
  fitToScreen: vi.fn(),
  refreshView: vi.fn(),
  autoStitch: vi.fn(),
  resetStitch: vi.fn(),
});

describe("renderHiddenPages", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    Engine.setCachedPrepData({
      fileName: "p.pdf", pdfBuffer: null, layers: null, pageCount: 5, lineStyles: null,
      dimensions: null, svgs: null, viewTransform: null,
    });
    Engine.settings.currentLineCount = 1;
  });

  it("shows nothing when every page is in the range", () => {
    Engine.settings.currentPageRange = "1-";
    expect(renderHiddenPages(actions())).toBeNull();
  });

  it("shows nothing for a single page", () => {
    Engine.cachedPrepData!.pageCount = 1;
    Engine.settings.currentPageRange = "1";
    expect(renderHiddenPages(actions())).toBeNull();
  });

  it("lists the pages left out, and a button puts one back", () => {
    Engine.settings.currentPageRange = "2-4";
    const a = actions();
    const strip = renderHiddenPages(a)!;
    document.body.appendChild(strip);
    expect(strip.querySelector("label")!.textContent).toBe("2 pages not used");
    const buttons = strip.querySelectorAll<HTMLButtonElement>(".hidden-page");
    expect(Array.from(buttons).map((b) => b.title)).toEqual(["Add page 1", "Add page 5"]);
    buttons[1].click();
    expect(Engine.settings.currentPageRange).toBe("2-5");
    expect(a.triggerRender).toHaveBeenCalled();
    expect(a.refreshView).toHaveBeenCalled();
  });
});
