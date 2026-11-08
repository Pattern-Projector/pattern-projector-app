import { test, expect } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SVG_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/layered-pattern.svg");

test.describe("App Modals", () => {
  test("confirm modal for deleting recent pattern", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // 1. Upload an SVG file
    await page.setInputFiles("#header-file-input", SVG_FIXTURE);
    await page.waitForSelector(".view-project");

    // 2. Navigate back to Load view using sidebar
    await page.locator(".app-rail .btn-ghost").first().click();
    await page.waitForSelector(".sidebar-overlay");
    await page.locator('.menu-item:has-text("Patterns")').click();
    await page.waitForSelector(".recent-card:not(.add-pattern-card)");

    // 3. Open the More menu on the card and click Delete
    await page.locator(".btn-more-card").first().click();
    await page.locator(".btn-delete-card").first().click();

    // 4. Verify confirm modal appears
    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();
    await expect(modal.locator("p")).toContainText("Are you sure you want to delete “layered pattern”?");

    // 5. Cancel deletion
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(modal).not.toBeVisible();
    await expect(page.locator(".recent-card:not(.add-pattern-card)")).toBeVisible();

    // 6. Confirm deletion
    await page.locator(".btn-more-card").first().click();
    await page.locator(".btn-delete-card").first().click();
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(modal).not.toBeVisible();
    await expect(page.locator(".recent-card:not(.add-pattern-card)")).toHaveCount(0);
  });

  test("auto full screen modal on initial project entry", async ({ page }) => {
    // Clear the has-seen flag
    await page.addInitScript(() => {
      window.localStorage.removeItem("has-seen-auto-fullscreen-modal");
      window.localStorage.setItem("auto-fullscreen", "true");
    });

    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Upload pattern to enter project view
    await page.setInputFiles("#header-file-input", SVG_FIXTURE);
    await page.waitForSelector(".view-project");

    // The auto full screen modal should appear if fullscreen was requested
    const modal = page.locator(".modal-overlay");
    if (await modal.isVisible()) {
      await expect(modal.locator("h2")).toContainText("Auto Full Screen");
      await modal.getByRole("button", { name: "Keep On" }).click();
      await expect(modal).not.toBeVisible();
    }
  });

  test("install instructions modal", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#btn-install");

    await page.locator("#btn-install").click();

    const modal = page.locator(".modal-content");
    await expect(modal).toBeVisible();
    await expect(modal.locator("h2")).toContainText("Install Instructions");

    await modal.getByRole("button", { name: "Got it" }).click();
    await expect(page.locator(".modal-overlay")).not.toBeVisible();
  });
});

test.describe("Global Error Modal", () => {
  test("displays error details and copy error button", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#app", { state: "visible" });

    // Inject an error to trigger global error handler
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error("Testing the global error modal!");
      }, 0);
    });

    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();
    await expect(modal.getByRole("button", { name: "Copy Error" })).toBeVisible();
  });
});

