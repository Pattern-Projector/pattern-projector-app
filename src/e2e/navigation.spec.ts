import { test, expect } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";
import { openPattern } from "./helpers";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SVG_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/layered-pattern.svg");

test.describe("Navigation & Sidebar", () => {
  test("Sidebar should open, and open a section in a second drawer", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Open sidebar via hamburger menu button
    await page.locator('.app-rail .btn-ghost').first().click();
    const mainDrawer = page.locator(".sidebar-drawer.sidebar-main");
    await expect(mainDrawer).toBeVisible();
    await expect(mainDrawer.locator(".sidebar-header h2")).toHaveText("Pattern Projector");

    // Open the Settings section beside it
    await page.locator('.menu-item:has-text("Settings")').click();
    const secondaryDrawer = page.locator(".sidebar-drawer.sidebar-secondary");
    await expect(secondaryDrawer).toBeVisible();
    await expect(secondaryDrawer.locator(".sidebar-header h2")).toHaveText("Settings");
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

    // Open Settings in the same drawer
    await page.locator('.menu-item:has-text("Settings")').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Settings");
    await expect(page.locator('.sidebar-header button:has(.icon[data-icon="arrow_back"])')).toBeVisible();

    // Click Back button
    await page.locator('.sidebar-header button:has(.icon[data-icon="arrow_back"])').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Pattern Projector");
    await expect(page.locator('.menu-item:has-text("Settings")')).toBeVisible();
  });

  test("Sidebar should navigate between Project and Patterns views", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Upload an SVG pattern
    await openPattern(page, SVG_FIXTURE);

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

