import { test, expect } from "@playwright/test";

test.describe("Import View", () => {
  test("should render multipage PDF in stitching grid", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/multipage-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");

    // Wait for the Loading... placeholders to disappear
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });

    const pageCount = await page.locator(".page-item").count();
    expect(pageCount).toBeGreaterThan(1);
  });

  test("should allow adjusting grid layout, overlap, and rotation", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/multipage-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });

    // Update column count
    const columnStepper = page.locator("div.control-group").filter({ hasText: "Columns" }).locator("input.stepper-input");
    await expect(columnStepper).toBeVisible();
    await columnStepper.fill("2");
    await columnStepper.press("Enter");

    // Adjust overlap
    const overlapStepper = page.locator(".overlap-group input.stepper-input");
    await expect(overlapStepper).toBeVisible();
    await overlapStepper.fill("36");
    await overlapStepper.press("Enter");

    // Toggle advanced controls and rotate
    await page.click("button.toggle-advanced");
    const rotateBtn = page.locator('button:has(.icon[data-icon="rotate_right"])');
    await expect(rotateBtn).toBeVisible();
    await rotateBtn.click();

    // Ensure re-rendering settles
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
  });

  test("should switch between visibility tabs (Styles, Layers, Paths)", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/multipage-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });

    // Switch to Show / Hide
    const visibilityBtn = page.locator(".import-rail-visibility");
    await expect(visibilityBtn).toBeVisible();
    await visibilityBtn.click();

    // The same show/hide bar as the project view (this pattern has no layers, so Styles opens)
    await expect(page.locator(".show-hide-bar")).toBeVisible();
    await page.locator(".show-hide-mode-control .segmented-option[data-value='path']").click();
    await expect(page.locator(".show-hide-mode-control .segmented-option[data-value='path']")).toHaveClass(/active/);
  });

  test("should save pattern, then exit to patterns view", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.pdf");

    await page.waitForSelector(".view-import");
    await page.waitForSelector(".page-item");
    await expect(page.locator('.page-item svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });

    // Save saves the pattern and stays here; Exit goes back to the library, where it's waiting.
    const saveBtn = page.locator(".import-rail-import");
    await expect(saveBtn).toBeVisible();
    await expect(page.locator(".import-rail-exit")).toBeVisible();
    await saveBtn.click();
    await expect(page.locator(".view-import .full-page-loader")).toBeHidden({ timeout: 15000 });
    await expect(page.locator(".view-import")).toBeVisible();

    await page.locator(".import-rail-exit").click();
    await page.waitForSelector(".view-load", { timeout: 15000 });
    await expect(page.locator(".recent-card:not(.add-pattern-card):not(.skeleton)")).toHaveCount(1, { timeout: 15000 });
  });
});
