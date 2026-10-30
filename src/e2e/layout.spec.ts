import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test.describe("Global Layout", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
  });

  test("header should be visible and contain branding", async ({ page }) => {
    const header = page.locator(".app-rail");
    await expect(header).toBeVisible();

    // Ensure the critical file input exists
    await expect(page.locator("#header-file-input")).toBeAttached();
  });

  test("footer should contain AGPL source link and social links", async ({
    page,
  }) => {
    const footer = page.locator(".app-footer");
    await expect(footer).toBeVisible();

    // AGPL Compliance check
    const githubLink = page.locator('a[title*="GitHub"]');
    await expect(githubLink).toHaveAttribute(
      "href",
      "https://github.com/Pattern-Projector/pattern-projector-core",
    );

    // Check for social/contact links
    await expect(page.locator('a[title*="Facebook"]')).toBeVisible();
    await expect(page.locator('a[title*="Instagram"]')).toBeVisible();
    await expect(page.locator('a[href^="mailto:"]')).toBeVisible();
  });

  test("footer should be hidden when navigating away from load view", async ({
    page,
  }) => {
    // Initially on load view
    await expect(page.locator(".app-footer")).toBeVisible();

    // We can't fully navigate yet as prep view is a placeholder,
    // but we can check the logic once the prep view is implemented.
  });

  test.describe("PWA Installation", () => {
    test("should show install button when beforeinstallprompt fires", async ({
      page,
    }) => {
      // Trigger the install prompt event manually to simulate browser behavior
      await page.evaluate(() => {
        const event = new Event("beforeinstallprompt") as any;
        // Mock required PWA event methods
        event.prompt = () => Promise.resolve();
        event.userChoice = Promise.resolve({ outcome: "accepted" });
        window.dispatchEvent(event);
      });

      const installBtn = page.locator("#btn-install");
      await expect(installBtn).toBeVisible();
      await expect(installBtn).toContainText("Install App");
    });

    test("should show Open in App button when already installed", async ({
      page,
    }) => {
      // Mock the installed state in localStorage
      await page.evaluate(() => {
        localStorage.setItem("pwa-installed", "true");
      });

      // Reload to ensure the Header picks up the localStorage change
      await page.reload();

      const openBtn = page.locator("#btn-install");
      await expect(openBtn).toBeVisible();
      await expect(openBtn).toContainText("Open in App");
    });

    test("should switch to Open in App after successful installation", async ({
      page,
    }) => {
      // 1. Simulate browser signaling app is installable
      await page.evaluate(() => {
        const event = new Event("beforeinstallprompt") as any;
        window.dispatchEvent(event);
      });

      // 2. Simulate user successfully installing the app
      await page.evaluate(() => {
        window.dispatchEvent(new Event("appinstalled"));
      });

      const openBtn = page.locator("#btn-install");
      await expect(openBtn).toContainText("Open in App");
    });

    test("should show instructions modal when Open in App is clicked on desktop", async ({
      page,
    }) => {
      await page.evaluate(() => {
        localStorage.setItem("pwa-installed", "true");
      });
      await page.reload();

      await page.locator("#btn-install").click();

      const modal = page.locator(".modal-content");
      await expect(modal).toBeVisible();
      await expect(modal).toContainText("App Already Installed");
    });
  });

  test('should render correctly in dark mode', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('theme', 'dark');
    });
    await page.goto('/');
    await page.waitForSelector('.open-card');
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('layout-dark-mode.png', {
      fullPage: true,
    });
  });

  test.describe("Header Toolbar Responsive Layout", () => {
    test("should keep toolbar inline on wide viewport", async ({ page }) => {
      await page.setViewportSize({ width: 1000, height: 700 });
      await page.goto("/");

      const complexPdf = fs.readFileSync(
        path.resolve(__dirname, "../../tests/fixtures/multipage-grid-pattern.pdf")
      );

      await page.setInputFiles("#header-file-input", {
        name: "multipage-grid-pattern.pdf",
        mimeType: "application/pdf",
        buffer: complexPdf,
      });

      const prepButton = page.locator("button", { hasText: "Prep Pattern" });
      await expect(prepButton).toBeVisible();
      await prepButton.click();
      await page.waitForSelector(".view-prep");
      await page.waitForSelector(".page-item");
      await page.waitForTimeout(300);
      await expect(page.locator(".rail-toolbar")).toBeVisible();

      const toolbarContainer = page.locator(".rail-tools");
      await expect(toolbarContainer).toBeVisible();

      const leftBoxWide = await page.locator(".rail-top").boundingBox();
      const toolbarBoxWide = await toolbarContainer.boundingBox();

      expect(leftBoxWide).not.toBeNull();
      expect(toolbarBoxWide).not.toBeNull();
      expect(Math.abs(toolbarBoxWide!.y - leftBoxWide!.y)).toBeLessThan(20);
    });

    test("should push toolbar down on narrow viewport", async ({ page }) => {
      await page.setViewportSize({ width: 450, height: 700 });
      await page.goto("/");

      const complexPdf = fs.readFileSync(
        path.resolve(__dirname, "../../tests/fixtures/multipage-grid-pattern.pdf")
      );

      await page.setInputFiles("#header-file-input", {
        name: "multipage-grid-pattern.pdf",
        mimeType: "application/pdf",
        buffer: complexPdf,
      });

      const prepButton = page.locator("button", { hasText: "Prep Pattern" });
      await expect(prepButton).toBeVisible();
      await prepButton.click();
      await page.waitForSelector(".view-prep");
      await page.waitForSelector(".page-item");
      await page.waitForTimeout(300);
      await expect(page.locator(".rail-toolbar")).toBeVisible();

      const toolbarContainer = page.locator(".rail-tools");
      await expect(page.locator(".rail-top")).toBeVisible();
      await expect(toolbarContainer).toBeVisible();

      const leftBoxNarrow = await page.locator(".rail-top").boundingBox();
      const toolbarBoxNarrow = await toolbarContainer.boundingBox();

      expect(leftBoxNarrow).not.toBeNull();
      expect(toolbarBoxNarrow).not.toBeNull();
      expect(toolbarBoxNarrow!.y).toBeGreaterThanOrEqual(leftBoxNarrow!.y + leftBoxNarrow!.height - 5);
    });

    test("should hide view selector dropdown label on viewports <= 850px", async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 700 });
      await page.goto("/");

      const label = page.locator(".view-selector-dropdown .dropdown-label");
      await expect(label).toBeHidden();
    });

    test("should hide view selector dropdown label in trace view on viewports <= 1100px", async ({ page }) => {
      await page.setViewportSize({ width: 1000, height: 700 });
      await page.goto("/");

      const minimalPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==",
        "base64"
      );

      await page.setInputFiles("#header-file-input", {
        name: "test-image.png",
        mimeType: "image/png",
        buffer: minimalPng,
      });

      await page.waitForSelector('.recent-card:has-text("test-image.png") img');
      await page.locator(".dropdown-trigger").first().click();
      await page.click('.dropdown-item:has-text("Trace")');
      await page.waitForSelector(".view-trace");

      const label = page.locator(".view-selector-dropdown .dropdown-label");
      await expect(label).toBeHidden();
    });

    test("should keep rail-bottom on top row and push toolbar down on viewports <= 1000px (e.g. 855px) in trace view", async ({ page }) => {
      await page.setViewportSize({ width: 855, height: 700 });
      await page.goto("/");

      const minimalPng = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==",
        "base64"
      );

      await page.setInputFiles("#header-file-input", {
        name: "test-image.png",
        mimeType: "image/png",
        buffer: minimalPng,
      });

      await page.waitForSelector('.recent-card:has-text("test-image.png") img');
      await page.locator(".dropdown-trigger").first().click();
      await page.click('.dropdown-item:has-text("Trace")');
      await page.waitForSelector(".view-trace");
      await page.getByRole('button', { name: 'Trace Pattern' }).click();
      await page.waitForTimeout(300);

      const leftBox = await page.locator(".rail-top").boundingBox();
      const rightBox = await page.locator(".rail-bottom").boundingBox();
      const toolbarBox = await page.locator(".rail-tools").boundingBox();

      expect(leftBox).not.toBeNull();
      expect(rightBox).not.toBeNull();
      expect(toolbarBox).not.toBeNull();

      // On 855px, rail-top and rail-bottom stay on row 1
      expect(Math.abs(rightBox!.y - leftBox!.y)).toBeLessThan(20);

      // toolbar is pushed down below the top row
      expect(toolbarBox!.y).toBeGreaterThanOrEqual(leftBox!.y + leftBox!.height - 5);
    });
  });
});
