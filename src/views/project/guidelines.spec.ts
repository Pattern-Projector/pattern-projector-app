import { test, expect } from '@playwright/test';
import path from 'path';

test.describe('Project View', () => {
  test.beforeEach(async ({ page }) => {
    // Set up a 12x9 calibration grid so patterns are 2x larger and easier to see in snapshots
    await page.addInitScript(() => {
      window.localStorage.setItem('project-settings', JSON.stringify({
        calibrationMode: "custom_grid",
        width: 12,
        height: 6,
        unit: "in",
        // The points represent a 1000x750 pixel quad on screen
        points: [
          { x: 200, y: 200 },
          { x: 1100, y: 100 },
          { x: 1100, y: 600 },
          { x: 100, y: 600 }
        ]
      }));
    });
  });

  test('should export to pdf then load in project page using the 1 in grid pattern', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Prep")');
    await page.click('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Prep")');
    await page.waitForSelector('.view-prep');
    await page.waitForSelector('.page-item');
    await page.waitForTimeout(500);

    // Open export modal
    await page.click('button:has(.material-symbols-rounded:has-text("download"))');
    await page.waitForSelector('.modal-content');

    // Change export format to PDF
    await page.locator('.dropdown-trigger').filter({ hasText: 'SVG' }).click();
    await page.click('.dropdown-item:has-text("PDF")');
    await page.waitForTimeout(100);

    // Enable "Load after export"
    await page.locator('label:has-text("Load after export") input').check();

    // Trigger export
    await page.click('.modal-actions button.btn-primary');

    // Wait for the exported pattern to load back in prep view
    await page.waitForSelector('.view-prep');
    await page.waitForSelector('.page-item');
    await page.waitForTimeout(500);

    // Navigate to Project view to see the scale
    await page.locator('.view-selector-dropdown .dropdown-trigger').click();
    await page.click('.dropdown-item:has-text("Project")');
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg');
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('project-view-exported-pdf-1inch-grid.png', {
      fullPage: true,
    });
  });

  test('should pan the pattern when using arrow keys', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Start Projecting")');
    
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg');
    await page.waitForTimeout(500);

    // Focus the container so it receives keyboard events
    await page.focus('.view-project');

    // Move pattern right by 2 inches (16 * 1/8 inch)
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press('ArrowRight');
    }
    
    // Move pattern down by 1 inch (8 * 1/8 inch)
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('ArrowDown');
    }

    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('project-view-pan-arrow-keys.png', {
      fullPage: true,
    });
  });

  test('should draw guideline accurately when dragging', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.svg');

    await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("1inch-grid-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg');
    await page.waitForTimeout(500);

    // Turn on guideline
    await page.click('button:has(.material-symbols-rounded:has-text("square_foot"))');
    await page.waitForTimeout(100);
    
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      const startX = wsBox.x + wsBox.width / 2;
      const startY = wsBox.y + wsBox.height / 2;
      const endX = startX + 150;
      const endY = startY + 150;
      
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 5 });
      
      // Add cursor indicator for screenshot
      await page.evaluate(({ x, y }) => {
        let cursor = document.getElementById('test-cursor');
        if (!cursor) {
          cursor = document.createElement('div');
          cursor.id = 'test-cursor';
          cursor.style.cssText = 'position:fixed;width:14px;height:14px;background:#7e22ce;border:2px solid #ffffff;border-radius:50%;z-index:99999;pointer-events:none;transform:translate(-50%,-50%);box-shadow:0 0 6px rgba(0,0,0,0.6);';
          document.body.appendChild(cursor);
        }
        cursor.style.left = `${x}px`;
        cursor.style.top = `${y}px`;
      }, { x: endX, y: endY });
    }
    
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-guideline-drag.png', {
      fullPage: true,
    });
    
    await page.mouse.up();
  });

  test('should draw rectangle accurately when drafting', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.svg');

    await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("1inch-grid-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg');
    await page.waitForTimeout(500);

    // Turn on drafting tool
    await page.click('button:has(.material-symbols-rounded:has-text("gesture"))');
    await page.waitForTimeout(100);
    
    // Turn on rectangle mode
    await page.click('button:has(.material-symbols-rounded:has-text("crop_square"))');
    await page.waitForTimeout(100);
    
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      const startX = wsBox.x + wsBox.width / 2 - 50;
      const startY = wsBox.y + wsBox.height / 2 - 50;
      const endX = startX + 200;
      const endY = startY + 150;
      
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 5 });
      
      // Add cursor indicator for screenshot
      await page.evaluate(({ x, y }) => {
        let cursor = document.getElementById('test-cursor');
        if (!cursor) {
          cursor = document.createElement('div');
          cursor.id = 'test-cursor';
          cursor.style.cssText = 'position:fixed;width:14px;height:14px;background:#7e22ce;border:2px solid #ffffff;border-radius:50%;z-index:99999;pointer-events:none;transform:translate(-50%,-50%);box-shadow:0 0 6px rgba(0,0,0,0.6);';
          document.body.appendChild(cursor);
        }
        cursor.style.left = `${x}px`;
        cursor.style.top = `${y}px`;
      }, { x: endX, y: endY });
    }
    
    await page.mouse.up();
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('project-view-drafting-rectangle-drag.png', {
      fullPage: true,
    });
  });

  test('should draw guideline accurately when dragging on PDF', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Start Projecting")');
    
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);

    // Turn on guideline
    await page.click('button:has(.material-symbols-rounded:has-text("square_foot"))');
    await page.waitForTimeout(100);
    
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      const startX = wsBox.x + wsBox.width / 2;
      const startY = wsBox.y + wsBox.height / 2;
      const endX = startX + 150;
      const endY = startY + 150;
      
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 5 });
      
      // Add cursor indicator for screenshot
      await page.evaluate(({ x, y }) => {
        let cursor = document.getElementById('test-cursor');
        if (!cursor) {
          cursor = document.createElement('div');
          cursor.id = 'test-cursor';
          cursor.style.cssText = 'position:fixed;width:14px;height:14px;background:#7e22ce;border:2px solid #ffffff;border-radius:50%;z-index:99999;pointer-events:none;transform:translate(-50%,-50%);box-shadow:0 0 6px rgba(0,0,0,0.6);';
          document.body.appendChild(cursor);
        }
        cursor.style.left = `${x}px`;
        cursor.style.top = `${y}px`;
      }, { x: endX, y: endY });
    }
    
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-guideline-drag-pdf.png', {
      fullPage: true,
    });
    
    await page.mouse.up();
  });

  test('should handle guideline interactions accurately', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.svg');

    await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("1inch-grid-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg');
    await page.waitForTimeout(500);

    // Turn on guideline and draw a line
    await page.click('button:has(.material-symbols-rounded:has-text("square_foot"))');
    await page.waitForTimeout(100);
    
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (!wsBox) return;
    
    const startX = wsBox.x + wsBox.width / 2;
    const startY = wsBox.y + wsBox.height / 2;
    const endX = startX + 150;
    const endY = startY + 150;
    
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(endX, endY, { steps: 5 });
    await page.mouse.up();
    
    // Case 1: After drawing, toolbar should stay open and button is active
    await page.waitForSelector('.guideline-toolbar', { state: 'visible' });
    await expect(page.locator('.guideline-toolbar')).toBeVisible();
    await expect(page.locator('button:has(.material-symbols-rounded:has-text("square_foot"))')).toHaveClass(/active/);
    await expect(page).toHaveScreenshot('project-view-guideline-toolbar-open.png', {
      fullPage: true,
    });

    // Case 2: Start panning, toolbar should close, button should not be active
    await page.mouse.move(startX - 100, startY - 100); // Move away from the line
    await page.mouse.down(); // Start pan
    await page.mouse.move(startX - 150, startY - 150, { steps: 2 });
    
    // Check if the button is not active
    await expect(page.locator('button:has(.material-symbols-rounded:has-text("square_foot"))')).not.toHaveClass(/active/);
    
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-guideline-toolbar-closed.png', {
      fullPage: true,
    });
    await page.mouse.up(); // End pan
    
    // Case 3: Select a guideline to activate it. Toolbar should open, drawing/loupe should not be active on hover.
    await page.locator('.line-hit-target').first().click();
    
    // Toolbar should be visible again
    await page.waitForSelector('.guideline-toolbar', { state: 'visible' });
    
    // Button should be active again
    await expect(page.locator('button:has(.material-symbols-rounded:has-text("square_foot"))')).toHaveClass(/active/);
    
    // Move mouse somewhere else to see if loupe appears
    await page.mouse.move(startX, startY);
    await page.waitForTimeout(100);
    
    // Loupe should not be visible
    await expect(page.locator('.magnifier')).toBeHidden();
    
    await expect(page).toHaveScreenshot('project-view-guideline-selected-no-loupe.png', {
      fullPage: true,
    });

    // Case 4: Change the line length via the toolbar input
    const distanceInput = page.locator('.guideline-toolbar .distance-input');
    await distanceInput.fill('10');
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('project-view-guideline-length-changed.png', {
      fullPage: true,
    });
  });

});
