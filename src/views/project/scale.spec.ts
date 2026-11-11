import { test, expect } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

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

  // 30 × 20 in, as CSS inches and as PDF points. Calibrated at 100px per inch, both are 3000 × 2000px.
  for (const [name, fixture] of [
    ["a native SVG pattern", "tests/fixtures/30in-pattern.svg"],
    ["a MuPDF-converted SVG pattern", "tests/fixtures/30in-pattern-from-pdf.svg"],
  ]) {
    test(`should accurately scale ${name}`, async ({ page }) => {
      await page.goto("/");
      await openPattern(page, fixture);
      await page.locator(".btn-save-project-calibrate").click();
      await expect(page.locator(".btn-save-project-calibrate")).toBeHidden();
      await page.waitForSelector(".pattern-layer:not(.magnifier-content) svg.pattern-page", { state: "attached" });

      const dims = await page.evaluate(() => {
        const svg = document.querySelector(".pattern-layer:not(.magnifier-content) svg.pattern-page") as SVGSVGElement;
        // The SVG's size in CSS px (its width and height can be in in or pt), times the projection's scale.
        const matrix = new DOMMatrix((svg.closest(".pattern-layer") as HTMLElement).style.transform);
        return { width: svg.width.baseVal.value * matrix.a, height: svg.height.baseVal.value * matrix.d };
      });
      expect(dims.width).toBeCloseTo(3000, 0);
      expect(dims.height).toBeCloseTo(2000, 0);
    });
  }
});
