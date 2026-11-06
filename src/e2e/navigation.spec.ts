import { test, expect } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SVG_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/layered-pattern.svg");

test.describe("Navigation & Sidebar", () => {
  test("Sidebar should open, show navigation and handle language switching", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Open sidebar via hamburger menu button
    await page.locator('.app-rail .btn-ghost').first().click();
    const mainDrawer = page.locator(".sidebar-drawer.sidebar-main");
    await expect(mainDrawer).toBeVisible();
    await expect(mainDrawer.locator(".sidebar-header h2")).toHaveText("Pattern Projector");

    // Navigate to Language section
    await page.locator('.menu-item:has-text("Language")').click();
    const secondaryDrawer = page.locator(".sidebar-drawer.sidebar-secondary");
    await expect(secondaryDrawer).toBeVisible();
    await expect(secondaryDrawer.locator(".sidebar-header h2")).toHaveText("Language");
    await expect(page.locator('.menu-item:has-text("Español")')).toBeVisible();

    // Select Spanish
    await page.locator('.menu-item:has-text("Español")').click();

    // Drawer closes on language selection
    await expect(page.locator(".sidebar-overlay")).not.toBeVisible();

    // Open sidebar again and verify translated text
    await page.locator('.app-rail .btn-ghost').first().click();
    await expect(page.locator('.menu-item:has-text("Activar pantalla completa")')).toBeVisible();
  });

  test("Sidebar back button should return to main menu on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 700 });
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Open sidebar
    await page.locator('.app-rail .btn-ghost').first().click();
    const drawer = page.locator(".sidebar-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Pattern Projector");

    // Click Language to navigate in single drawer
    await page.locator('.menu-item:has-text("Language")').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Language");
    await expect(page.locator('.sidebar-header button:has-text("arrow_back")')).toBeVisible();

    // Click Back button
    await page.locator('.sidebar-header button:has-text("arrow_back")').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Pattern Projector");
    await expect(page.locator('.menu-item:has-text("Language")')).toBeVisible();
  });

  test("Sidebar should navigate between Project and Patterns views", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Upload an SVG pattern
    await page.setInputFiles("#header-file-input", SVG_FIXTURE);
    await page.waitForSelector(".view-project");

    // Open sidebar
    await page.locator('.app-rail .btn-ghost').first().click();
    await page.waitForSelector(".sidebar-overlay");

    // Should show Patterns, Calibration, and Projection navigation items
    await expect(page.locator('.menu-item:has-text("Patterns")')).toBeVisible();
    await expect(page.locator('.menu-item:has-text("Calibration")')).toBeVisible();
    await expect(page.locator('.menu-item:has-text("Projection")')).toBeVisible();

    // Navigate to Patterns (load view)
    await page.locator('.menu-item:has-text("Patterns")').click();
    await expect(page.locator(".view-load")).toBeVisible();
    await expect(page.locator(".sidebar-overlay")).not.toBeVisible();
  });
});

