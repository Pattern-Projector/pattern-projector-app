import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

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
        .disableRules(["meta-viewport"])
        .analyze();

      expect(accessibilityScanResults.violations).toEqual([]);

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
