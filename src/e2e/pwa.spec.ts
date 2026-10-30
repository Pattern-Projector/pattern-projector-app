import { test, expect } from "@playwright/test";

test.describe("PWA Offline Support", () => {
  test("should load the app when offline", async ({ page, context }) => {
    // 1. Ensure a clean state (crucial for Playwright UI)
    await page.goto("/");
    await page.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const registration of registrations) {
        await registration.unregister();
      }
      const cacheKeys = await caches.keys();
      for (const key of cacheKeys) {
        await caches.delete(key);
      }
    });

    // 2. Initial load to register Service Worker and trigger asset fetching
    await page.goto("/");
    await expect(page.locator(".app-rail")).toBeVisible();

    // 3. Wait for Service Worker to be ready and controlling the page
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => {
          navigator.serviceWorker.addEventListener(
            "controllerchange",
            resolve,
            {
              once: true,
            },
          );
        });
      }
    });

    // 4. Reload once while online to allow the active Service Worker to cache the app's JS/CSS
    await page.reload({ waitUntil: "networkidle" });

    // 5. Ensure network is idle so the SW has finished background caching modules
    await page.waitForLoadState("networkidle");
    // Give the Service Worker a moment to finish writing assets to the disk cache
    await page.waitForTimeout(2000);

    // 6. Go offline
    await context.setOffline(true);

    // 7. Reload the page and verify it still works
    await page.reload({ waitUntil: "domcontentloaded" });
    // Verify the app renders its content by checking for the brand name
    await expect(page.locator(".app-rail")).toBeVisible();
    await expect(page.locator(".open-card .name")).toContainText("Open");
  });

  test("should show offline ready toast on first install", async ({ page }) => {
    await page.goto("/?test-toast=true");
    await page.evaluate(async () => {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const registration of registrations) {
        await registration.unregister();
      }
      const cacheKeys = await caches.keys();
      for (const key of cacheKeys) {
        await caches.delete(key);
      }
    });

    await page.goto("/?test-toast=true");
    
    const toast = page.locator("text=App is ready to be used offline.");
    await expect(toast).toBeVisible({ timeout: 15000 });
    
    await expect(page).toHaveScreenshot("pwa-offline-toast.png", { animations: "allow" });
  });
});
