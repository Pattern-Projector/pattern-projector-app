import { test, expect } from "@playwright/test";
import path from "path";

test.describe("App Modals", () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', msg => console.log(`[Browser] ${msg.text()}`));
    await page.addInitScript(() => {
      window.localStorage.setItem("has-seen-auto-fullscreen-modal", "true");
    });
    await page.goto("/");
    await page.waitForSelector("#app", { state: "visible" });
    await page.waitForTimeout(500); // let UI settle
  });

  test("confirm modal snapshot (Delete Recent Pattern)", async ({ page }) => {
    // 1. Upload a file to generate a recent pattern card
    await page.locator('#header-file-input').setInputFiles(path.join(import.meta.dirname, '../../tests/fixtures/1inch-grid-pattern.pdf'));
    
    // Wait for the active card to appear
    await page.waitForSelector('.recent-card.active-card');
    
    // Click the delete button on the recent pattern card
    await page.locator('.btn-delete-card').first().click();
    
    // Take snapshot
    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();
    await expect(page).toHaveScreenshot("modal-app-confirm.png");
  });

  test("auto full screen modal snapshot (Project View Calibration)", async ({ page }) => {
    // Override local storage for just this test to ensure the modal shows up
    await page.evaluate(() => {
      window.localStorage.removeItem("has-seen-auto-fullscreen-modal");
    });

    // 1. Upload a file
    await page.locator('#header-file-input').setInputFiles(path.join(import.meta.dirname, '../../tests/fixtures/1inch-grid-pattern.pdf'));
    
    // Wait for active card
    await page.waitForSelector('.recent-card.active-card');

    await page.getByRole('button', { name: 'Start Projecting' }).click();
    
    // Wait for modal
    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();
    await expect(page).toHaveScreenshot("modal-app-auto-fullscreen.png");
  });

  test("one page modal snapshot (Projecting Multi-Page PDF)", async ({ page }) => {
    // 1. Upload a multi-page file
    await page.locator('#header-file-input').setInputFiles(path.join(import.meta.dirname, '../../tests/fixtures/multipage-grid-pattern.pdf'));
    
    // Wait for active card
    await page.waitForSelector('.recent-card.active-card');

    // Click "Start Projecting" to go to project view
    await page.getByRole('button', { name: 'Start Projecting' }).click();
    // Wait for the PDF to be fully parsed and rendered into SVG
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });

    // Click "Project" in the toolbar
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    
    // Wait for modal
    
    // Wait for modal
    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();
    await expect(page).toHaveScreenshot("modal-app-one-page.png");
  });

  const exportTestCases = [
    { name: "Prep View", file: "1inch-grid-pattern.pdf", homeBtn: "Prep Pattern", exportBtn: () => 'button[title="Export"]' },
    { name: "Arrange View", file: "1inch-grid-pattern.pdf", homeBtn: "Arrange Pieces", exportBtn: () => 'button[title="Export"]' },
    { name: "Project View", file: "1inch-grid-pattern.pdf", homeBtn: "Start Projecting", exportBtn: () => 'button[title="Export"]', projectBtn: "Project" },
    { name: "Trace View", file: "1inch-grid-pattern.pdf", homeBtn: "Trace Lines", exportBtn: () => 'button[title="Export"]' },
    { name: "Alter View", file: "1inch-grid-pattern.svg", homeBtn: "Alter Pieces", exportBtn: () => 'button[title="Export"]' },
  ];

  for (const { name, file, homeBtn, exportBtn, projectBtn } of exportTestCases) {
    for (const format of ["SVG", "PDF"]) {
      test(`loaded after export snapshot (${name} - ${format})`, async ({ page }) => {
        // 1. Upload a file
        await page.locator('#header-file-input').setInputFiles(path.join(import.meta.dirname, '../../tests/fixtures/', file));
        await page.waitForSelector('.recent-card.active-card');

        // Go to view
        await page.getByRole('button', { name: homeBtn }).click();
        await page.waitForTimeout(500);

        if (projectBtn) {
          await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
          await page.getByRole('button', { name: projectBtn, exact: true }).click();
          await page.waitForTimeout(500);
          await page.mouse.move(100, 100);
        }

        // Click the Export button
        const btnSelector = exportBtn();
        const count = await page.locator(btnSelector).count();
        await page.locator(btnSelector).nth(count - 1).click();
        
        const modal = page.locator(".modal-overlay");
        await expect(modal).toBeVisible();

        // Check "Load after export"
        const loadCheckbox = modal.getByText('Load after export');
        const checkboxInput = loadCheckbox.locator('input[type="checkbox"]');
        if (!(await checkboxInput.isChecked())) {
          await loadCheckbox.click();
        }

        // Switch format if needed
        if (format === "PDF") {
          if (await modal.locator('.dropdown-trigger').isVisible()) {
            await modal.locator('.dropdown-trigger').click();
            await page.locator('.dropdown-item', { hasText: 'PDF' }).click();
          }
        }

        // Confirm export and wait for download
        const downloadPromise = page.waitForEvent('download');
        await modal.getByRole('button', { name: 'Export', exact: true }).click();
        await downloadPromise;
        
        await expect(modal).not.toBeVisible();
        
        // Wait for the new file to render in the view
        await page.waitForTimeout(1000);

        await expect(page).toHaveScreenshot(`loaded-after-export-${name.replace(" ", "-").toLowerCase()}-${format.toLowerCase()}.png`);
      });
    }
  }

  test("install instructions snapshot (Header)", async ({ page }) => {
    // 1. By default, Playwright is Chrome desktop but we didn't dispatch beforeinstallprompt,
    // so the app thinks it's installable but we have to do it manually.
    // Click "Install App" in header
    await page.getByRole('button', { name: 'Install App' }).click();
    
    // Take snapshot
    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();
    await expect(page).toHaveScreenshot("modal-app-install-instructions.png");
  });

  test("install instructions snapshot - unsupported browser (Header)", async ({ page }) => {
    // Mock user agent to Firefox
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:130.0) Gecko/20100101 Firefox/130.0',
      });
    });
    // Reload to apply init script
    await page.goto("/");
    await page.waitForSelector("#app", { state: "visible" });
    
    await page.getByRole('button', { name: 'Install App' }).click();
    
    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();
    await expect(page).toHaveScreenshot("modal-app-unsupported-browser.png");
  });
});

test.describe("Global Error Modal", () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', msg => console.log(`[Browser] ${msg.text()}`));
    await page.goto("/");
    await page.waitForSelector("#app", { state: "visible" });
    await page.waitForTimeout(500); // let UI settle
  });

  test("global error modal snapshot", async ({ page }) => {
    // Inject a global error
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error("Testing the global error modal! This is a mock error for screenshot testing.");
      }, 0);
    });

    // Wait for modal
    const modal = page.locator(".modal-overlay");
    await expect(modal).toBeVisible();

    // The copy button should be visible in the textarea
    await expect(modal.getByRole('button', { name: 'Copy Error' })).toBeVisible();
    await expect(page).toHaveScreenshot("modal-app-global-error.png", { maxDiffPixelRatio: 0.05 });
  });
});
