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
    await page.locator(".library-header .ui-btn--menu").click();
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
    await page.locator(".library-header .ui-btn--menu").click();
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

  test("An open pattern switches between Edit and Project on the rail, and the menu's Patterns goes back to the library", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE);

    // Projecting starts with calibration.
    await page.waitForSelector(".calibrate-grid-svg");

    // The menu has Patterns (back to the library) and settings, without Edit | Project.
    await page.locator(".app-rail .ui-btn--menu").click();
    await page.waitForSelector(".sidebar-overlay");
    await expect(page.locator(".sidebar-overlay .btn-nav-patterns")).toBeVisible();
    await expect(page.locator(".sidebar-overlay .mode-tabs")).toHaveCount(0);
    await expect(page.locator('.sidebar-overlay .menu-item:has-text("Calibrat")')).toHaveCount(0);
    await page.locator(".sidebar-overlay").click({ position: { x: 1200, y: 400 } });
    await expect(page.locator(".sidebar-overlay")).toHaveCount(0);

    // Once calibration's been checked, the rail toggle shows Edit and switches between Edit and Project.
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
    await expect(page.locator('.app-rail .mode-tab[data-mode="edit"]')).toBeVisible();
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

    // Opened again, it starts with calibration again.
    await openPattern(page, SVG_FIXTURE);
    await expect(page.locator(".btn-save-project-calibrate")).toBeVisible();
    await page.locator(".app-rail .ui-btn--menu").click();
    await page.locator(".sidebar-overlay .btn-nav-patterns").click();
    await expect(page.locator(".view-load")).toBeVisible();
    await expect(page.locator(".sidebar-overlay")).toHaveCount(0);
  });

  test("Concurrent route() calls while entering edit do not duplicate views or leak window listeners", async ({ page }) => {
    await page.addInitScript(() => {
      const active = new Map<string, Set<EventListenerOrEventListenerObject>>();
      const origAdd = window.addEventListener.bind(window);
      const origRemove = window.removeEventListener.bind(window);
      (window as any).__activeWindowListeners = () => {
        let total = 0;
        for (const set of active.values()) total += set.size;
        return total;
      };
      window.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
        if (listener) {
          if (!active.has(type)) active.set(type, new Set());
          active.get(type)!.add(listener);
          return origAdd(type, listener, options);
        }
      }) as typeof window.addEventListener;
      window.removeEventListener = ((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
        if (listener) {
          active.get(type)?.delete(listener);
          return origRemove(type, listener, options);
        }
      }) as typeof window.removeEventListener;
    });

    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");
    await openPattern(page, SVG_FIXTURE);
    await page.waitForSelector(".calibrate-grid-svg");
    await page.locator(".btn-save-project-calibrate").click();
    await page.waitForSelector(".pattern-layer svg", { state: "attached" });
    // Enter edit once cleanly so one-time lazy module listeners (e.g. paper.js) are already registered.
    await switchMode(page, "edit");
    await page.waitForSelector(".view-edit");
    await page.evaluate(() => {
      (window as any).state.view = "load";
    });
    await expect(page.locator(".view-load")).toBeVisible();

    const baseline = await page.evaluate(() => (window as any).__activeWindowListeners());

    await page.evaluate(() => {
      const s = (window as any).state;
      s.view = "edit";
      s.triggerNotify();
      s.triggerNotify();
    });

    await page.waitForSelector(".view-edit");
    await expect(page.locator(".view-edit")).toHaveCount(1);

    await page.evaluate(() => {
      (window as any).state.view = "load";
    });
    await page.waitForSelector(".view-load");
    await expect(page.locator(".view-edit")).toHaveCount(0);

    const afterLeave = await page.evaluate(() => (window as any).__activeWindowListeners());
    expect(afterLeave).toBe(baseline);
  });
});
