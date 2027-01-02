import { test, expect } from "@playwright/test";

test.describe("Global Layout", () => {
  test("the library's header is visible, with the menu", async ({ page }) => {
    await page.goto("/");
    const header = page.locator(".library-header");
    await expect(header).toBeVisible();
    await expect(header.locator(".ui-btn--menu")).toBeVisible();

    // The ruler along the bottom edge is decoration; the row with the menu is what stays slim.
    const rowBox = (await header.locator(".library-header-inner").boundingBox())!;
    // (The logo and its label, with the border that shows on hover.)
    expect(rowBox.height).toBeLessThanOrEqual(62);

    // Ensure the critical file input exists
    await expect(page.locator("#header-file-input")).toBeAttached();
  });

  test.describe("PWA Installation", () => {
    test("should show install button when beforeinstallprompt fires", async ({
      page,
    }) => {
      await page.goto("/");
      // Trigger the install prompt event manually to simulate browser behavior
      await page.evaluate(() => {
        const event = new Event("beforeinstallprompt") as any;
        event.prompt = () => Promise.resolve();
        event.userChoice = Promise.resolve({ outcome: "accepted" });
        window.dispatchEvent(event);
      });

      const installBtn = page.locator("#btn-install");
      await expect(installBtn).toBeVisible();
      await expect(installBtn).toContainText("Install");
    });

    test("should show Open button when already installed", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        window.localStorage.setItem("pwa-installed", "true");
        (navigator as any).getInstalledRelatedApps = () => Promise.resolve([{ id: "pattern-projector" }]);
      });
      await page.goto("/");

      const openBtn = page.locator("#btn-install");
      await expect(openBtn).toBeVisible();
      await expect(openBtn).toContainText("Open");
    });

    test("should switch to Open after successful installation", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        (navigator as any).getInstalledRelatedApps = () => Promise.resolve([{ id: "pattern-projector" }]);
      });
      await page.goto("/");
      await page.evaluate(() => {
        const event = new Event("beforeinstallprompt") as any;
        window.dispatchEvent(event);
      });

      await page.evaluate(() => {
        window.dispatchEvent(new Event("appinstalled"));
      });

      const openBtn = page.locator("#btn-install");
      await expect(openBtn).toContainText("Open");
    });

    test("should show instructions modal when Open is clicked on desktop", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        window.localStorage.setItem("pwa-installed", "true");
        (navigator as any).getInstalledRelatedApps = () => Promise.resolve([{ id: "pattern-projector" }]);
      });
      await page.goto("/");

      await page.locator("#btn-install").click();

      const modal = page.locator(".modal-content");
      await expect(modal).toBeVisible();
      await expect(modal).toContainText("App already installed");
    });
  });
});
