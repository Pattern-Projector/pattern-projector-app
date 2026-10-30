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

  test('should render project view and calibration options', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');
    
    // Load file
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    // Go to Project view using the dropdown
    await page.locator('.dropdown-trigger').filter({ hasText: 'Home' }).click();
    await page.click('.dropdown-item:has-text("Project")');

    await page.waitForSelector('.view-project');
    await page.waitForTimeout(500); // Allow render to settle
    
    // Default is Calibration mode
    await expect(page).toHaveScreenshot('project-view-calibration.png', {
      fullPage: true,
    });
    
    // Start projecting to enter the default view
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0); 
    await page.waitForSelector('.pattern-layer svg');
    await page.waitForTimeout(500);
    
    await expect(page).toHaveScreenshot('project-view-default.png', {
      fullPage: true,
    });

    // Test Line Settings
    await page.click('button:has(.material-symbols-rounded:has-text("line_weight"))');
    await page.waitForSelector('.line-settings-toolbar:has-text("Stroke")'); // Wait for popup
    await page.waitForTimeout(500);
    
    await expect(page).toHaveScreenshot('project-view-line-settings.png', {
      fullPage: true,
    });

    // Close line settings by clicking it again
    await page.click('button:has(.material-symbols-rounded:has-text("line_weight"))');
    await page.waitForTimeout(500);

    // Test Rotate
    await page.click('button:has(.material-symbols-rounded:has-text("rotate_right"))');
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-rotate.png', {
      fullPage: true,
    });

    // Test Flip Horizontal (first flip icon)
    await page.locator('button:has(.material-symbols-rounded:has-text("flip"))').nth(0).click();
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-flip-h.png', {
      fullPage: true,
    });

    // Test Flip Vertical (second flip icon)
    await page.locator('button:has(.material-symbols-rounded:has-text("flip"))').nth(1).click();
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-flip-v.png', {
      fullPage: true,
    });

    // Test Magnify
    await page.click('button:has(.material-symbols-rounded:has-text("zoom_in"))');
    
    const wsBoxMag = await page.locator('.project-workspace').boundingBox();
    if (wsBoxMag) {
      const targetX = wsBoxMag.x + wsBoxMag.width / 3;
      const targetY = wsBoxMag.y + wsBoxMag.height / 2;
      await page.mouse.move(targetX, targetY);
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
      }, { x: targetX, y: targetY });
    }

    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-magnify.png', {
      fullPage: true,
    });
    // Turn off magnify
    await page.click('button:has(.material-symbols-rounded:has-text("zoom_in"))');

    // Test Zoom Out
    await page.click('button:has(.material-symbols-rounded:has-text("zoom_out"))');
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-zoom-out.png', {
      fullPage: true,
    });
    // Turn off zoom out
    await page.click('button:has(.material-symbols-rounded:has-text("zoom_out"))');

    // Test Guideline
    await page.click('button:has(.material-symbols-rounded:has-text("square_foot"))');
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      const targetX = wsBox.x + wsBox.width / 2;
      const targetY = wsBox.y + wsBox.height / 2;
      await page.mouse.move(targetX, targetY);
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
      }, { x: targetX, y: targetY });
    }
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-guideline-loupe.png', {
      fullPage: true,
    });
    // Turn off guideline
    await page.click('button:has(.material-symbols-rounded:has-text("square_foot"))');

    // Test Draft Mode
    await page.click('button:has(.material-symbols-rounded:has-text("gesture"))');
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-draft.png', {
      fullPage: true,
    });

    // Test Idle Timeout Menu Hiding
    await page.click('button:has(.material-symbols-rounded:has-text("gesture"))');
    await page.waitForTimeout(500);
    await page.waitForTimeout(8500);
    await expect(page.locator('#header-container')).toHaveClass(/idle-hidden/);
    await expect(page.locator('.view-project')).toHaveClass(/idle-hidden/);
    await expect(page).toHaveScreenshot('project-view-idle-hidden.png', {
      fullPage: true,
    });

    // Wake up on mouse move
    await page.mouse.move(200, 200);
    await page.waitForTimeout(500);
    await expect(page.locator('#header-container')).not.toHaveClass(/idle-hidden/);
    await expect(page.locator('.view-project')).not.toHaveClass(/idle-hidden/);
  });
  
  test('should not show calibration invalidated when loading a new pattern after scale change', async ({ page }) => {
    // 1. Setup - Load pattern
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');

    await page.waitForSelector('.open-card');
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/1inch-grid-pattern.pdf');

    await page.waitForSelector('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("1inch-grid-pattern.pdf") .btn-ghost:has-text("Start Projecting")');
    
    await page.waitForSelector('.view-project');

    // 2. Finish Calibration and Change scale
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.click('button:has(.material-symbols-rounded:has-text("menu"))');
    await page.waitForSelector('.sidebar-drawer');
    await page.waitForTimeout(500);
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("aspect_ratio"))');
    await page.waitForSelector('.sidebar-header button:has-text("arrow_back")');
    
    await page.click('.sidebar-content button:has(.material-symbols-rounded:has-text("edit"))');
    await expect(page.locator('.line-settings-toolbar:has-text("Scale")')).toBeVisible();
    await page.click('.line-settings-toolbar:has-text("Scale") .stepper-btn:has(.material-symbols-rounded:has-text("remove"))');
    await page.waitForTimeout(500);

    // 3. Go to Load View
    await page.locator('.dropdown-trigger').filter({ hasText: 'Project' }).click();
    await page.click('.dropdown-item:has-text("Home")');
    await page.waitForSelector('.open-card');

    // 4. Load a new pattern
    const fileChooserPromise2 = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser2 = await fileChooserPromise2;
    await fileChooser2.setFiles('tests/fixtures/layered-pattern.svg');

    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    await page.click('.recent-card:has-text("layered-pattern.svg") .btn-ghost:has-text("Start Projecting")');
    
    // Wait for project view to render
    await page.waitForSelector('.project-workspace');
    await page.waitForTimeout(500);
    
    // Check if warning banner exists
    await expect(page.locator('.warning-banner-container')).toBeHidden();
    await expect(page).toHaveScreenshot('project-view-new-pattern-no-warning-chromium-darwin.png');
  });

  test('should reset calibration when reset button is pressed', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');

    // Load pattern
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    // Go to Project view using the dropdown
    await page.locator('.dropdown-trigger').filter({ hasText: 'Home' }).click();
    await page.click('.dropdown-item:has-text("Project")');

    await page.waitForSelector('.view-project');
    await page.waitForTimeout(500); // Allow render to settle

    // Move the top left calibration handle
    const wsBox = await page.locator('.project-workspace').boundingBox();
    if (wsBox) {
      // Original top left is {x: 200, y: 200} from beforeEach
      await page.mouse.move(wsBox.x + 200, wsBox.y + 200);
      await page.mouse.down();
      await page.mouse.move(wsBox.x + 300, wsBox.y + 300);
      await page.mouse.up();
      await page.waitForTimeout(500);
    }

    // Press Reset button
    await page.click('button[title="Reset calibration"]');
    await page.waitForTimeout(500);

    // Verify it resets
    await expect(page).toHaveScreenshot('project-view-calibration-reset.png', {
      fullPage: true,
    });
  });

  test('should load new pattern when navigating back to load and selecting another pattern', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');

    // Load first pattern
    const fileChooserPromise1 = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser1 = await fileChooserPromise1;
    await fileChooser1.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    // Go to Project view
    await page.locator('.dropdown-trigger').filter({ hasText: 'Home' }).click();
    await page.click('.dropdown-item:has-text("Project")');
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg');

    // Navigate back to Load (Home)
    await page.locator('.dropdown-trigger').click();
    await page.click('.dropdown-item:has-text("Home")');
    await page.waitForSelector('.open-card');

    // Load second pattern
    const fileChooserPromise2 = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser2 = await fileChooserPromise2;
    await fileChooser2.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    // Calibrate -> Project
    await page.locator('.dropdown-trigger').filter({ hasText: 'Home' }).click();
    await page.click('.dropdown-item:has-text("Project")');
    await page.waitForSelector('.view-project');
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForSelector('.pattern-layer svg');
    await page.waitForTimeout(500);

    await expect(page).toHaveScreenshot('project-view-new-pattern-loaded.png', {
      fullPage: true,
    });
  });

  test('should render calibrate grid size of 14x10', async ({ page }) => {
    // Override beforeEach specifically for this test
    await page.addInitScript(() => {
      window.localStorage.setItem('project-settings', JSON.stringify({
        calibrationMode: 'custom_grid',
        width: 14,
        height: 10,
        unit: 'in',
        points: [
          { x: 150, y: 150 },
          { x: 1450, y: 50 },
          { x: 1450, y: 1050 },
          { x: 50, y: 1050 }
        ]
      }));
    });

    await page.goto('/');
    
    await page.waitForSelector('.open-card');
    
    // Load file
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    // Go directly to Calibrate view
    await page.locator('.dropdown-trigger').filter({ hasText: 'Home' }).click();
    await page.click('.dropdown-item:has-text("Project")');
    await page.waitForSelector('.view-project');
    await page.waitForTimeout(500);

    // Take snapshot of just the grid
    await expect(page).toHaveScreenshot('project-view-calibrate-grid-14x10.png', {
      fullPage: true,
    });
  });

  test('should export to svg then load in project page using the 1 in grid pattern', async ({ page }) => {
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

    await expect(page).toHaveScreenshot('project-view-exported-svg-1inch-grid-broken.png', {
      fullPage: true,
    });
  });

  test('should load pdf directly in project page using the 1 in grid pattern', async ({ page }) => {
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
    await expect(page.locator('.pattern-layer svg text:has-text("Loading...")')).toHaveCount(0, { timeout: 15000 });
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-pdf-1inch-grid.png', {
      fullPage: true,
    });
  });

  test('should toggle and display move tool in calibrate and project modes', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('.open-card');

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    await page.locator('.dropdown-trigger').filter({ hasText: 'Home' }).click();
    await page.click('.dropdown-item:has-text("Project")');
    await page.waitForSelector('.view-project');
    await page.waitForTimeout(500);

    // Toggle Move Tool in Calibrate mode
    await page.click('button:has(.material-symbols-rounded:has-text("open_with"))');
    await expect(page.locator('.movement-pad')).toBeVisible();
    await expect(page.locator('.movement-pad .btn-ghost.move-cycle')).toBeVisible();
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-movement-pad-calibrate.png', {
      fullPage: true,
    });

    // Enter Project mode - move tool should be closed by default
    await page.waitForSelector('.pattern-layer svg.pattern-page', { state: 'attached' });
    await page.click('button:has-text("Project")');
    await expect(page.locator('.pattern-layer').first()).toBeVisible();
    await expect(page.locator('.movement-pad')).toBeHidden();

    // Toggle Move Tool in Project mode
    await page.click('button:has(.material-symbols-rounded:has-text("open_with"))');
    await expect(page.locator('.movement-pad')).toBeVisible();
    await expect(page.locator('.move-amount-input')).toBeVisible();
    await page.mouse.move(0, 0);
    await page.waitForTimeout(500);
    await expect(page).toHaveScreenshot('project-view-movement-pad-project.png', {
      fullPage: true,
    });

    // Test dragging the movement pad
    const handle = page.locator('.movement-pad-handle');
    const initialBox = await page.locator('.movement-pad').boundingBox();
    if (initialBox) {
      const handleBox = await handle.boundingBox();
      if (handleBox) {
        await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(handleBox.x + handleBox.width / 2 - 200, handleBox.y + handleBox.height / 2 + 100);
        await page.mouse.up();
        const newBox = await page.locator('.movement-pad').boundingBox();
        expect(newBox).not.toBeNull();
        if (newBox) {
          expect(newBox.x).toBeLessThan(initialBox.x);
        }
      }
    }
  });

  test('snapshot of calibrate view in mobile layout size', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    await page.waitForSelector('.open-card');

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    await page.locator('.dropdown-trigger').first().click();
    await page.click('.dropdown-item:has-text("Project")');

    await page.waitForSelector('.view-project');
    await page.waitForTimeout(500);

    await page.addStyleTag({ content: 'body, html, #app { max-width: 375px !important; overflow-x: hidden !important; }' });

    await expect(page).toHaveScreenshot('project-view-calibration-mobile.png', {
      fullPage: true,
    });
  });

  test('snapshot of project view in mobile layout size', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto('/');
    await page.waitForSelector('.open-card');

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    await page.locator('.dropdown-trigger').first().click();
    await page.click('.dropdown-item:has-text("Project")');

    await page.waitForSelector('.view-project');
    // Switch to Projecting mode
    await page.click('button:has-text("Project")');
    await page.waitForTimeout(500);

    await page.addStyleTag({ content: 'body, html, #app { max-width: 375px !important; overflow-x: hidden !important; }' });

    await expect(page).toHaveScreenshot('project-view-projecting-mobile.png', {
      fullPage: true,
    });
  });

  test('should keep rail-bottom on top row and push toolbar down on viewports <= 650px in project view', async ({ page }) => {
    await page.setViewportSize({ width: 550, height: 700 });
    await page.goto('/');
    await page.waitForSelector('.open-card');

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.click('.open-card');
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles('tests/fixtures/layered-pattern.svg');
    await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');

    await page.locator('.dropdown-trigger').first().click();
    await page.click('.dropdown-item:has-text("Project")');
    await page.waitForSelector('.view-project');

    const leftBox = await page.locator('.rail-top').boundingBox();
    const rightBox = await page.locator('.rail-bottom').boundingBox();
    const toolbarBox = await page.locator('.rail-tools').boundingBox();

    expect(leftBox).not.toBeNull();
    expect(rightBox).not.toBeNull();
    expect(toolbarBox).not.toBeNull();

    // rail-top and rail-bottom should be on the same top row
    expect(Math.abs(rightBox!.y - leftBox!.y)).toBeLessThan(20);

    // toolbar should be pushed down below the top row
    expect(toolbarBox!.y).toBeGreaterThanOrEqual(leftBox!.y + leftBox!.height - 5);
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

  test("Project Calibration View with button labels", async ({ page }) => {
      await page.goto("/");
      await page.waitForSelector(".open-card");
  
      const fileChooserPromise = page.waitForEvent("filechooser");
      await page.click(".open-card");
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles("tests/fixtures/layered-pattern.svg");
      await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');
  
      await page.locator(".dropdown-trigger").filter({ hasText: "Home" }).click();
      await page.click('.dropdown-item:has-text("Project")');
  
      await page.waitForSelector(".view-project");
      await page.waitForTimeout(500);
  
      await expect(page).toHaveScreenshot("button-labels-project-calibration.png", {
        fullPage: true,
      });
    });
  
    test("Project Projection View with button labels", async ({ page }) => {
      await page.goto("/");
      await page.waitForSelector(".open-card");
  
      const fileChooserPromise = page.waitForEvent("filechooser");
      await page.click(".open-card");
      const fileChooser = await fileChooserPromise;
      await fileChooser.setFiles("tests/fixtures/layered-pattern.svg");
      await page.waitForSelector('.recent-card:has-text("layered-pattern.svg")');
  
      await page.locator(".dropdown-trigger").filter({ hasText: "Home" }).click();
      await page.click('.dropdown-item:has-text("Project")');
  
      await page.waitForSelector(".view-project");
      await page.waitForSelector(".pattern-layer svg.pattern-page", { state: "attached" });
      await page.click('button:has-text("Project")');
      await expect(page.locator(".pattern-layer").first()).toBeVisible();
      await page.mouse.move(0, 0);
      await page.waitForSelector(".pattern-layer svg");
      await page.waitForTimeout(500);
  
      await expect(page).toHaveScreenshot("button-labels-project-view.png", {
        fullPage: true,
      });
    });
});
