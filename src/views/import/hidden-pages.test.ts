import { describe, it, expect, vi, beforeEach } from "vitest";
import * as Engine from "./engine";
import { createUnusedPages } from "./hidden-pages";

describe("createUnusedPages", () => {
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
    const tray = createUnusedPages(vi.fn());
    tray.update(true, 600, 800);
    expect(tray.element.hidden).toBe(true);
  });

  it("shows nothing for a single page", () => {
    Engine.cachedPrepData!.pageCount = 1;
    Engine.settings.currentPageRange = "1";
    const tray = createUnusedPages(vi.fn());
    tray.update(true, 600, 800);
    expect(tray.element.hidden).toBe(true);
  });

  it("shows nothing outside the stitch step", () => {
    Engine.settings.currentPageRange = "2-4";
    const tray = createUnusedPages(vi.fn());
    tray.update(false, 600, 800);
    expect(tray.element.hidden).toBe(true);
  });

  it("lists the pages left out, and a button puts one back", () => {
    Engine.settings.currentPageRange = "2-4";
    const onChange = vi.fn();
    const tray = createUnusedPages(onChange);
    document.body.appendChild(tray.element);
    tray.update(true, 600, 800);
    expect(tray.element.hidden).toBe(false);
    const buttons = tray.element.querySelectorAll<HTMLButtonElement>(".unused-page");
    expect(Array.from(buttons).map((b) => b.title)).toEqual(["Add page 1", "Add page 5"]);
    buttons[1].click();
    expect(Engine.settings.currentPageRange).toBe("2-5");
    expect(onChange).toHaveBeenCalled();
  });
});
