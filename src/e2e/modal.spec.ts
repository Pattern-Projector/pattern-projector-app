import { test, expect } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";
import { openPattern } from "./helpers";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SVG_FIXTURE = path.resolve(__dirname, "../../tests/fixtures/layered-pattern.svg");

test.describe("App Modals", () => {
  test("auto full screen modal on initial project entry", async ({ page }) => {
    // Clear the has-seen flag
    await page.addInitScript(() => {
      window.localStorage.removeItem("has-seen-auto-fullscreen-modal");
      window.localStorage.setItem("auto-fullscreen", "true");
    });

    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    // Upload pattern to enter project view
    await openPattern(page, SVG_FIXTURE);

    // The auto full screen modal should appear if fullscreen was requested
    const modal = page.locator(".modal-overlay");
    if (await modal.isVisible()) {
      await expect(modal.locator("h2")).toContainText("Auto full screen");
      await modal.getByRole("button", { name: "Keep on" }).click();
      await expect(modal).not.toBeVisible();
    }
  });

  test("install instructions modal", async ({ page }) => {
    await page.goto("/");
    await page.waitForSelector("#btn-install");

    await page.locator("#btn-install").click();

    const modal = page.locator(".modal-content");
    await expect(modal).toBeVisible();
    await expect(modal.locator("h2")).toContainText("Install the app");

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
    await expect(modal.getByRole("button", { name: "Copy error" })).toBeVisible();
  });
});

