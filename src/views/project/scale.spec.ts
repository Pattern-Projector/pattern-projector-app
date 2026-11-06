import { test, expect } from "@playwright/test";

test.describe("Project View - Scale Accuracy", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "project-settings",
        JSON.stringify({
          calibrationMode: "custom_grid",
          width: 1,
          height: 1,
          unit: "in",
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 0 },
            { x: 100, y: 100 },
            { x: 0, y: 100 },
          ],
          zoom: 1,
          panX: 0,
          panY: 0,
          showGrid: true,
        }),
      );
    });
  });

  test("should accurately scale a native SVG pattern", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/30in-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
    await expect(page.locator(".calibrate-center-btn")).toBeHidden();
    await page.waitForSelector(".pattern-layer:not(.magnifier-content) svg.pattern-page", { state: "attached" });

    const dims = await page.evaluate(() => {
      const svg = document.querySelector(".pattern-layer:not(.magnifier-content) svg.pattern-page") as SVGGraphicsElement;
      if (!svg) return null;
      const w = parseFloat(svg.getAttribute("data-w") || svg.getAttribute("width") || "0");
      const h = parseFloat(svg.getAttribute("data-h") || svg.getAttribute("height") || "0");
      const layer = svg.closest(".pattern-layer") as HTMLElement;
      const matrix = new DOMMatrix(layer.style.transform);
      return {
        width: w * matrix.a,
        height: h * matrix.d,
      };
    });
    expect(dims).not.toBeNull();
    if (dims) {
      expect(dims.width).toBeCloseTo(3000, 0);
      expect(dims.height).toBeCloseTo(2000, 0);
    }
  });

  test("should accurately scale a MuPDF-converted SVG pattern", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/30in-pattern-from-pdf.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
    await expect(page.locator(".calibrate-center-btn")).toBeHidden();
    await page.waitForSelector(".pattern-layer:not(.magnifier-content) svg.pattern-page", { state: "attached" });

    const dims = await page.evaluate(() => {
      const svg = document.querySelector(".pattern-layer:not(.magnifier-content) svg.pattern-page") as SVGGraphicsElement;
      if (!svg) return null;
      const w = parseFloat(svg.getAttribute("data-w") || svg.getAttribute("width") || "0");
      const h = parseFloat(svg.getAttribute("data-h") || svg.getAttribute("height") || "0");
      const layer = svg.closest(".pattern-layer") as HTMLElement;
      const matrix = new DOMMatrix(layer.style.transform);
      return {
        width: w * matrix.a,
        height: h * matrix.d,
      };
    });
    expect(dims).not.toBeNull();
    if (dims) {
      expect(dims.width).toBeCloseTo(3000, 0);
      expect(dims.height).toBeCloseTo(2000, 0);
    }
  });
});
