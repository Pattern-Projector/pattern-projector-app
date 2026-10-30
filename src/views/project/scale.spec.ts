import { test, expect } from '@playwright/test';

test.describe('Project View - Scale Accuracy', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('project-settings', JSON.stringify({
        calibrationMode: "custom_grid",
        width: 1,
        height: 1,
        unit: "in",
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
          { x: 0, y: 100 }
        ],
        zoom: 1,
        panX: 0,
        panY: 0,
        showGrid: true
      }));
    });
  });

  test('should accurately scale a native SVG pattern', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/30in-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("30in-pattern.svg")');
    await page.click('.recent-card:has-text("30in-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    await page.waitForSelector('.view-project');
    
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await page.waitForSelector('.pattern-layer svg.pattern-page');
    await page.waitForTimeout(500);

    const bbox = await page.locator('.pattern-layer:not(.magnifier-content) svg.pattern-page').boundingBox();
    expect(bbox).not.toBeNull();
    if (bbox) {
      expect(bbox.width).toBeCloseTo(3000, 0);
      expect(bbox.height).toBeCloseTo(2000, 0);
    }
    await page.screenshot({ path: 'test-results/native-svg-scale.png', fullPage: true });
  });

  test('should accurately scale a MuPDF-converted SVG pattern', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/30in-pattern-from-pdf.svg');
    await page.waitForSelector('.recent-card:has-text("30in-pattern-from-pdf.svg")');
    await page.click('.recent-card:has-text("30in-pattern-from-pdf.svg") .btn-ghost:has-text("Start Projecting")');
    await page.waitForSelector('.view-project');
    
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await page.waitForSelector('.pattern-layer svg.pattern-page');
    await page.waitForTimeout(500);

    const bbox = await page.locator('.pattern-layer:not(.magnifier-content) svg.pattern-page').boundingBox();
    expect(bbox).not.toBeNull();
    if (bbox) {
      expect(bbox.width).toBeCloseTo(3000, 0);
      expect(bbox.height).toBeCloseTo(2000, 0);
    }
    await page.screenshot({ path: 'test-results/pdf-svg-scale.png', fullPage: true });
  });
});
