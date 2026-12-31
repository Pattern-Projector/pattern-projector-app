import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import { openPattern } from "./helpers";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SVG_FIXTURE = path.resolve(__dirname, '../../tests/fixtures/layered-pattern.svg');
const PDF_FIXTURE = path.resolve(__dirname, '../../tests/fixtures/multipage-grid-pattern.pdf');

const DEFAULT_CALIBRATION = {
  calibrationMode: 'custom_grid',
  width: 12,
  height: 6,
  unit: 'in',
  points: [
    { x: 200, y: 200 },
    { x: 1100, y: 100 },
    { x: 1100, y: 600 },
    { x: 100, y: 600 },
  ],
};

const MOBILE_CALIBRATION = {
  calibrationMode: 'custom_grid',
  width: 8,
  height: 10,
  unit: 'in',
  points: [
    { x: 50, y: 120 },
    { x: 325, y: 120 },
    { x: 325, y: 550 },
    { x: 50, y: 550 },
  ],
};

async function disableAnimations(page: Page) {
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        transition-duration: 0s !important;
        transition-delay: 0s !important;
        animation-duration: 0s !important;
        animation-delay: 0s !important;
      }
    `,
  });
}

async function setupPage(
  page: Page,
  theme: 'dark' | 'light' = 'dark',
  calibration = DEFAULT_CALIBRATION
) {
  await page.addInitScript(
    ({ theme, calibration }) => {
      window.localStorage.setItem('theme', theme);
      window.localStorage.setItem('project-settings', JSON.stringify(calibration));
      window.localStorage.setItem('has-seen-auto-fullscreen-modal', 'true');
      window.localStorage.setItem('extend-prompt-off', 'true');
    },
    { theme, calibration }
  );
}

/** Save and project. The corners set above don't say which window they were set in, so it asks to check them first. */
async function saveAndProject(page: Page) {
  await page.locator('.btn-save-project-calibrate').click();
  await page.getByRole('button', { name: 'Save anyway' }).click();
  await page.waitForSelector('.project-workspace.webgl-ready');
}

test.describe('Full App Visual Screenshot Suite', () => {
  test('load view empty - dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'dark');
    await page.addInitScript(() => {
      window.localStorage.clear();
      window.localStorage.setItem('theme', 'dark');
      window.localStorage.setItem('has-seen-auto-fullscreen-modal', 'true');
      window.localStorage.setItem('extend-prompt-off', 'true');
      try {
        window.indexedDB.deleteDatabase('pattern-projector-db');
      } catch (e) {}
    });

    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');
    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('load-view-empty-dark.png', {
      fullPage: true,
    });
  });

  test('load view recent files - light mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'light');
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    // Upload a pattern to populate recent files
    await openPattern(page, SVG_FIXTURE);

    // Back to the library with the menu's Patterns
    await page.locator('.app-rail .ui-btn--menu').click();
    await page.locator('.sidebar-overlay .btn-nav-patterns').click();
    await page.waitForSelector('.recent-grid');
    await page.waitForSelector('.recent-card:not(.add-pattern-card)');

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('load-view-recent-light.png', {
      fullPage: true,
    });
  });

  test('calibration grid - dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'dark');
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    await openPattern(page, SVG_FIXTURE);
    await page.waitForSelector('.btn-save-project-calibrate');
    await expect(page.locator('.btn-save-project-calibrate')).toBeVisible();

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('calibrate-grid-dark.png', {
      fullPage: true,
    });
  });

  test('calibration grid - light mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'light');
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    await openPattern(page, SVG_FIXTURE);
    await page.waitForSelector('.btn-save-project-calibrate');
    await expect(page.locator('.btn-save-project-calibrate')).toBeVisible();

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('calibrate-grid-light.png', {
      fullPage: true,
    });
  });

  test('projection mode - dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'dark');
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    await openPattern(page, SVG_FIXTURE);
    await page.waitForSelector('.btn-save-project-calibrate');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });

    // Click Save and project button to enter projection mode
    await saveAndProject(page);
    await page.waitForFunction(() => {
      const loader = document.querySelector('.full-page-loader') as HTMLElement | null;
      return !loader || loader.style.display === 'none';
    });
    await page.waitForTimeout(500);

    // Keep controls active by hovering near the top
    await page.mouse.move(100, 100);

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('project-projection-dark.png', {
      fullPage: true,
    });
  });

  test('projection guideline tool overlay - dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'dark');
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    await openPattern(page, SVG_FIXTURE);
    await page.waitForSelector('.btn-save-project-calibrate');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await saveAndProject(page);
    await page.waitForFunction(() => {
      const loader = document.querySelector('.full-page-loader') as HTMLElement | null;
      return !loader || loader.style.display === 'none';
    });

    // Activate guideline tool
    await page.locator('.btn-guideline').click();
    await page.waitForTimeout(300);

    // Drag on canvas to draw a guideline line with loupe active
    const ws = page.locator('.project-workspace');
    const box = await ws.boundingBox();
    if (box) {
      const startX = box.x + box.width / 2;
      const startY = box.y + box.height / 2;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(startX + 180, startY + 120, { steps: 5 });
    }

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('project-guideline-overlay-dark.png', {
      fullPage: true,
    });

    await page.mouse.up();
  });

  test('pdf import view - dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'dark');
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    // Upload multipage PDF fixture
    await page.setInputFiles('#header-file-input', PDF_FIXTURE);
    await page.waitForSelector('.view-import');
    await page.waitForSelector('.page-item');
    await expect(page.locator('.page-item svg text:has-text("Loading…")')).toHaveCount(0, { timeout: 15000 });

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('import-view-pdf-dark.png', {
      fullPage: true,
    });
  });

  test('sidebar multi-drawer - desktop dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setupPage(page, 'dark');
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    // Open the menu from the library's Settings button
    await page.locator('.library-header .ui-btn--menu').click();
    await page.waitForSelector('.sidebar-overlay');
    await page.waitForSelector('.sidebar-main');

    // Open About to show the secondary drawer beside the first
    await page.locator('.sidebar-main .menu-item:has-text("About")').click();
    await page.waitForSelector('.sidebar-secondary');

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('sidebar-multi-drawer-dark.png', {
      fullPage: true,
      // The date the app was built.
      mask: [page.locator('.about-updated')],
    });
  });

  test('mobile layout - dark mode', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await setupPage(page, 'dark', MOBILE_CALIBRATION);
    await page.goto('/');
    await page.waitForSelector('.add-pattern-card');

    await openPattern(page, SVG_FIXTURE);
    await page.waitForSelector('.btn-save-project-calibrate');

    await page.addStyleTag({
      content: 'body, html, #app { max-width: 375px !important; overflow-x: hidden !important; }',
    });

    await disableAnimations(page);
    await page.waitForTimeout(300);

    await expect(page).toHaveScreenshot('mobile-layout-dark.png', {
      fullPage: true,
    });
  });
});
