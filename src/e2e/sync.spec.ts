import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test.describe("Multi-Tab Synchronization", () => {
  test("should synchronize file load and interactions between controller and projector tabs", async ({
    context,
  }) => {
    // Open two pages in the same browser context to share BroadcastChannel and IndexedDB
    const page1 = await context.newPage();
    const page2 = await context.newPage();

    await page1.goto("/");
    await page2.goto("/");

    // Set page1 as Controller
    await page1.locator('.app-rail button:has-text("menu")').click();
    const syncBtn1 = page1.locator(".btn-sync-toggle");
    await syncBtn1.click(); // clicks Standalone -> Controller
    await expect(syncBtn1).toHaveAttribute("title", "Sync: Controller (Sending)");
    await page1.locator('.sidebar-header button:has-text("close")').click(); // close sidebar

    // Set page2 as Projector
    await page2.locator('.app-rail button:has-text("menu")').click();
    const syncBtn2 = page2.locator(".btn-sync-toggle");
    await syncBtn2.click(); // Standalone -> Controller
    await syncBtn2.click(); // Controller -> Projector
    await expect(syncBtn2).toHaveAttribute("title", "Sync: Projector (Receiving)");
    await page2.locator('.sidebar-header button:has-text("close")').click(); // close sidebar

    // Wait for the UI to settle after role changes
    await page1.waitForTimeout(500);

    // 1. Upload file on page1
    await page1.locator('#header-file-input').setInputFiles('tests/fixtures/multipage-grid-pattern.pdf');

    // Wait for upload and thumbnail generation on page1
    await expect(page1.locator(".name-area .name").filter({ hasText: "multipage-grid-pattern.pdf" })).toBeVisible({ timeout: 10000 });

    // Give it a moment for IndexedDB save and BroadcastChannel propagation
    await page2.waitForTimeout(1000);

    // Verify page2 automatically loaded the file (sync via IndexedDB and BroadcastChannel)
    await expect(page2.locator(".name-area .name").filter({ hasText: "multipage-grid-pattern.pdf" })).toBeVisible({ timeout: 10000 });

    // Go to project view on page1
    await page1.click('.recent-card:has-text("multipage-grid-pattern.pdf") .btn-ghost:has-text("Start Projecting")');
    await expect(page1.locator(".view-project")).toBeVisible();

    // Verify page2 automatically went to project view
    await expect(page2.locator(".view-project")).toBeVisible();

    // Skip calibration on page1
    await page1.click('button:has-text("Project")');
    await page1.click('button:has-text("Continue")');
    await expect(page1.locator(".calibrate-grid")).toBeHidden();

    // Verify page2 automatically skipped calibration
    await expect(page2.locator(".calibrate-grid")).toBeHidden();

    // Create a guideline on page1
    await page1.locator('button:has(.material-symbols-rounded:has-text("square_foot"))').click();
    
    const workspace1 = page1.locator('.project-workspace');
    await workspace1.click({ position: { x: 100, y: 100 } });

    // Verify the guideline appears on page1
    await expect(page1.locator('.guidelines-overlay .line-main')).toHaveCount(1, { timeout: 5000 });

    // Verify the guideline automatically appears on page2 (synced settings)
    await expect(page2.locator('.guidelines-overlay .line-main')).toHaveCount(1, { timeout: 5000 });
  });
});
