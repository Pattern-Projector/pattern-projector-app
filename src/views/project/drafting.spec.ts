import { test, expect } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

/** The pattern on the mat: not the magnifier's copy, or the hidden mirrored one. */
const PATTERN_LAYER = ".pattern-layer:not(.magnifier-content):not(.mirrored-layer)";

test.describe("Project Drafting & Overlays", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem(
        "project-settings",
        JSON.stringify({
          calibrationMode: "custom_grid",
          width: 12,
          height: 6,
          unit: "in",
          points: [
            { x: 200, y: 200 },
            { x: 1100, y: 100 },
            { x: 1100, y: 600 },
            { x: 100, y: 600 },
          ],
        }),
      );
    });
  });

  test("should draw pen line in pen mode", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Turn on pen tool
    const penBtn = page.locator(".btn-pen");
    await expect(penBtn).toBeVisible();
    await penBtn.click();

    // Add pen line
    const ws = page.locator(".project-workspace");
    await ws.click({ position: { x: 300, y: 300 } });
    await page.waitForTimeout(200);
    await ws.click({ position: { x: 450, y: 300 } });
    await page.waitForTimeout(200);
    const doneBtn = page.locator('.line-settings-toolbar button.ui-btn--primary:has-text("Done")');
    await expect(doneBtn).toBeVisible();
    await doneBtn.click();
    await expect(page.locator(".drafting-overlay path").first()).toBeAttached();
  });

  test("should toggle overlays and colour modes from the Display panel without jumping the pattern", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Move and rotate the pattern so any view reset / jump is immediately visible.
    await page.locator(".btn-rotate").click();
    const ws = page.locator(".project-workspace");
    const box = (await ws.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 80, { steps: 5 });
    await page.mouse.up();

    const transformBefore = await page.locator(PATTERN_LAYER).evaluate(
      (el) => (el as HTMLElement).style.transform,
    );
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);

    // Open the Display panel
    await page.locator(".btn-display").click();
    await page.waitForSelector(".display-panel");

    // Toggle grid overlay on and off, and wrong-side overlay off and on: pattern transform must not jump.
    const gridBtn = page.locator(".display-panel .display-showGrid");
    const wrongSideBtn = page.locator(".display-panel .display-showWrongSide");
    await expect(gridBtn).toBeVisible();
    await gridBtn.click();
    await expect(gridBtn).toHaveClass(/active/);
    await expect(page.locator(PATTERN_LAYER)).toHaveJSProperty("style.transform", transformBefore);

    await wrongSideBtn.click();
    await gridBtn.click();
    await wrongSideBtn.click();
    await page.waitForTimeout(150);
    const transformAfterOverlays = await page.locator(PATTERN_LAYER).evaluate(
      (el) => (el as HTMLElement).style.transform,
    );
    expect(transformAfterOverlays).toBe(transformBefore);

    // Cycle through the 3 projection colour modes without changing the app UI theme.
    for (const [mode, expectedBg] of [
      ["light", "rgb(255, 255, 255)"],
      ["dark", "rgb(0, 0, 0)"],
      ["green", "rgb(0, 0, 0)"],
    ] as const) {
      await page.locator(`.display-panel .line-colour-toggle .segmented-option[data-value="${mode}"]`).click();
      await expect(page.locator(".view-project")).toHaveAttribute("data-projection-colour", mode);
      await expect(ws).toHaveCSS("background-color", expectedBg);
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(themeBefore);
    }
    const transformAfterColours = await page.locator(PATTERN_LAYER).evaluate(
      (el) => (el as HTMLElement).style.transform,
    );
    expect(transformAfterColours).toBe(transformBefore);
  });

  test("should support changing pattern scale and show warning banner", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Scale is in the Display panel; the Display button shows a scale that isn't 100%.
    await page.locator(".btn-display").click();
    const scaleInput = page.locator(".display-panel .scale-toolbar input.stepper-input");
    await expect(scaleInput).toBeVisible();
    await scaleInput.fill("200");
    await scaleInput.press("Enter");
    await expect(page.locator(".btn-display .rail-value-badge")).toHaveText("200%");
    await page.keyboard.press("Escape");
    await expect(page.locator(".display-panel")).toHaveCount(0);

    // A warning says the scale isn't 100%, with a link that puts it back.
    const banner = page.locator(".warning-banner-container");
    await expect(banner).toContainText("200%");
    await banner.getByText("Reset to 100%").first().click();
    await expect(banner).toBeHidden();
    await expect(page.locator(".btn-display .rail-value-badge")).toHaveCount(0);
  });
});
