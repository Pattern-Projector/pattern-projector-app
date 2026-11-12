import { test, expect } from "@playwright/test";

test.describe("Load View Integration", () => {
  test("should toggle the drag overlay when a file is dragged over", async ({
    page,
  }) => {
    await page.goto("/");
    await page.waitForSelector(".add-pattern-card");

    const overlay = page.locator(".drop-overlay");
    await expect(overlay).toHaveCSS("opacity", "0");

    // Simulate drag enter
    await page.dispatchEvent(".view-load", "dragenter");
    await expect(overlay).toHaveCSS("opacity", "1");

    // Simulate drag leave
    await page.dispatchEvent(".drop-overlay", "dragleave");
    await expect(overlay).toHaveCSS("opacity", "0");
  });

  test("should show empty state with add pattern card when storage is clear", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
      try {
        window.indexedDB.deleteDatabase("pattern-projector-db");
      } catch (e) {}
    });

    await page.goto("/");
    const addCard = page.locator(".add-pattern-card");
    await expect(addCard).toBeVisible();
    await expect(addCard).toContainText("Open a pattern");
    await expect(page.locator(".recent-card:not(.add-pattern-card)")).toHaveCount(0);
  });

  test("should show warning when IndexedDB is disabled", async ({ page }) => {
    // Simulate IndexedDB being disabled (e.g. Firefox private browsing)
    await page.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", {
        get: () => ({
          open: () => {
            throw new DOMException("A mutation operation was attempted on a database that did not allow mutations.", "InvalidStateError");
          }
        })
      });
    });

    await page.goto("/");
    
    // Wait for warning to be visible
    const warning = page.getByText("Your calibration and settings cannot be saved");
    await expect(warning).toBeVisible();
  });

  test("should render add pattern card properly on mobile screens", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    
    const addCard = page.locator(".add-pattern-card");
    await expect(addCard).toBeVisible();
    const box = await addCard.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.width).toBeLessThanOrEqual(375);
    }
  });

});

