import { test, expect } from "@playwright/test";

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
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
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
    const doneBtn = page.locator('.line-settings-toolbar button.btn-primary:has-text("Done")');
    await expect(doneBtn).toBeVisible();
    await doneBtn.click();
    await expect(page.locator(".drafting-overlay path").first()).toBeAttached();
  });

  test("should toggle overlays from Settings submenu", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Open sidebar
    await page.locator(".app-rail .btn-ghost").first().click();
    await page.waitForSelector(".sidebar-overlay");

    // Open Settings submenu
    await page.locator('.menu-item:has-text("Settings")').click();

    // Toggle grid overlay
    const gridBtn = page.locator('.menu-item:has(.material-symbols-rounded:text-is("grid_on"))');
    await expect(gridBtn).toBeVisible();
    await gridBtn.click();
    await expect(gridBtn).toHaveClass(/active/);

    // Toggle border overlay
    const borderBtn = page.locator('.menu-item:has(.material-symbols-rounded:text-is("crop_square"))');
    await expect(borderBtn).toBeVisible();
    await borderBtn.click();
    await expect(borderBtn).toHaveClass(/active/);
  });

  test("should support changing pattern scale and show warning banner", async ({ page }) => {
    await page.goto("/");
    await page.locator("#header-file-input").setInputFiles("tests/fixtures/1inch-grid-pattern.svg");

    await page.waitForSelector(".view-project");
    await page.locator(".calibrate-center-btn").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Open sidebar -> Settings
    await page.locator(".app-rail .btn-ghost").first().click();
    await page.waitForSelector(".sidebar-overlay");
    await page.locator('.menu-item:has-text("Settings")').click();

    // Click Edit Scale
    const editScaleBtn = page.locator('.menu-item:has(.material-symbols-rounded:text-is("edit"))', { hasText: "Scale" });
    await expect(editScaleBtn).toBeVisible();
    await editScaleBtn.click();

    // Scale menu opens
    await page.waitForSelector('.line-settings-toolbar:has-text("Scale")');
    const scaleInput = page.locator('.line-settings-toolbar:has-text("Scale") input.stepper-input');
    await scaleInput.fill("200");
    await scaleInput.press("Enter");

    // Close scale menu
    await page.locator('.line-settings-toolbar:has-text("Scale") .sidebar-header button:has-text("close")').click();

    // Warning banner should be visible
    await expect(page.locator(".warning-banner-container")).toBeVisible();
  });
});
