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

  test('should render overlays accurately in project view', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    // Load 1 inch grid pattern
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

    const overlays = [
      { icon: 'grid_on', name: 'grid' },
      { icon: 'frame_inspect', name: 'border' },
      { icon: 'description', name: 'paper' },
      { icon: 'Center_Focus_Strong', name: 'fliplines' },
      { icon: 'texture', name: 'wrongside' }
    ];

    // First, explicitly turn OFF all overlays so they don't bleed into each other's snapshots
    await page.click('button:has(.material-symbols-rounded:has-text("menu"))');
    await page.waitForSelector('.sidebar-drawer');
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("grid_on"))');
    await page.waitForTimeout(200);
    
    for (const overlay of overlays) {
      const btnSelector = `.sidebar-content button:has(.material-symbols-rounded:has-text("${overlay.icon}"))`;
      const isActive = await page.locator(btnSelector).evaluate((node) => node.classList.contains('active')).catch(() => false);
      if (isActive) {
        await page.click(btnSelector);
      }
    }
    // Close sidebar
    await page.click('.sidebar-overlay', { position: { x: 10, y: 10 } });
    await page.waitForTimeout(500);

    for (const overlay of overlays) {
      // Open sidebar
      await page.click('button:has(.material-symbols-rounded:has-text("menu"))');
      await page.waitForSelector('.sidebar-drawer');
      
      // Go to overlays
      await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("grid_on"))');
      await page.waitForTimeout(200);
      
      // Toggle overlay ON
      const btnSelector = `.sidebar-content button:has(.material-symbols-rounded:has-text("${overlay.icon}"))`;
      await page.click(btnSelector); // We know it's OFF, so this turns it ON
      
      // Close sidebar
      await page.click('.sidebar-overlay', { position: { x: 10, y: 10 } });
      await page.waitForTimeout(500);
      
      await expect(page).toHaveScreenshot(`project-view-overlay-${overlay.name}.png`, {
        fullPage: true,
      });

      if (overlay.name === 'wrongside') {
        // Flip horizontal to see the overlay
        await page.locator('button:has(.material-symbols-rounded:has-text("flip"))').nth(0).click();
        await page.waitForTimeout(500);
        await expect(page).toHaveScreenshot(`project-view-overlay-${overlay.name}-flipped.png`, {
          fullPage: true,
        });
        // Flip back
        await page.locator('button:has(.material-symbols-rounded:has-text("flip"))').nth(0).click();
        await page.waitForTimeout(500);
      }

      // Open sidebar again
      await page.click('button:has(.material-symbols-rounded:has-text("menu"))');
      await page.waitForSelector('.sidebar-drawer');
      
      // Go to overlays
      await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("grid_on"))');
      await page.waitForTimeout(200);
      
      // Toggle overlay OFF
      await page.click(btnSelector);
      
      // Close sidebar
      await page.click('.sidebar-overlay', { position: { x: 10, y: 10 } });
      await page.waitForTimeout(200);
    }
  });

  test('should support changing pattern scale and show warning banner', async ({ page }) => {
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

    // Open sidebar
    await page.click('button:has(.material-symbols-rounded:has-text("menu"))');
    await page.waitForSelector('.sidebar-drawer');
    await page.waitForTimeout(500);

    // Toggle grid overlay ON
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("grid_on"))');
    await page.waitForTimeout(200);
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("grid_on"))'); // toggle
    await page.waitForTimeout(200);
    await page.locator('.sidebar-header button:has-text("arrow_back")').click();
    await page.waitForTimeout(200);

    await expect(page).toHaveScreenshot('project-view-sidebar-scale-option.png', { fullPage: true });

    // Click "Scale Pattern" button in sidebar
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("aspect_ratio"))');
    await page.waitForSelector('.sidebar-header button:has-text("arrow_back")');
    
    // Click "Edit Scale"
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("edit"))');
    await page.waitForSelector('.line-settings-toolbar:has-text("Scale")');
    await page.waitForTimeout(500);
    
    await expect(page).toHaveScreenshot('project-view-scale-menu-before.png', { fullPage: true });

    const menuHeader = page.locator('.line-settings-toolbar:has-text("Scale") .sidebar-header');
    const headerBox = await menuHeader.boundingBox();
    if (headerBox) {
      await page.mouse.move(headerBox.x + 10, headerBox.y + 10);
      await page.mouse.down();
      await page.mouse.move(headerBox.x + 100, headerBox.y + 100, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(500);
    }
    
    await expect(page).toHaveScreenshot('project-view-scale-menu-dragged.png', { fullPage: true });

    await page.fill('.line-settings-toolbar:has-text("Scale") .stepper-input', '200');
    await page.locator('.line-settings-toolbar:has-text("Scale") .stepper-input').dispatchEvent('input');
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('project-view-scale-menu-after.png', { fullPage: true });

    await page.click('.line-settings-toolbar:has-text("Scale") .sidebar-header button:has-text("close")');
    await page.waitForTimeout(500);

    await expect(page.locator('.warning-banner-container')).toBeVisible();

    // Re-open and dismiss banner
    await page.click('button:has(.material-symbols-rounded:has-text("menu"))');
    await page.waitForSelector('.sidebar-drawer');
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("aspect_ratio"))');
    await page.waitForSelector('.sidebar-header button:has-text("arrow_back")');
    // Disable Warning Banner (icon is notifications_off)
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("notifications_off"))');
    await page.waitForTimeout(500);
    
    // Banner should be hidden
    await expect(page.locator('.warning-banner-container')).toBeHidden();

    // Exit fullscreen if active, otherwise setViewportSize will throw a Protocol error
    await page.evaluate(() => {
      if (document.fullscreenElement) {
        return document.exitFullscreen();
      }
    });

    // Resize page to invalidate calibration
    await page.setViewportSize({ width: 800, height: 600 });
    await page.waitForTimeout(500);

    // Banner should reappear!
    await expect(page.locator('.warning-banner-container')).toBeVisible();
    const warningText2 = await page.locator('.warning-banner-container .warning-text').first().textContent();
    expect(warningText2).toContain('Scale is off (Calibration needed)');

    await expect(page).toHaveScreenshot('project-view-invalid-calibration.png', { fullPage: true });
  });

  test('should show warning banner when an image is loaded', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/test-image.png');
    
    await page.waitForSelector('.recent-card:has-text("test-image.png") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("test-image.png") .btn-ghost:has-text("Start Projecting")');
    await page.waitForSelector('.view-project');
    
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg, .pattern-layer img, .pattern-layer canvas');
    
    await page.waitForSelector('.warning-banner-container');
    const warningText = await page.locator('.warning-banner-container .warning-text').first().textContent();
    expect(warningText).toContain('Check scale before cutting (Image file)');

    await expect(page).toHaveScreenshot('project-view-image-loaded.png', { fullPage: true });
  });
  test('should draw drafting line accurately', async ({ page }) => {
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
    
    // Turn on line mode
    await page.click('button:has(.material-symbols-rounded:has-text("horizontal_rule"))');
    await page.waitForTimeout(100);
    
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      const startX = wsBox.x + wsBox.width / 2 - 50;
      const startY = wsBox.y + wsBox.height / 2 - 50;
      const endX = startX + 150;
      const endY = startY + 100;
      
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 5 });
      
      await page.mouse.up();
      await page.waitForTimeout(500);
      
      // Update line thickness to see it clearly
      await page.fill('.line-settings-toolbar .control-group:has-text("Weight") .stepper-input', '5');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);

      await expect(page).toHaveScreenshot('project-view-drafting-line.png', {
        fullPage: true,
      });
    }
  });

  test('should draw drafting curve accurately', async ({ page }) => {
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
    
    // Turn on line mode
    await page.click('button:has(.material-symbols-rounded:has-text("horizontal_rule"))');
    await page.waitForTimeout(100);
    
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      const startX = wsBox.x + wsBox.width / 2 - 100;
      const startY = wsBox.y + wsBox.height / 2;
      const endX = startX + 200;
      const endY = startY;
      
      // Draw line
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      await page.mouse.move(endX, endY, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(300);

      // Now drag the center handle to make it a curve
      const midX = (startX + endX) / 2;
      const midY = (startY + endY) / 2;
      
      // Move to center handle and drag up
      await page.mouse.move(midX, midY);
      await page.mouse.down();
      await page.mouse.move(midX, midY - 100, { steps: 5 });
      await page.mouse.up();
      
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('project-view-drafting-curve.png', {
        fullPage: true,
      });
    }
  });

  test('should draw drafting text accurately', async ({ page }) => {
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
    
    // Turn on text mode
    await page.click('button:has(.material-symbols-rounded:has-text("title"))');
    await page.waitForTimeout(100);
    
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      const clickX = wsBox.x + wsBox.width / 2;
      const clickY = wsBox.y + wsBox.height / 2;
      
      // Click to place text
      await page.mouse.click(clickX, clickY);
      await page.waitForTimeout(200);
      
      // Focus input (should be focused automatically, but just to be sure we can type)
      // Actually we will just type. But the input might need focus in playwright if it lost it
      await page.fill('.line-settings-toolbar input[type="text"]', 'Drafting Tools Rule');
      await page.waitForTimeout(500);

      await expect(page).toHaveScreenshot('project-view-drafting-text.png', {
        fullPage: true,
      });
    }
  });
});
