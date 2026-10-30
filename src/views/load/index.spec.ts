import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test.describe("Load View Integration", () => {
  test("should show action buttons after a PDF is uploaded", async ({
    page,
  }) => {
    await page.goto("/");

    // 1. Mock the file upload with the complex PDF fixture
    const complexPdf = fs.readFileSync(
      path.resolve(__dirname, "../../../tests/fixtures/multipage-grid-pattern.pdf")
    );

    await page.setInputFiles("#header-file-input", {
      name: "multipage-grid-pattern.pdf",
      mimeType: "application/pdf",
      buffer: complexPdf,
    });

    // 2. Verify the UI updated to show the "Selected" section
    const actionHeader = page.locator(".name-area .name").filter({ hasText: "multipage-grid-pattern.pdf" });
    await expect(actionHeader).toBeVisible();

    // 3. Verify the correct buttons for a PDF appear
    const prepButton = page.locator('button', { hasText: 'Prep Pattern' });
    await expect(prepButton).toBeVisible();

    // 4. Verify thumbnail is generated
    const thumbnailImg = page.locator(".thumbnail img");
    await expect(thumbnailImg).toBeVisible({ timeout: 10000 });

    // 5. Visual Snapshot
    await page.waitForTimeout(500); // Allow render to settle
    await expect(page).toHaveScreenshot("after-upload-actions.png", {
      fullPage: true,
    });

    // 6. Verify View Selector is enabled
    const trigger = page.locator(".dropdown-trigger").filter({ hasText: "Home" });
    await trigger.click();
    
    const menu = page.locator(".dropdown-menu");
    await expect(menu).toBeVisible();

    const prepOption = page.locator(".dropdown-item", { hasText: "Prep" });
    await expect(prepOption).not.toHaveClass(/disabled/);

    await page.waitForTimeout(100);
    await expect(page).toHaveScreenshot("view-selector-enabled.png", {
      fullPage: true,
    });
  });

  test("should show action buttons after an SVG is uploaded", async ({
    page,
  }) => {
    await page.goto("/");

    const complexSvg = fs.readFileSync(
      path.resolve(__dirname, "../../../tests/fixtures/layered-pattern.svg")
    );

    await page.setInputFiles("#header-file-input", {
      name: "layered-pattern.svg",
      mimeType: "image/svg+xml",
      buffer: complexSvg,
    });

    const actionHeader = page.locator(".name-area .name").filter({ hasText: "layered-pattern.svg" });
    await expect(actionHeader).toBeVisible();

    const prepButton = page.locator('button', { hasText: 'Prep Pattern' });
    await expect(prepButton).toBeVisible();

    const thumbnailImg = page.locator(".thumbnail img");
    await expect(thumbnailImg).toBeVisible({ timeout: 10000 });

    await page.waitForTimeout(500); // Allow render to settle
    await expect(page).toHaveScreenshot("after-svg-upload-actions.png", {
      fullPage: true,
    });

    // Verify View Selector is enabled
    const trigger = page.locator(".dropdown-trigger").filter({ hasText: "Home" });
    await trigger.click();
    
    const menu = page.locator(".dropdown-menu");
    await expect(menu).toBeVisible();

    const prepOption = page.locator(".dropdown-item", { hasText: "Prep" });
    await expect(prepOption).not.toHaveClass(/disabled/);

    const alterOption = page.locator(".dropdown-item", { hasText: "Alter" });
    await expect(alterOption).not.toHaveClass(/disabled/);

    await page.waitForTimeout(100);
    await expect(page).toHaveScreenshot("svg-view-selector-enabled.png", {
      fullPage: true,
    });
  });

  test("should show action buttons after an image is uploaded", async ({
    page,
  }) => {
    await page.goto("/");

    const minimalPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==",
      "base64"
    );

    await page.setInputFiles("#header-file-input", {
      name: "test.png",
      mimeType: "image/png",
      buffer: minimalPng,
    });

    const actionHeader = page.locator(".name-area .name").filter({ hasText: "test.png" });
    await expect(actionHeader).toBeVisible();

    const traceButton = page.locator('button', { hasText: 'Trace Lines' });
    await expect(traceButton).toBeVisible();

    const prepButton = page.locator('button', { hasText: 'Prep Pattern' });
    await expect(prepButton).not.toBeVisible();

    const alterButton = page.locator('button', { hasText: 'Alter Pieces' });
    await expect(alterButton).not.toBeVisible();

    await page.waitForTimeout(500); // Allow render to settle
    await expect(page).toHaveScreenshot("after-image-upload-actions.png", {
      fullPage: true,
    });

    // Verify View Selector is enabled for Trace and disabled for Prep and Alter
    const trigger = page.locator(".dropdown-trigger").filter({ hasText: "Home" });
    await trigger.click();
    
    const menu = page.locator(".dropdown-menu");
    await expect(menu).toBeVisible();

    const traceOption = page.locator(".dropdown-item", { hasText: "Trace" });
    await expect(traceOption).not.toHaveClass(/disabled/);

    const prepOption = page.locator(".dropdown-item", { hasText: "Prep" });
    await expect(prepOption).toHaveClass(/disabled/);

    const alterOption = page.locator(".dropdown-item", { hasText: "Alter" });
    await expect(alterOption).toHaveClass(/disabled/);

    await page.waitForTimeout(100);
    await expect(page).toHaveScreenshot("image-view-selector-enabled.png", {
      fullPage: true,
    });
  });

  test("should toggle the drag overlay when a file is dragged over", async ({
    page,
  }) => {
    await page.goto("/");

    const overlay = page.locator(".drop-overlay");
    await expect(overlay).toHaveCSS("opacity", "0");

    // Simulate drag enter
    await page.dispatchEvent(".view-load", "dragenter");
    await expect(overlay).toHaveCSS("opacity", "1");

    // Simulate drag leave
    await page.dispatchEvent(".drop-overlay", "dragleave");
    await expect(overlay).toHaveCSS("opacity", "0");
  });

  test('should navigate to prep view and return via back button', async ({
    page,
  }) => {
    await page.goto("/");

    // 1. Upload a minimal PDF to make the Prep button appear
    const minimalPdf = Buffer.from(
      "%PDF-1.1\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R >> endobj\n4 0 obj << /Length 1 >> stream\n endstream\nendobj\nxref\n0 5\n0000000000 65535 f\ntrailer << /Size 5 /Root 1 0 R >>\nstartxref\n190\n%%EOF",
    );
    await page.setInputFiles("#header-file-input", {
      name: "test.pdf",
      mimeType: "application/pdf",
      buffer: minimalPdf,
    });

    // 2. Click the UI button to transition to 'prep' view
    const prepButton = page.locator('button', { hasText: 'Prep Pattern' });
    await expect(prepButton).toBeVisible();
    await prepButton.click();

    // 3. Verify navigation worked
    await expect(page.locator(".view-prep")).toBeVisible();

    // 4. Test the browser's back button
    await page.goBack();
    await expect(page.locator(".open-card .name")).toContainText("Open");
  });

  test('should show empty state with no recent files', async ({ page }) => {
    // Clear all storage to ensure empty state
    await page.addInitScript(() => {
      window.localStorage.clear();
      const deleteReq = window.indexedDB.deleteDatabase('pattern-projector-db');
    });

    await page.goto('/');
    await page.waitForSelector('.open-card');
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('load-view-empty-state.png', {
      fullPage: true,
    });
  });

  test('should show warning when IndexedDB is disabled', async ({ page }) => {
    // Simulate IndexedDB being disabled (e.g. Firefox private browsing)
    await page.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', {
        get: () => ({
          open: () => {
            throw new DOMException("A mutation operation was attempted on a database that did not allow mutations.", "InvalidStateError");
          }
        })
      });
    });

    await page.goto('/');
    
    // Wait for warning to be visible
    const warning = page.getByText("Your calibration and settings cannot be saved");
    await expect(warning).toBeVisible();

    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('load-view-idb-disabled.png', {
      fullPage: true,
    });
  });

  test('should show mobile layout on smaller screens', async ({ page }) => {
    // Set viewport to a common mobile size (e.g., width < 480px to trigger the container query)
    await page.setViewportSize({ width: 375, height: 667 });

    await page.goto('/');
    
    // Wait for the main UI to render
    await page.waitForSelector('.open-card');
    await page.waitForTimeout(500);

    // fullPage: true can cause Playwright to expand the viewport width if there's *any*
    // horizontal overflow on the page, which defeats the container query.
    // Force the body to stay at 375px so the snapshot captures the true mobile layout.
    await page.addStyleTag({ content: 'body, html, #app { max-width: 375px !important; overflow-x: hidden !important; }' });

    // Verify footer and main layout using the mobile screenshot
    await expect(page).toHaveScreenshot('load-view-mobile.png', {
      fullPage: true,
    });
  });

  test('should preserve scroll position when selecting a pattern to load', async ({ page }) => {
    page.on('console', msg => console.log('[BROWSER]', msg.text()));
    await page.goto('/');
    await page.setViewportSize({ width: 800, height: 400 });

    for (let i = 1; i <= 6; i++) {
      const minimalSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><text y="20">Pattern ${i}</text></svg>`;
      await page.setInputFiles('#header-file-input', {
        name: `pattern-${i}.svg`,
        mimeType: 'image/svg+xml',
        buffer: Buffer.from(minimalSvg),
      });
      await page.waitForSelector(`.recent-card:has-text("pattern-${i}.svg")`);
    }

    await page.waitForTimeout(500);

    await page.evaluate(() => {
      const container = document.querySelector('.view-load');
      if (container) {
        container.scrollTop = 200;
      }
    });

    const scrollBefore = await page.evaluate(() => document.querySelector('.view-load')?.scrollTop || 0);
    expect(scrollBefore).toBeGreaterThan(50);

    await page.locator('.recent-card:has-text("pattern-2.svg")').dispatchEvent('click');
    await page.waitForTimeout(300);

    const scrollAfter = await page.evaluate(() => document.querySelector('.view-load')?.scrollTop || 0);
    expect(scrollAfter).toBe(scrollBefore);
  });

  test('should sit at bottom of page when empty and be pushed below patterns when they fill the screen', async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 500 });
    await page.goto('/');

    const footer = page.locator('.app-footer');
    await expect(footer).toBeVisible();

    // When empty, footer sits at bottom of viewport
    const emptyFooterBox = await footer.boundingBox();
    expect(emptyFooterBox).not.toBeNull();
    if (emptyFooterBox) {
      expect(emptyFooterBox.y + emptyFooterBox.height).toBeCloseTo(500, -1);
    }

    // Upload patterns to fill and overflow the screen
    for (let i = 1; i <= 6; i++) {
      const minimalSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><text y="20">Pattern ${i}</text></svg>`;
      await page.setInputFiles('#header-file-input', {
        name: `pattern-overflow-${i}.svg`,
        mimeType: 'image/svg+xml',
        buffer: Buffer.from(minimalSvg),
      });
      await page.waitForSelector(`.recent-card:has-text("pattern-overflow-${i}.svg")`);
    }

    // At top of scroll, footer should be pushed down beyond initial viewport
    const initialScrollTop = await page.evaluate(() => document.querySelector('.view-load')?.scrollTop || 0);
    expect(initialScrollTop).toBe(0);
    await expect(footer).not.toBeInViewport();

    // Scroll to the bottom of the view
    await page.evaluate(() => {
      const container = document.querySelector('.view-load');
      if (container) {
        container.scrollTop = container.scrollHeight;
      }
    });

    // After scrolling down, footer should be visible and positioned below the patterns grid
    await expect(footer).toBeInViewport();
    const gridBox = await page.locator('.recent-grid').boundingBox();
    const scrolledFooterBox = await footer.boundingBox();
    expect(scrolledFooterBox).not.toBeNull();
    expect(gridBox).not.toBeNull();
    if (scrolledFooterBox && gridBox) {
      expect(scrolledFooterBox.y).toBeGreaterThanOrEqual(gridBox.y + gridBox.height - 1);
    }
  });
});


test.describe("Show Button Labels Mode", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem("show-button-labels", "true");
      window.localStorage.setItem("project-settings", JSON.stringify({
        calibrationMode: "custom_grid",
        width: 12,
        height: 6,
        unit: "in",
        points: [
          { x: 200, y: 200 },
          { x: 1100, y: 100 },
          { x: 1100, y: 600 },
          { x: 100, y: 600 }
        ]
      }));
    });
  });

  test("Load View with button labels", async ({ page }) => {
      await page.goto("/");
      await page.waitForSelector(".open-card");
  
      const fileChooserPromise = page.waitForEvent("filechooser");
      await page.click(".open-card");
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles("tests/fixtures/1inch-grid-pattern.pdf");
  
      await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.pdf")');
      await page.waitForTimeout(500);
  
      await expect(page).toHaveScreenshot("button-labels-load-view.png", {
        fullPage: true,
      });
    });
});
