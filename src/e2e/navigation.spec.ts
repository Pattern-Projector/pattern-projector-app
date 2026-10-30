import { test, expect } from "@playwright/test";

test.describe("Navigation & Sidebar", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
  });

  test("View Selector should display correctly and respect disabled states", async ({
    page,
  }) => {
    const trigger = page
      .locator(".dropdown-trigger")
      .filter({ hasText: "Home" });
    await expect(trigger).toBeVisible();

    await trigger.click();
    const menu = page.locator(".dropdown-menu");
    await expect(menu).toBeVisible();

    // Initially (no file), tools should be disabled
    const prepOption = page.locator(".dropdown-item", { hasText: "Prep" });
    await expect(prepOption).toHaveClass(/disabled/);
    await expect(prepOption).toHaveAttribute("title", /Open a PDF or SVG to enable this tool/);

    await page.waitForTimeout(100); // Allow render to settle
    await expect(page).toHaveScreenshot("view-selector-disabled.png", {
      fullPage: true,
    });
  });

  test("Sidebar should open and handle language switching", async ({
    page,
  }) => {
    // Open sidebar via hamburger
    await page
      .locator('button:has(.material-symbols-rounded:text("menu"))')
      .click();
    const drawer = page.locator(".sidebar-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Menu");

    // Navigate to Language section
    await page.locator('.menu-item:has-text("Language")').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Language");
    await expect(page.locator('.menu-item:has-text("Español")')).toBeVisible();

    // Select Spanish
    await page.locator('.menu-item:has-text("Español")').click();

    // Sidebar implementation closes on selection.
    // Verify the UI translated (Home -> Inicio in es.json)
    await expect(drawer).not.toBeVisible();
    await expect(page.locator(".open-card .name")).toContainText("Abrir PDF");
  });

  test("Sidebar back button should return to main menu", async ({ page }) => {
    await page
      .locator('button:has(.material-symbols-rounded:text("menu"))')
      .click();
    await page.locator('.menu-item:has-text("Language")').click();

    await page.locator('.sidebar-header button:has-text("arrow_back")').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Menu");
    await expect(page.locator('.menu-item:has-text("Language")')).toBeVisible();
  });
});
