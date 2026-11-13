import { test, expect } from "@playwright/test";
import { openPattern } from "../../e2e/helpers";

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
    const doneBtn = page.locator('.line-settings-toolbar button.btn-primary:has-text("Done")');
    await expect(doneBtn).toBeVisible();
    await doneBtn.click();
    await expect(page.locator(".drafting-overlay path").first()).toBeAttached();
  });

  test("should toggle overlays from Settings submenu", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // Open sidebar
    await page.locator(".app-rail .btn-ghost").first().click();
    await page.waitForSelector(".sidebar-overlay");

    // Open Settings submenu
    await page.locator('.menu-item:has-text("Settings")').click();

    // Toggle grid overlay
    const gridBtn = page.locator('.menu-item:has(.icon[data-icon="grid_on"])');
    await expect(gridBtn).toBeVisible();
    await gridBtn.click();
    await expect(gridBtn).toHaveClass(/active/);

    // Toggle border overlay
    const borderBtn = page.locator('.menu-item:has(.icon[data-icon="crop_square"])');
    await expect(borderBtn).toBeVisible();
    await borderBtn.click();
    await expect(borderBtn).toHaveClass(/active/);
  });

  test("should support changing pattern scale and show warning banner", async ({ page }) => {
    await page.goto("/");
    await openPattern(page, "tests/fixtures/1inch-grid-pattern.svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });

    // The rail's scale tool opens the scale toolbar, and closes it again.
    await page.locator(".btn-scale").click();
    const scaleInput = page.locator(".scale-toolbar input.stepper-input");
    await expect(scaleInput).toBeVisible();
    await scaleInput.fill("200");
    await scaleInput.press("Enter");
    await expect(page.locator(".btn-scale .rail-value-badge")).toHaveText("200%");
    await page.locator(".btn-scale").click();
    await expect(page.locator(".scale-toolbar")).toBeHidden();

    // A warning says the scale isn't 100%, with a link that puts it back.
    const banner = page.locator(".warning-banner-container");
    await expect(banner).toContainText("200%");
    await banner.getByText("Reset to 100%").first().click();
    await expect(banner).toBeHidden();
    await expect(page.locator(".btn-scale .rail-value-badge")).toHaveCount(0);
  });
});
