import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test.describe("Accessibility (A11y) Checks", () => {
  const themes = ["light", "dark", "green"];

  for (const theme of themes) {
    test(`should meet contrast requirements in ${theme} mode`, async ({
      page,
    }) => {
      await page.goto("/");

      // Set the theme via the data attribute
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t;
      }, theme);

      // Wait for theme colors to settle
      await page.waitForTimeout(100);

      // Run the accessibility scan
      const accessibilityScanResults = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        // We can exclude third-party SVG icons if they cause noise,
        // but we definitely want to check contrast
        .analyze();

      expect(accessibilityScanResults.violations).toEqual([]);

      // Upload a pattern to see how the theme affects the pattern rendering
      const complexSvg = fs.readFileSync(
        path.resolve(__dirname, "../../tests/fixtures/layered-pattern.svg")
      );
      await page.setInputFiles("#header-file-input", {
        name: "layered-pattern.svg",
        mimeType: "image/svg+xml",
        buffer: complexSvg,
      });

      // Wait for thumbnail to render
      await expect(page.locator(".thumbnail img")).toBeVisible({ timeout: 10000 });

      // Visual snapshot of the theme
      await page.waitForTimeout(500); // Allow render to settle
      await expect(page).toHaveScreenshot(`theme-${theme}.png`, {
        fullPage: true,
      });
    });
  }

  test("interactive elements should have accessible names", async ({
    page,
  }) => {
    await page.goto("/");

    // This specifically catches buttons that only have icons and no aria-labels or text
    const accessibilityScanResults = await new AxeBuilder({ page })
      .include("button")
      .include("input")
      .analyze();

    expect(accessibilityScanResults.violations).toEqual([]);
  });
});
