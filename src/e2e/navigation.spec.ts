import { test, expect } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";
import { openPattern, switchMode } from "./helpers";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SVG_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/layered-pattern.svg");

test.describe("Navigation & Sidebar", () => {
  test("Sidebar should open, and open a section in a second drawer", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Open the menu from the library's Settings button
    await page.locator(".library-header .btn-menu").click();
    const mainDrawer = page.locator(".sidebar-drawer.sidebar-main");
    await expect(mainDrawer).toBeVisible();
    await expect(mainDrawer.locator(".sidebar-header h2")).toHaveText("Pattern Projector");

    // Every setting is in the first panel
    await expect(mainDrawer.locator('.menu-item:has-text("Show button labels")')).toBeVisible();

    // About opens beside it
    await page.locator('.menu-item:has-text("About")').click();
    const secondaryDrawer = page.locator(".sidebar-drawer.sidebar-secondary");
    await expect(secondaryDrawer).toBeVisible();
    await expect(secondaryDrawer.locator(".sidebar-header h2")).toHaveText("About");
  });

  test("Sidebar back button should return to main menu on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 500, height: 700 });
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Open the menu
    await page.locator(".library-header .btn-menu").click();
    const drawer = page.locator(".sidebar-drawer");
    await expect(drawer).toBeVisible();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Pattern Projector");

    // Open About in the same drawer
    await page.locator('.menu-item:has-text("About")').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("About");
    await expect(page.locator('.sidebar-header button:has(.icon[data-icon="arrow_back"])')).toBeVisible();

    // Click Back button
    await page.locator('.sidebar-header button:has(.icon[data-icon="arrow_back"])').click();
    await expect(page.locator(".sidebar-header h2")).toHaveText("Pattern Projector");
    await expect(page.locator('.menu-item:has-text("About")')).toBeVisible();
  });

  test("An open pattern switches between Edit and Project in the menu, and the menu's Patterns goes back to the library", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE);

    // Projecting starts with calibration; the toggle shows Project.
    await page.waitForSelector(".calibrate-grid-svg");


    // The menu has Patterns (back to the library) and Edit | Project, with Project picked.
    await page.locator(".app-rail .btn-menu").click();
    await page.waitForSelector(".sidebar-overlay");
    await expect(page.locator(".sidebar-overlay .btn-nav-patterns")).toBeVisible();
    await expect(page.locator('.sidebar-overlay .mode-toggle .segmented-option[data-value="project"]')).toHaveClass(/active/);
    await expect(page.locator('.sidebar-overlay .menu-item:has-text("Calibrat")')).toHaveCount(0);
    await page.locator(".sidebar-overlay").click({ position: { x: 1200, y: 400 } });
    await expect(page.locator(".sidebar-overlay")).toHaveCount(0);

    // To Edit and back to Project.
    await switchMode(page, "edit");
    await page.waitForSelector(".view-edit");
    await switchMode(page, "project");
    await page.waitForSelector(".calibrate-grid-svg");

    // Once calibration's been checked, Project goes straight to projecting.
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
    await switchMode(page, "edit");
    await page.waitForSelector(".view-edit");
    await switchMode(page, "project");
    await page.waitForSelector(".view-project");
    await expect(page.locator(".btn-save-project-calibrate")).toHaveCount(0);
    await expect(page.locator(".btn-recalibrate")).toBeAttached();

    // Back (and Patterns) go to the library: switching modes didn't add steps.
    await page.goBack();
    await expect(page.locator(".view-load")).toBeVisible();
    await expect(page.locator(".app-rail")).toHaveCount(0);

    await openPattern(page, SVG_FIXTURE);
    await page.locator(".app-rail .btn-menu").click();
    await page.locator(".sidebar-overlay .btn-nav-patterns").click();
    await expect(page.locator(".view-load")).toBeVisible();
    await expect(page.locator(".sidebar-overlay")).toHaveCount(0);
  });
});
